/*
===========================================================================

exchange.go - player-to-player exchange: request, offers and the swap

The reference server's exchange request admits a request to a PC within
320 units on an adjacent sector (3: no such PC or oneself, 4: too far);
the target answers the 0x3393 kind-1 prompt. The session (package
item/exchange) then takes bag slots and gold from each side through the
item moves 4, 5 and 0x0D, confirm (7082), approve (7083) and cancel
(7084). The second approval swaps both offers in one authority
transaction: each player's offered items leave its bag and the partner's
fill its first empty bag slots in exchange-slot order, as the client's
0x3272 handler (765260) places them. Bags that cannot take the incoming
items fail the exchange (0x22 for the side that is full, 0x36 for its
partner).

INFERENCE: the GameServer's exchange manager is not decompiled past the
handlers, so three rules follow the client and the v1.188 texts:

  - an item whose RefObjCommon CanTrade (token 16) is 0, a summoned
    COS's item or a worn item cannot be offered (0x3A);
  - an offer cannot change after its side confirmed, and approval waits
    for both confirmations;
  - leaving, disconnecting or teleporting ends the session (0x2B to the
    partner), and other item moves are refused while it is open.

===========================================================================
*/
package action

import (
	"bytes"
	"errors"
	"math"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/exchange"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

const (
	// exchangeReach is the native `length < 320` reach.
	exchangeReach = 320

	// exchangePromptKind is the 0x3393 kind of an exchange request
	// (client 7644E0 case 0 opens confirm box 7).
	exchangePromptKind uint8 = 1

	// The rule names an exchange offer's refusal log carries (#6278): the
	// player's client shows one "cannot be traded" line for all of them.
	tradeRuleSlotOutsideBag  = "slot-outside-bag"
	tradeRuleEmptySlot       = "empty-slot"
	tradeRuleBound           = "bound"
	tradeRuleSummonedPet     = "summoned-pet"
	tradeRulePetLoad         = "pet-load-untradeable"
	tradeRuleFellowLoad      = "fellow-load-untradeable"
	tradeRuleNoReference     = "no-item-reference"
	tradeRuleReferenceRefuse = "reference-cannot-trade"
	tradeRuleSealedHelmet    = "sealed-event-helmet"
)

/*
================
HandleExchangeRequest

0x7237 [u32 target gid].
================
*/
func (rt *Runtime) HandleExchangeRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	gid, err := r.U32()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	refuse := func(code uint8) OpResult {
		return OpResult{Frames: []wire.Frame{{Opcode: wire.OpExchangeRequestResult, Payload: wire.EncodeExchangeResult(code)}}}
	}
	target := rt.findCharacterByGid(division, gid)
	if target == nil || target.ID == c.ID || target.DeletePending {
		return refuse(wire.ExchangeErrInvalidTarget)
	}
	nowMs := rt.Now().UnixMilli()
	// The asker's own interaction state, ahead of the reach (the
	// native door's order): a dead asker, and one keeping a stall of
	// their own or holding an NPC's function window, is busy; a stall
	// visitor gets the stall refusal; an asker already inside an
	// exchange hears nothing at all; and an asker with an ask still
	// out cancels it and asks again. The Open Market's window would
	// refuse here too, but the client opens that window without a
	// frame, so the server keeps no such state to judge (#5748).
	if !enterworld.CharacterAlive(c) || rt.Stalls.Keeping(division, c.Name) || rt.npcWindowOpen(division, c.Name) {
		return refuse(wire.ExchangeErrAskerBusy)
	}
	if _, visiting := rt.Stalls.Visiting(division, c.Name); visiting {
		return refuse(wire.ExchangeErrStallVisit)
	}
	if rt.Exchanges.Trading(division, c.Name) {
		return OpResult{}
	}
	rt.Exchanges.DropOutgoingRequest(division, c.Name, nowMs)
	if !rt.exchangeInReach(division, c, target) {
		return refuse(wire.ExchangeErrTooFar)
	}
	// The asked side the same, answered with the busy code: trading,
	// already asked, holding a party proposal, or sitting in a stall
	// of their own or another's.
	if rt.Exchanges.Trading(division, target.Name) ||
		rt.Exchanges.Pending(division, target.Name, nowMs) ||
		rt.ProposalPending != nil && rt.ProposalPending(division, target.Name) ||
		rt.npcWindowOpen(division, target.Name) ||
		rt.Stalls.Keeping(division, target.Name) {
		return refuse(wire.ExchangeErrBusy)
	}
	if _, visiting := rt.Stalls.Visiting(division, target.Name); visiting {
		return refuse(wire.ExchangeErrBusy)
	}
	rt.Exchanges.Propose(division, c.Name, target.Name, nowMs)
	prompt := wire.NewWriter(5).U8(exchangePromptKind).U32(enterworld.ObjectIDForCharacter(c)).Payload()
	rt.PushCharacterFrames(division, target.Name, []wire.Frame{{Opcode: opInvitationProposal, Payload: prompt}})
	return OpResult{}
}

