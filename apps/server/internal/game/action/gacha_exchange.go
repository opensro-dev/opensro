/*
===========================================================================

gacha_exchange.go - Gori's exchange of Magic Pop vouchers for their prizes

0x71BE: every win or loss voucher in the bag is redeemed in one talk
with Gori (NPC_CH_GACHA_OPERATOR), each paid as the prize its row names
(gacha_prize.go). Split out of gacha.go on its own responsibility
boundary.

===========================================================================
*/

package action

import (
	"fmt"
	"opensro.online/server/internal/game/item/commerce"
	"slices"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
HandleGachaExchange

HandleGachaExchange answers 0x71BE [operatorGid] from the client's talk row 5DB67B
sends once 642270 found a voucher in the bag. Per the reference server's exchange,
every win or loss voucher in the bag is redeemed in one request, walking the
bag in slot order (redeemGachaVoucher pays each). A card the exchange cannot
pay (a stacked row, a pair that is not an enabled prize row, so the exchange
can only hand out what a roll could have written, or a reward that cannot
be made: ground-only, or an option its spec cannot resolve) is passed by,
and the first one passed by names the refusal; a reward that
cannot be granted (a full bag) stops the walk, keeps the vouchers already
redeemed and answers 5. Evidence: ../research/findings/magic-pop-biiv-server-v1188.md
("Gori's exchange takes every result card in one talk").
================
*/
func (rt *Runtime) HandleGachaExchange(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) ([]wire.Frame, string) {
	if character == nil {
		return nil, "characterNotFound"
	}
	if rt.GachaCatalog == nil {
		return gachaRefusal(gacha.OpExchangeResult, gachaRefusalFailed), "Gacha catalogue is unavailable"
	}
	gid, err := gacha.DecodeExchangeRequest(payload)
	if err != nil {
		return gachaRefusal(gacha.OpExchangeResult, gachaRefusalBadSlot), err.Error()
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()
	// The native admission (gachaNpcAdmission), then the operator service:
	// natively an NPC without it refuses 0x1C0F and one with no exchangeable
	// voucher refuses 5, each answered [2][u8 code] on 0xB1BE.
	npc, code, reason := rt.gachaNpcAdmission(divisionID, character, gid)
	if reason != "" {
		return gachaRefusal(gacha.OpExchangeResult, code), reason
	}
	if npc.Codename != gachaOperatorCodename {
		return gachaRefusal(gacha.OpExchangeResult, gachaRefusalNoService),
			fmt.Sprintf("gid %d is not a live Gacha exchange operator", gid)
	}

	failure := "no exchangeable voucher"
	var frames []wire.Frame
	stopped, passedBy := false, false
	committed := rt.deps.Update(character, "gacha-exchange", func() bool {
		if character.DeletePending || rt.deps.ItemReferences() == nil {
			return false
		}
		for _, slot := range rt.gachaVoucherSlots(character) {
			redeemed, skip, err := rt.redeemGachaVoucher(character, slot)
			if err != nil && skip {
				// Not an exchangeable card (stacked, an invalid pair, an
				// unresolved or unpayable reward): the native loop passes
				// the slot by. The first card passed by names the refusal.
				if !passedBy {
					failure, passedBy = err.Error(), true
				}
				continue
			}
			if err != nil {
				// The reward could not be granted (a full bag): the native
				// loop stops here and answers 5, keeping what it paid.
				failure = err.Error()
				stopped = true
				break
			}
			frames = append(frames, redeemed...)
		}
		return len(frames) > 0
	})
	if !committed {
		return gachaRefusal(gacha.OpExchangeResult, gachaRefusalFailed), failure
	}
	if stopped {
		return append(frames, gachaRefusal(gacha.OpExchangeResult, gachaRefusalFailed)...), failure
	}
	return frames, ""
}

/*
================
gachaVoucherSlots

The bag slots holding a win or loss voucher with its recorded pair, in
slot order: the native exchange walks the bag from slot 13 upward.
================
*/
func (rt *Runtime) gachaVoucherSlots(character *enterworld.Character) []uint8 {
	var slots []uint8
	for _, row := range character.MissionInventory {
		// The stored slot is an int64: InBag range-checks it before any
		// narrowing, so a slot of 256 or more never aliases a low bag slot.
		if !inventory.InBag(character, row.Slot) ||
			!rt.GachaCatalog.IsResultCard(row.RefObjID) || len(row.MagicOptions) != 2 {
			continue
		}
		slots = append(slots, uint8(row.Slot))
	}
	slices.Sort(slots)
	return slots
}

/*
================
redeemGachaVoucher

Exchanges the voucher in one bag slot for its recorded pair, reference id
then quantity, with the native roll giving +1..+5 OptLevel, 5-bit white
variance + durability, and blue magic options on equipment rewards. The
character's bag changes only on success. skip reports a card the exchange
passes by (stacked, an invalid pair, an unresolved reward) as opposed to a
grant that failed.

With earned cards enabled, a verified seal can sell once for gold even
when an older ticket omitted the binding. Other rewards keep their rules.

The voucher leaves by a 0x3645 quantity of zero rather than a row delete,
because that is the update client 7654B0 turns into UIIT_MSG_GACHA_EXCHANGE,
and it goes first: the freed slot is the first free one, so the reward
usually lands in it, and the client must still find the voucher there. The
removal is pinned to the slot whose pair was read, never to the codename.
================
*/
func (rt *Runtime) redeemGachaVoucher(character *enterworld.Character, slot uint8) (frames []wire.Frame, skip bool, err error) {
	index := -1
	for i, row := range character.MissionInventory {
		if row.Slot == int64(slot) {
			index = i
			break
		}
	}
	if index < 0 {
		return nil, true, fmt.Errorf("voucher at slot %d is gone", slot)
	}
	row := character.MissionInventory[index]
	// The walk listed this slot for a result card with its pair; the row
	// found here must still be that card before its pair is read.
	if row.ForgeBound || !rt.GachaCatalog.IsResultCard(row.RefObjID) || len(row.MagicOptions) != 2 {
		return nil, true, fmt.Errorf("slot %d no longer holds a result card", slot)
	}
	if row.StackCount != 1 {
		return nil, true, fmt.Errorf("voucher row at slot %d is stacked (%d)", row.Slot, row.StackCount)
	}
	rewardRef, quantity := uint32(row.MagicOptions[0]), row.MagicOptions[1]
	if quantity < 1 || quantity > 0xFFFF || uint64(rewardRef) != row.MagicOptions[0] ||
		!rt.GachaCatalog.IsPrizePair(rewardRef, quantity) {
		return nil, true, fmt.Errorf("voucher at slot %d carries an invalid reward pair", slot)
	}
	reward, found := rt.deps.ItemReferences().ItemRefByID(rewardRef)
	if !found || reward == nil {
		return nil, true, fmt.Errorf("voucher reward %d is unresolved", rewardRef)
	}
	before := invItemsFromBag(character)
	inv := inventory.New(before, inventory.BagEnd(character))
	if _, fault := inv.DropQuantity(slot, 1); fault != nil {
		return nil, true, fmt.Errorf("voucher at slot %d: %v", slot, fault)
	}
	rewardItem, err := rt.prepareGachaRewardItem(reward, quantity, rt.GachaCatalog.SpecForPair(rewardRef, quantity))
	if err != nil {
		// A fault of this card's reward (ground-only, an option its spec
		// cannot resolve), not of the bag: pass the card by, or it would
		// block every card after it on every talk.
		return nil, true, err
	}
	// The validated voucher is the provenance, including older Unique
	// pickups without a binding bit. Never infer a sale from a bag name.
	rewardItem.CharacterBound = row.CharacterBound || (rt.GachaEarnSources && commerce.GachaSeal(rewardItem.Codename, rewardItem.TypeFlags))
	rewardItem.RewardSale = rewardItem.CharacterBound && commerce.GachaResaleItem(rewardItem.Codename, rewardItem.TypeFlags)
	if row.AccountSupply {
		// Won as a Seal of Sun under the account-bound rule
		// (sunPrizeAccountBound): the state a Market buyer's copy has.
		rewardItem.CharacterBound, rewardItem.AccountSupply, rewardItem.RewardSale = true, true, false
	}
	rows, planned, err := rt.planInventoryItemsGrant(
		character,
		before,
		inv,
		[]inventory.Item{rewardItem},
		map[uint8]bool{slot: true},
	)
	if err != nil {
		return nil, false, err
	}
	character.MissionInventory = rows
	rt.recordGachaRedemption(character, row, rewardRef, reward.Codename, uint32(quantity))
	quantityFrame := wire.Frame{
		Opcode:  gacha.OpItemStateDelta,
		Payload: wire.NewWriter(4).U8(slot).U8(8).U16(0).Payload(),
	}
	return append([]wire.Frame{quantityFrame}, planned...), false, nil
}