/*
================
npcWindowOpen

Whether the character holds an NPC's function window: natively the
interaction byte's NPC states gate the exchange on both sides
(#5748), and the port's window fact is the selection store's - the
same fact the movement lane weighs. The Open Market's window state
has no server fact to read (the client opens that window without a
frame and the stall network answers stateless searches), so it
stays unjudged at this door.
================
*/
func (rt *Runtime) npcWindowOpen(division, name string) bool {
	return rt.Selected != nil && rt.Selected.AnyFunctionOpen(division, name)
}

/*
================
exchangeInReach
================
*/
func (rt *Runtime) exchangeInReach(division string, a, b *enterworld.Character) bool {
	from, to := rt.LiveSpawnFor(division, a), rt.LiveSpawnFor(division, b)
	return samePlaneAdjacent(from, to) && distance3D(from, to) < exchangeReach
}

//============================================================================

/*
================
ExchangeConsent

The exchange lane on the shared 0x3393 answer (party.ConsentArm,
implemented structurally).
================
*/
type ExchangeConsent struct {
	rt *Runtime
}

/*
================
ExchangeConsent
================
*/
func (rt *Runtime) ExchangeConsent() *ExchangeConsent {
	return &ExchangeConsent{rt: rt}
}

/*
================
HasPendingInvite
================
*/
func (c *ExchangeConsent) HasPendingInvite(divisionID, name string) bool {
	return c.rt.Exchanges.Pending(divisionID, name, c.rt.Now().UnixMilli())
}

/*
================
DropPendingInvite
================
*/
func (c *ExchangeConsent) DropPendingInvite(divisionID, name string) bool {
	return c.rt.Exchanges.DropRequest(divisionID, name)
}

/*
================
ApplyConsent

Box 7 answers {1, 1} to accept; anything else refuses (0x28 to the
requester).
================
*/
func (c *ExchangeConsent) ApplyConsent(_ *transport.Session, division string, actor *enterworld.Character, first, second uint8) {
	rt := c.rt
	if actor == nil {
		return
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	request, ok := rt.Exchanges.TakeRequest(division, actor.Name, rt.Now().UnixMilli())
	if !ok {
		return
	}
	requester := rt.findCharacter(division, request.From)
	if requester == nil {
		return
	}
	answer := func(code uint8, body ...byte) {
		rt.PushCharacterFrames(division, requester.Name, []wire.Frame{{
			Opcode:  wire.OpExchangeRequestResult,
			Payload: wire.EncodeExchangeResult(code, body...),
		}})
	}
	if first != 1 || second != 1 {
		answer(wire.ExchangeErrDenied)
		return
	}
	if rt.Exchanges.Trading(division, requester.Name) || rt.Exchanges.Trading(division, actor.Name) {
		answer(wire.ExchangeErrBusy)
		return
	}
	if !rt.exchangeInReach(division, requester, actor) {
		answer(wire.ExchangeErrTooFar)
		return
	}
	rt.Exchanges.Open(division, requester.Name, actor.Name)
	// An exchange takes the interaction state (closing the session
	// writes it back to 0): neither side's warehouse survives it.
	rt.endStorageInteraction(division, requester.Name)
	rt.endStorageInteraction(division, actor.Name)
	answer(0, wire.EncodeExchangeGid(enterworld.ObjectIDForCharacter(actor))...)
	rt.PushCharacterFrames(division, actor.Name, []wire.Frame{{
		Opcode:  wire.OpExchangeOpened,
		Payload: wire.EncodeExchangeGid(enterworld.ObjectIDForCharacter(requester)),
	}})
}

//============================================================================

/*
================
applyExchangeMove

The 0x706D moves 4 (bag -> table), 5 (table -> bag) and 0x0D (gold).
Called under the division lock from HandleItemMove.
================
*/
func (rt *Runtime) applyExchangeMove(division string, c *enterworld.Character, request wire.ItemMoveRequest) OpResult {
	snapshot := rt.characterSnapshot(division, c)
	if snapshot == nil || !rt.Exchanges.Trading(division, c.Name) {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	var frame []byte
	switch request.MovementType {
	case wire.MoveTypeExchangePut:
		item, code := rt.exchangeOfferable(snapshot, request.SourceSlot)
		if code != 0 {
			return failureResult(code)
		}
		if item.RewardSale && rt.exchangesWithOwnAccount(division, snapshot) {
			logExchangeRefusal(snapshot, request.SourceSlot, item.Codename, tradeRuleOwnAccountPrize)
			return ownAccountPrizeRefusal()
		}
		slot, err := rt.Exchanges.AddItem(division, c.Name, exchange.Offer{FinalTransfer: item.RewardSale, BagSlot: request.SourceSlot, RefObjID: item.RefObjID, Quantity: item.Quantity, Body: offeredBody(item)})
		if err != nil {
			return failureResult(exchangeMoveCode(err))
		}
		frame = wire.EncodeExchangePutResult(request.SourceSlot, slot)
	case wire.MoveTypeExchangeTake:
		if err := rt.Exchanges.RemoveItem(division, c.Name, request.SourceSlot); err != nil {
			return failureResult(exchangeMoveCode(err))
		}
		frame = wire.EncodeExchangeTakeResult(request.SourceSlot)
	case wire.MoveTypeExchangeGold:
		// The native table holds a u32; only the port's wide form, on a
		// SRO_WIDE_TRADE_GOLD shard, carries more (#4264).
		if request.GoldAmount > math.MaxUint32 && !rt.WideTradeGold {
			return failureResult(wire.ErrCodeInvalidRequest)
		}
		if request.GoldAmount > goldOf(snapshot) {
			return failureResult(wire.ErrCodeNotEnoughGold)
		}
		if err := rt.Exchanges.SetGold(division, c.Name, request.GoldAmount); err != nil {
			return failureResult(exchangeMoveCode(err))
		}
		_, partner, _ := rt.Exchanges.Snapshot(division, c.Name)
		rt.PushCharacterFrames(division, partner.Name, []wire.Frame{{
			Opcode:  wire.OpExchangePartnerGold,
			Payload: wire.EncodeExchangePartnerGold30BB(request.GoldAmount),
		}})
		return OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: wire.EncodeExchangeGoldResult(request.GoldAmount)}}}
	default:
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	rt.publishExchangeOffer(division, snapshot)
	return OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: frame}}}
}

/*
================
exchangeOfferable

A bag item that may go on the table. Every refusal is logged with the
rule that made it (#6278): the client prints one "cannot be traded"
line for all of them, so the log is the only place a report can be
traced to its rule.
================
*/
func (rt *Runtime) exchangeOfferable(c *enterworld.Character, slot uint8) (inventory.Item, uint8) {
	if slot < inventory.EquipmentSlotEnd || slot >= inventory.BagEnd(c) {
		logExchangeRefusal(c, slot, "", tradeRuleSlotOutsideBag)
		return inventory.Item{}, wire.ExchangeErrCannotTrade
	}
	item, ok := bagOf(c).At(slot)
	if !ok {
		logExchangeRefusal(c, slot, "", tradeRuleEmptySlot)
		return inventory.Item{}, wire.ErrCodeInvalidRequest
	}
	// tradeRefusal below still owns the judgment; the door only names
	// the refusal, and a summoned pet's item carries its own native
	// refusal rather than the generic cannot-trade byte (#4490
	// U18-01).
	if item.Summon != nil && item.Summon.Summoned {
		logExchangeRefusal(c, slot, item.Codename, tradeRuleSummonedPet)
		return inventory.Item{}, wire.ExchangeErrSummonedPet
	}
	if item.RewardSale {
		if rt.directPrize(c, slot, item) {
			return item, 0
		}
		return inventory.Item{}, wire.ExchangeErrCannotTrade
	}
	rule := rt.tradeRefusal(item.Codename, item.ForgeBound || item.CharacterBound, item.EarnedBought, item.Summon)
	if rule != "" {
		logExchangeRefusal(c, slot, item.Codename, rule)
		return inventory.Item{}, wire.ExchangeErrCannotTrade
	}
	return item, 0
}

/*
================
logExchangeRefusal
================
*/
func logExchangeRefusal(c *enterworld.Character, slot uint8, codename, rule string) {
	log.Infof("exchange: %s's offer from bag slot %d (%s) refused: %s (bag ends at %d)",
		c.Name, slot, codename, rule, inventory.BagEnd(c))
}

/*
================
Tradeable

Whether an item may pass to another player: the exchange's rule, which
the stall offers through and the market (game/market) applies to a
listing too - the one owner of the decision. RefObjCommon CanTrade
(token 16) must be set, a summoned pet stays with its owner, a pet
carrying a bound row stays too, and two port-only seals refuse
whatever the reference says.

Port-only (#4133): an Item Mall item paid for wholly with earned Silk
carries its tradability on the instance (earnedBought), because every
shipped mall row is record-bound - the row alone can never admit it.
The seal is read first, so a bound instance (a granted-Silk buy, the
rule off at delivery) refuses whatever the mark says.
================
*/
func (rt *Runtime) Tradeable(codename string, forgeBound bool, earnedBought bool, summon *domain.CharacterCOS) bool {
	return rt.tradeRefusal(codename, forgeBound, earnedBought, summon) == ""
}

/*
================
tradeRefusal

Tradeable's judgment, naming the rule that refuses ("" passes), so a
door can log why an item stayed (#6278).
================
*/
func (rt *Runtime) tradeRefusal(codename string, forgeBound bool, earnedBought bool, summon *domain.CharacterCOS) string {
	// Port-only (forge.go, issue #1980): a bound forged item never
	// reaches the table, however tradeable its row is.
	if forgeBound {
		return tradeRuleBound
	}
	if summon != nil && summon.Summoned {
		return tradeRuleSummonedPet
	}
	// Port-only (#4491; the guild warehouse's rule in #4479): a pet
	// changes hands with everything it carries, so it passes only when
	// every carried row would pass on its own - a forged-bound row, a
	// record-bound mall row (#4217) and a sealed helmet alike. The
	// summoned refusal above leaves only the dormant record to judge,
	// and it is the record every door holds: the table and the stall
	// read the bag row, the market reads the stored row.
	if summon != nil && !rt.carriedRowsTradeable(summon.Container) {
		return tradeRulePetLoad
	}
	// Port-only, later-native (v1.696; #4797): a Fellow's worn gear rides
	// its scroll the same way, and its stored skill EXP never changes hands.
	if summon != nil && !rt.fellowLoadTradeable(summon.Fellow) {
		return tradeRuleFellowLoad
	}
	items := rt.deps.ItemReferences()
	if items == nil {
		return tradeRuleNoReference
	}
	ref, ok := items.ItemRefByCodename(codename)
	if !ok || ref == nil {
		return tradeRuleNoReference
	}
	if !earnedBought {
		if value, present := ref.NativeFields.Lookup("canTrade"); !present || value < 1 {
			return tradeRuleReferenceRefuse
		}
	}
	// Port-only, not native (halloween.go): a sealed event helmet never
	// reaches the table either, however tradeable its row is.
	if rt.HalloweenHelmetSeal.Sealed(codename) {
		return tradeRuleSealedHelmet
	}
	return ""
}

/*
================
carriedRowsTradeable

Whether every row a pet carries would pass Tradeable on its own. The
one trade judgment applies to the load too, so no door keeps a second
list of what may not change hands.
================
*/
func (rt *Runtime) carriedRowsTradeable(container *domain.COSContainer) bool {
	if container == nil {
		return true
	}
	for _, held := range container.Rows {
		if !rt.Tradeable(held.Codename, held.ForgeBound || held.CharacterBound, held.EarnedBought, held.Summon) {
			return false
		}
	}
	return true
}

/*
================
fellowLoadTradeable

Whether a Fellow's load may change hands with its scroll: no stored
skill EXP (the owner's own progress), and every worn piece passing
Tradeable on its own, so the bound starter set holds the scroll back.
================
*/
func (rt *Runtime) fellowLoadTradeable(fellow *domain.FellowLoadout) bool {
	if fellow == nil {
		return true
	}
	if fellow.StoredSP > 0 {
		return false
	}
	for _, worn := range fellow.Equipment {
		if worn != nil && !rt.Tradeable(worn.Codename, worn.ForgeBound || worn.CharacterBound, worn.EarnedBought, nil) {
			return false
		}
	}
	return true
}

/*
================
exchangeMoveCode
================
*/
func exchangeMoveCode(err error) uint8 {
	switch {
	case errors.Is(err, exchange.ErrFull):
		return wire.ExchangeErrBayFull
	case errors.Is(err, exchange.ErrNoSession):
		return wire.ErrCodeInvalidRequest
	}
	return wire.ErrCodeInvalidRequest
}

/*
================
publishExchangeOffer

The owner's side to both players: the owner's list carries bag slots.
The partner first gets the offered items' references: the client decodes a
listed item through its own reference table, which holds only items the
server has described to it ("Unknown inventory reference" on 0x3569).
================
*/
func (rt *Runtime) publishExchangeOffer(division string, owner *enterworld.Character) {
	own, partner, ok := rt.Exchanges.Snapshot(division, owner.Name)
	if !ok {
		return
	}
	bag := bagOf(owner)
	var rows []wire.ExchangeOfferRow
	var offered []inventory.Item
	for slot, offer := range own.Offers {
		if offer == nil {
			continue
		}
		if item, ok := bag.At(offer.BagSlot); ok {
			rows = append(rows, wire.ExchangeOfferRow{BagSlot: offer.BagSlot, ExchangeSlot: uint8(slot), Item: item.Body()})
			offered = append(offered, item)
		}
	}
	gid := enterworld.ObjectIDForCharacter(owner)
	rt.PushCharacterFrames(division, owner.Name, []wire.Frame{{Opcode: wire.OpExchangeOffer, Payload: wire.EncodeExchangeOffer3569(gid, rows, true)}})
	frames := append(rt.itemReferenceFrames(offered), wire.Frame{Opcode: wire.OpExchangeOffer, Payload: wire.EncodeExchangeOffer3569(gid, rows, false)})
	rt.PushCharacterFrames(division, partner.Name, frames)
}

//============================================================================

/*
================
HandleExchangeConfirm

0x7095: locks the offer; the partner hears 0x37CF.
================
*/
func (rt *Runtime) HandleExchangeConfirm(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil || len(payload) != 0 {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	if err := rt.Exchanges.Confirm(division, c.Name); err != nil {
		return exchangeAnswer(wire.OpExchangeConfirmResult, wire.ExchangeErrCancelled)
	}
	_, partner, _ := rt.Exchanges.Snapshot(division, c.Name)
	rt.PushCharacterFrames(division, partner.Name, []wire.Frame{{Opcode: wire.OpExchangePartnerLocked}})
	return exchangeAnswer(wire.OpExchangeConfirmResult, 0)
}

/*
================
HandleExchangeApprove

0x734A: the second approval swaps the offers.
================
*/
func (rt *Runtime) HandleExchangeApprove(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	own, other, ok := rt.Exchanges.Snapshot(division, c.Name)
	if !ok || !exchangeAcknowledged(own, other, payload) {
		rt.AbandonExchange(division, c.Name)
		return OpResult{Frames: []wire.Frame{{Opcode: wire.OpExchangeFailed, Payload: []byte{wire.ExchangeErrCancelled}}}}
	}
	both, err := rt.Exchanges.Approve(division, c.Name)
	if err != nil {
		return exchangeAnswer(wire.OpExchangeApproveResult, wire.ExchangeErrCancelled)
	}
	if !both {
		return exchangeAnswer(wire.OpExchangeApproveResult, 0)
	}
	rt.commitExchange(division, c)
	return OpResult{}
}

/*
================
HandleExchangeCancel

0x72DB: ends the session; the partner hears it cancelled (0x2C).
================
*/
func (rt *Runtime) HandleExchangeCancel(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil || len(payload) != 0 {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	partner, ok := rt.Exchanges.Close(division, c.Name)
	if !ok {
		return OpResult{}
	}
	rt.PushCharacterFrames(division, partner, []wire.Frame{{Opcode: wire.OpExchangeFailed, Payload: []byte{wire.ExchangeErrCancelledByPeer}}})
	return exchangeAnswer(wire.OpExchangeCancelResult, 0)
}

/*
================
AbandonExchange

A player who leaves, disconnects or teleports ends the session; the
partner hears it fail (0x2B). The caller holds no division lock.
================
*/
func (rt *Runtime) AbandonExchange(division, name string) {
	if rt == nil || rt.Exchanges == nil {
		return
	}
	rt.Exchanges.DropRequest(division, name)
	partner, ok := rt.Exchanges.Close(division, name)
	if ok && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, partner, []wire.Frame{{Opcode: wire.OpExchangeFailed, Payload: []byte{wire.ExchangeErrCancelled}}})
	}
}

/*
================
exchangeAnswer
================
*/
func exchangeAnswer(opcode uint16, code uint8) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: opcode, Payload: wire.EncodeExchangeResult(code)}}}
}

//============================================================================

/*
================
commitExchange

Swaps both offers in one transaction and ends the session. Each bag
first takes the partner's items in its first empty slots, then gives up
its own (765260's order), so incoming items need that many free slots.
================
*/
func (rt *Runtime) commitExchange(division string, c *enterworld.Character) {
	own, partnerSide, ok := rt.Exchanges.Snapshot(division, c.Name)
	if !ok {
		return
	}
	partner := rt.findCharacter(division, partnerSide.Name)
	rt.Exchanges.Close(division, c.Name)
	fail := func(codeOwn, codePartner uint8) {
		rt.PushCharacterFrames(division, c.Name, []wire.Frame{{Opcode: wire.OpExchangeFailed, Payload: []byte{codeOwn}}})
		if partner != nil {
			rt.PushCharacterFrames(division, partner.Name, []wire.Frame{{Opcode: wire.OpExchangeFailed, Payload: []byte{codePartner}}})
		}
	}
	if partner == nil {
		fail(wire.ExchangeErrCancelled, wire.ExchangeErrCancelled)
		return
	}
	if (finalOffer(own) || finalOffer(partnerSide)) && (partner.AccountID == "" || c.AccountID == "" || partner.AccountID == c.AccountID || !rt.exchangeInReach(division, c, partner)) {
		fail(wire.ExchangeErrCancelled, wire.ExchangeErrCancelled)
		return
	}
	codeOwn, codePartner := uint8(0), uint8(0)
	committed := rt.deps.UpdateMany([]*enterworld.Character{c, partner}, "exchange", func() bool {
		if c.DeletePending || partner.DeletePending {
			codeOwn, codePartner = wire.ExchangeErrCancelled, wire.ExchangeErrCancelled
			return false
		}
		mine, theirs := bagOf(c), bagOf(partner)
		outMine, okMine := rt.takeOffered(c, mine, own)
		outTheirs, okTheirs := rt.takeOffered(partner, theirs, partnerSide)
		if !okMine || !okTheirs || own.Gold > goldOf(c) || partnerSide.Gold > goldOf(partner) ||
			goldOf(c)-own.Gold > math.MaxInt64-partnerSide.Gold || goldOf(partner)-partnerSide.Gold > math.MaxInt64-own.Gold {
			codeOwn, codePartner = wire.ExchangeErrCancelled, wire.ExchangeErrCancelled
			return false
		}
		if !grantAll(mine, outTheirs) {
			codeOwn, codePartner = wire.ExchangeErrInventoryFull, wire.ExchangeErrPartnerSpace
			return false
		}
		if !grantAll(theirs, outMine) {
			codeOwn, codePartner = wire.ExchangeErrPartnerSpace, wire.ExchangeErrInventoryFull
			return false
		}
		if !removeOffered(mine, own) || !removeOffered(theirs, partnerSide) {
			codeOwn, codePartner = wire.ExchangeErrCancelled, wire.ExchangeErrCancelled
			return false
		}
		c.MissionInventory = rowsFromInvItems(mine.Items())
		partner.MissionInventory = rowsFromInvItems(theirs.Items())
		setGold(c, goldOf(c)-own.Gold+partnerSide.Gold)
		setGold(partner, goldOf(partner)-partnerSide.Gold+own.Gold)
		// The committed branch only: the trade's two records join this
		// door's transaction (tradehistory.go).
		rt.noteTrades(exchangeTradeRecords(division, c, partner, own, partnerSide))
		return true
	})
	if !committed {
		if codeOwn == 0 {
			codeOwn, codePartner = wire.ExchangeErrCancelled, wire.ExchangeErrCancelled
		}
		fail(codeOwn, codePartner)
		return
	}
	for _, who := range []*enterworld.Character{c, partner} {
		frames := []wire.Frame{
			{Opcode: wire.OpExchangeApproveResult, Payload: wire.EncodeExchangeResult(0)},
			{Opcode: wire.OpExchangeSucceeded},
		}
		if own.Gold != 0 || partnerSide.Gold != 0 {
			frames = append(frames, goldFrame(rt.characterSnapshot(division, who)))
		}
		rt.PushCharacterFrames(division, who.Name, frames)
	}
	log.Debugf("exchange: %s and %s swapped their offers", c.Name, partner.Name)
}

/*
================
takeOffered

Copies of the offered rows in exchange-slot order; false when an offered
slot no longer holds what was offered, including an item rewritten in place
since (offeredBody).
================
*/
func (rt *Runtime) takeOffered(c *enterworld.Character, bag *inventory.Inventory, side exchange.Side) ([]inventory.Item, bool) {
	var out []inventory.Item
	for _, offer := range side.Offers {
		if offer == nil {
			continue
		}
		item, ok := bag.At(offer.BagSlot)
		if !ok || item.RefObjID != offer.RefObjID || item.Quantity != offer.Quantity || !bytes.Equal(offeredBody(item), offer.Body) {
			return nil, false
		}
		if offer.FinalTransfer != item.RewardSale {
			return nil, false
		}
		if offer.FinalTransfer {
			if !rt.directPrize(c, offer.BagSlot, item) {
				return nil, false
			}
			item.RewardSale = false
			item.AccountSupply = true
		}
		out = append(out, item)
	}
	return out, true
}

/*
================
offeredBody

The identity an exchange or stall offer holds its item to: the encoded
body at a count of one, so a stall's partial count still matches. An alchemy
result rewrites plus and options in place without moving the item, and
the other player agreed only to the item as it was shown.
================
*/
func offeredBody(item inventory.Item) []byte {
	item.Quantity = 1
	return item.Body().Encode()
}

/*
================
grantAll
================
*/
func grantAll(bag *inventory.Inventory, items []inventory.Item) bool {
	for _, item := range items {
		if _, fault := bag.Grant(item); fault != nil {
			return false
		}
	}
	return true
}

/*
================
removeOffered
================
*/
func removeOffered(bag *inventory.Inventory, side exchange.Side) bool {
	for _, offer := range side.Offers {
		if offer == nil {
			continue
		}
		if _, fault := bag.Drop(offer.BagSlot); fault != nil {
			return false
		}
	}
	return true
}
