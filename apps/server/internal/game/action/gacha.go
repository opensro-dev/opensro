/*
===========================================================================

gacha.go - Magic Pop machine interaction, ticket rolls, and Gori prize exchange

Owns 0x7338 machine opening, 0x7053 ticket roll to win/loss vouchers, and
0x71BE voucher redemption through Gori (NPC_CH_GACHA_OPERATOR), including the
native equipment property roll (+1..+5 OptLevel, 5-bit white variance
+ durability, and blue magic options) and, on the v1.696 tables, the row's
[BIIV] property override (item/gacha/spec.go).

===========================================================================
*/

package action

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"os"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

const (
	gachaRollDenominator uint32 = 10000
	gachaRollSamples     uint32 = 1 << 15
)

// EnvGachaPoolV2 turns the port-only Magic Pop prize pool on (owner,
// 2026-10-20; not native). Unset is on; "off" restores the retail
// gachaitemset.txt pool byte-for-byte.
const EnvGachaPoolV2 = "SRO_GACHA_POOL_V2"

/*
================
GachaPoolV2FromEnv
================
*/
func GachaPoolV2FromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvGachaPoolV2))) {
	case "off", "0", "false", "no":
		return false
	}
	return true
}

// EnvMagicPopV1696 selects the v1.696 Magic POP tables (owner,
// 2026-11-27: the later client's Magic POP is the default). Unset is on;
// "off" keeps the v1.150 machine, with pool v2 under its own flag.
const EnvMagicPopV1696 = "SRO_MAGIC_POP_V1696"

/*
================
MagicPopV1696FromEnv
================
*/
func MagicPopV1696FromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvMagicPopV1696))) {
	case "off", "0", "false", "no":
		return false
	}
	return true
}

// Native Magic Pop refusal codes, answered [2][u8 code] on the request's
// reply opcode (0xB053 for the roll, 0xB1BE for the exchange). The reference
// server's dispatcher looks the gid up first (no such object: 0; wrong plane
// or non-adjacent sector: 3; beyond the class hit range: 4); its handlers
// then refuse in this order: no gacha service or set 0x1C0F, slot at or
// beyond the bag limit 0x1806, empty slot 0x1809, item not a ticket 0x1806,
// no win entry 2, mutation failure 5. A gid naming an object of another kind
// also reads as no such object here: the roster holds NPCs only. The native
// expired-ticket refusal 0x183D has no port trigger: bag rows carry no
// period state.
const (
	gachaRefusalNoObject   uint16 = 0
	gachaRefusalNoEntry    uint16 = 2
	gachaRefusalOutOfScope uint16 = 3
	gachaRefusalTooFar     uint16 = 4
	gachaRefusalFailed     uint16 = 5
	gachaRefusalBadSlot    uint16 = 0x1806
	gachaRefusalEmptySlot  uint16 = 0x1809
	gachaRefusalNoService  uint16 = 0x1C0F
)

/*
================
gachaRefusal

The one frame a refused roll or exchange answers with. A refusal that sent
nothing left the client in its waiting phase for good: it leaves that phase
only on the reply opcode.
================
*/
func gachaRefusal(opcode uint16, code uint16) []wire.Frame {
	return []wire.Frame{{Opcode: opcode, Payload: gacha.EncodeRefusal(code)}}
}

/*
================
gachaNpcAdmission

The native admission shared by the roll and the exchange: the gid names a
live object (else code 0), in the viewer's plane and adjacent sectors (3),
inside the NPC class hit range (4). The caller then tests its own service
mark and answers 0x1C0F. There is no selected-object test: closing the NPC
talk window releases the selection (0x74B3) while the Magic Pang window
stays open, and the reference server still answers the roll. The reason is
empty only when the NPC is admitted; the code is meaningful only beside a
reason (an admitted NPC and a missing object both carry 0).
================
*/
func (rt *Runtime) gachaNpcAdmission(
	divisionID string,
	character *enterworld.Character,
	gid uint32,
) (simulation.NpcDef, uint16, string) {
	if !rt.NpcSpawn.Enabled {
		return simulation.NpcDef{}, gachaRefusalNoObject, "the NPC roster is not live"
	}
	npc, ok := rt.npcForGID(gid)
	if !ok {
		return simulation.NpcDef{}, gachaRefusalNoObject, fmt.Sprintf("gid %d names no roster NPC", gid)
	}
	if !rt.npcVisibleTo(divisionID, character, npc) {
		return simulation.NpcDef{}, gachaRefusalOutOfScope, fmt.Sprintf("gid %d is outside the viewer's sector scope", gid)
	}
	if !rt.npcWithinHitRange(divisionID, character, npc) {
		return simulation.NpcDef{}, gachaRefusalTooFar, fmt.Sprintf("NPC %s is beyond its interaction range", npc.Codename)
	}
	return npc, 0, ""
}

// gachaOperatorCodename is the exchange operator Gori (RefObj 9252).
const gachaOperatorCodename = "NPC_CH_GACHA_OPERATOR"

/*
================
ConfigureGacha

ConfigureGacha loads the authoritative v1.150 Gacha tables and card refs.
Construction fails rather than registering a ticket-consuming opcode over
incomplete data.
================
*/
func (rt *Runtime) ConfigureGacha(textdataDir string) error {
	levelCap, err := progression.LevelCapFromEnv()
	if err != nil {
		return err
	}
	rt.GachaLevelCap = levelCap
	catalog, poolV2, err := LoadGachaCatalog(textdataDir, rt.deps.ItemReferences())
	if err != nil {
		return err
	}
	if catalog.V1696 {
		if err := rt.validateGachaSpecs(catalog); err != nil {
			return err
		}
		log.Infof("gacha: v1.696 Magic POP tables active (%s), %d prizes; pool v2 retired",
			EnvMagicPopV1696, len(catalog.Prizes()))
	} else if poolV2 {
		log.Infof("gacha: port-only prize pool v2 active (%s); the shipped gachaitemset.txt is untouched", EnvGachaPoolV2)
	}
	rt.GachaPoolV2 = poolV2
	rt.GachaCatalog = catalog
	return nil
}

/*
================
LoadGachaCatalog

The machine and the public catalogue share table selection and prize
overrides. The later tables take precedence when present.
================
*/
func LoadGachaCatalog(textdataDir string, items enterworld.ItemRefSource) (*gacha.Catalog, bool, error) {
	load := gacha.LoadCatalog
	poolV2 := GachaPoolV2FromEnv()
	if MagicPopV1696FromEnv() {
		if gacha.HasV1696Tables(textdataDir) {
			load = gacha.LoadCatalogV1696
			poolV2 = false
		} else {
			log.Warnf("gacha: %s is on but %s is absent; serving the v1.150 machine", EnvMagicPopV1696, gacha.PrizeTableV1696)
		}
	}
	catalog, err := load(textdataDir, items)
	if err != nil {
		return nil, false, err
	}
	if poolV2 {
		if err := catalog.ApplyPoolV2(items); err != nil {
			return nil, false, err
		}
	}
	if err := applyMagicPopSealChances(catalog, items); err != nil {
		return nil, false, err
	}
	return catalog, poolV2, nil
}

/*
================
validateGachaSpecs

The v1.188 row loader's M check: the option exists at the token's degree
and its value lies in the option's range (see
research/findings/magic-pop-biiv-server-v1188.md). It needs the
magic option table, so it runs once the alchemy catalogue is in; a
runtime without one (unit fixtures) defers the check to the exchange,
which refuses an unresolved option.
================
*/
func (rt *Runtime) validateGachaSpecs(catalog *gacha.Catalog) error {
	if rt.Alchemy == nil {
		return nil
	}
	for _, prize := range catalog.Prizes() {
		for _, token := range prize.Spec.MagicOptions() {
			if _, err := rt.gachaSpecOption(token); err != nil {
				return fmt.Errorf("gacha: entry %d: %w", prize.EntryID, err)
			}
		}
	}
	return nil
}

/*
================
gachaSpecOption

One M token as an item magic option word: the option row's id in the low
half, the value in the high half (the same store the exchange writes for
a rolled option).
================
*/
func (rt *Runtime) gachaSpecOption(token gacha.SpecToken) (uint64, error) {
	if rt.Alchemy == nil {
		return 0, fmt.Errorf("magic option table is unavailable for %s", token.Name)
	}
	option, ok := rt.Alchemy.OptionByTag(token.Tag, int(token.Level))
	if !ok {
		return 0, fmt.Errorf("magic option %s has no degree %d row", token.Name, token.Level)
	}
	low, high, ok := alchemy.MagicValueBounds(option)
	if !ok || token.Value < int64(low) || token.Value > int64(high) {
		return 0, fmt.Errorf("magic option %s value %d is outside %d..%d", token.Name, token.Value, low, high)
	}
	return uint64(token.Value)<<32 | uint64(option.ID), nil
}

/*
================
GachaPoolReference

The published v1.696 pool (enterworld.GachaPoolReference); nil on the
v1.150 machine. Each M token's option line carries the magicoption row id
the exchange writes (gachaSpecOption), so the browser's tooltip reads the
same id the server pays.
================
*/
func (rt *Runtime) GachaPoolReference() *enterworld.GachaPoolReference {
	return rt.GachaCatalog.PublicPool(rt.GachaLevelCap, rt.gachaOptionID)
}

/*
================
gachaOptionID

The magicoption row id of one M token: the row its tag and degree resolve
to (alchemy's OptionByTag, the resolver the reference server uses), which
is the id the exchange stores in the option word's low half. A runtime
with no magic option table resolves none.
================
*/
func (rt *Runtime) gachaOptionID(token gacha.SpecToken) (uint16, bool) {
	if rt == nil || rt.Alchemy == nil {
		return 0, false
	}
	option, ok := rt.Alchemy.OptionByTag(token.Tag, int(token.Level))
	if !ok {
		return 0, false
	}
	return option.ID, true
}

/*
================
GachaRuleState

What ConfigureGacha settled, for the public rules page: v1696 is the table
generation actually loaded (false when the flag is on but the tables are
absent and the v1.150 machine is served), and poolV2 is the port-only pool
actually in force.
================
*/
func (rt *Runtime) GachaRuleState() (v1696, poolV2 bool) {
	if rt == nil {
		return false, false
	}
	return rt.GachaCatalog != nil && rt.GachaCatalog.V1696, rt.GachaPoolV2
}

/*
================
secureGachaRoll
================
*/
func secureGachaRoll() (uint32, error) {
	value, err := rand.Int(rand.Reader, big.NewInt(int64(gachaRollSamples)))
	if err != nil {
		return 0, fmt.Errorf("gacha: random source: %w", err)
	}
	// Native rand() returns 15 bits; the reference server takes %10000.
	// Keep its distribution while retaining the server-owned secure source.
	return gachaRollSample(uint32(value.Uint64())), nil
}

/*
================
gachaRollSample
================
*/
func gachaRollSample(sample uint32) uint32 {
	return sample % gachaRollDenominator
}

/*
================
gachaWins
================
*/
func gachaWins(roll, threshold uint32) bool {
	return roll < threshold
}

/*
================
GachaWinChance

The exact probability of winning the selected prize. Each complete
modulo cycle contributes threshold wins. The final partial cycle
contributes the lesser of its length and the threshold.
================
*/
func GachaWinChance(threshold uint32) float64 {
	threshold = min(threshold, gachaRollDenominator)
	wins := (gachaRollSamples/gachaRollDenominator)*threshold +
		min(gachaRollSamples%gachaRollDenominator, threshold)
	return float64(wins) / float64(gachaRollSamples)
}

/*
================
registerGacha
================
*/
func (rt *Runtime) registerGacha(hub *transport.Hub) {
	hub.Handle(gacha.OpRoll, func(
		session *transport.Session,
		opcode uint16,
		payload []byte,
	) {
		character, divisionID, bound := enterworld.SessionCharacter(rt.deps, session)
		if !bound {
			log.Debugf("gacha: 0x%04X from unbound session %d discarded", opcode, session.ID)
			return
		}
		frames, refusal := rt.HandleGachaRoll(divisionID, character, payload)
		if refusal != "" {
			log.Debugf("gacha: 0x7053 refused for %s: %s", character.Name, refusal)
		}
		// A refusal carries its one [2][code] frame: dropping it would strand
		// the client in its waiting phase until relog.
		sendFrames(session, frames)
	})
	hub.Handle(gacha.OpExchange, func(
		session *transport.Session,
		opcode uint16,
		payload []byte,
	) {
		character, divisionID, bound := enterworld.SessionCharacter(rt.deps, session)
		if !bound {
			log.Debugf("gacha: 0x%04X from unbound session %d discarded", opcode, session.ID)
			return
		}
		frames, refusal := rt.HandleGachaExchange(divisionID, character, payload)
		if refusal != "" {
			log.Debugf("gacha: 0x71BE refused for %s: %s", character.Name, refusal)
		}
		sendFrames(session, frames)
	})
}

/*
================
HandleGachaNpcAction

HandleGachaNpcAction accepts only the exact action-0x27 native composition:
0x7338 [boundGid][0x10000]. It must name the actor's currently selected,
live roster NPC and that NPC must occur in gachanpcmap.txt. Every refusal
answers the generic lane's 0xB338 kind-2 frame (npcFunctionRefusal), so
the client's pending function request retires; the string is only logged.
================
*/
func (rt *Runtime) HandleGachaNpcAction(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) ([]wire.Frame, string) {
	if character == nil {
		return nil, "characterNotFound"
	}
	if rt.GachaCatalog == nil {
		return npcFunctionRefusal(wire.ErrCodeInvalidRequest), "Gacha catalogue is unavailable"
	}
	gid, actionFlags, err := gacha.DecodeNpcAction(payload)
	if err != nil {
		return npcFunctionRefusal(wire.ErrCodeInvalidRequest), err.Error()
	}
	if actionFlags != gacha.InteractionFlagGacha {
		return npcFunctionRefusal(wire.ErrCodeInvalidRequest), fmt.Sprintf("unsupported action flags 0x%X", actionFlags)
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()
	if selected, ok := rt.Selected.Get(divisionID, character.Name); !ok || selected != gid {
		return npcFunctionRefusal(selectObjectNotFound), "bound NPC is not the current selected object"
	}
	// The same live world/region admission as the generic NPC owner: a
	// selected gid can survive travel, so roster presence is not enough.
	npc, ok := rt.npcForCurrentViewer(divisionID, character, gid)
	if !ok {
		return npcFunctionRefusal(selectObjectNotFound), fmt.Sprintf("gid %d is not a live Gacha roster NPC", gid)
	}
	if !rt.GachaCatalog.HasNpc(npc.RefObjID) {
		return npcFunctionRefusal(npcFunctionNotOffered), fmt.Sprintf("NPC RefObjID %d has no v1.150 Gacha set", npc.RefObjID)
	}
	if !rt.npcWithinHitRange(divisionID, character, npc) {
		return npcFunctionTooFar(), fmt.Sprintf("NPC %s is beyond its interaction range", npc.Codename)
	}
	return []wire.Frame{{
		Opcode:  gacha.OpInteractionState,
		Payload: gacha.EncodeOpenInteraction(),
	}}, ""
}

/*
================
voucherBindingFrames

Port-only, custom. The native 0x3645 delta has no field for the ownership
marks (item/wire/binding.go), so a client keeps the spent card's. When the
voucher's marks differ from the card's, the row is sent once more, whole, by
the quest grant's 0xB06D type 0x0E, which prints no gain line for an item
already in the slot. It follows the result, so the window still reads the
delta's voucher first.
================
*/
func voucherBindingFrames(card, voucher enterworld.InventoryRow) []wire.Frame {
	if card.CharacterBound == voucher.CharacterBound && card.AccountSupply == voucher.AccountSupply &&
		card.RewardSale == voucher.RewardSale {
		return nil
	}
	item := invItemsFromRowsWithin([]enterworld.InventoryRow{voucher}, voucher.Slot+1)[0]
	body := item.Body()
	payload := wire.NewWriter(4 + body.EncodedSize()).U8(1).U8(14).U8(item.Slot).U8(0).Bytes(body.Encode()).Payload()
	return []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: payload}}
}

/*
================
HandleGachaRoll

HandleGachaRoll applies one atomic Magic Pop transaction. The request
names the machine gid, the gachaitemset entry and the ticket slot.
Admission is the native one (gachaNpcAdmission, then gacha set, bag limit,
ticket row, entry lookup); every refusal answers one B053 [2][u8 code],
the native answer the client's waiting phase ends on. On commit the ticket
row becomes a native win/loss result card; 0x3645 reaches the client before
B053 so CIFGhaCha_ApplyResult observes the new ref and reward map. A
committed win also publishes the shard-wide 0x30C0 banner (#2425).
================
*/
func (rt *Runtime) HandleGachaRoll(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) ([]wire.Frame, string) {
	if character == nil {
		return nil, "characterNotFound"
	}
	if rt.GachaCatalog == nil || rt.GachaRoll == nil {
		return gachaRefusal(gacha.OpResult, gachaRefusalFailed), "Gacha catalogue or random source is unavailable"
	}
	request, err := gacha.DecodeRollRequest(payload)
	if err != nil {
		return gachaRefusal(gacha.OpResult, gachaRefusalBadSlot), err.Error()
	}
	// The wire shape bound; the authority door checks the character's capacity.
	if request.InventorySlot < inventory.EquipmentSlotEnd ||
		request.InventorySlot >= inventory.MaxBagEnd {
		return gachaRefusal(gacha.OpResult, gachaRefusalBadSlot),
			fmt.Sprintf("inventory slot %d is outside the bag", request.InventorySlot)
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()
	npc, code, reason := rt.gachaNpcAdmission(divisionID, character, request.BoundNpcGID)
	if reason != "" {
		return gachaRefusal(gacha.OpResult, code), reason
	}
	if !rt.GachaCatalog.HasNpc(npc.RefObjID) {
		return gachaRefusal(gacha.OpResult, gachaRefusalNoService),
			fmt.Sprintf("NPC RefObjID %d has no v1.150 Gacha set", npc.RefObjID)
	}
	if !inventory.IsBagSlot(request.InventorySlot, inventory.BagEnd(character)) {
		return gachaRefusal(gacha.OpResult, gachaRefusalBadSlot),
			fmt.Sprintf("inventory slot %d is beyond the bag limit", request.InventorySlot)
	}
	rowIndex := -1
	for index := range character.MissionInventory {
		if character.MissionInventory[index].Slot == int64(request.InventorySlot) {
			rowIndex = index
			break
		}
	}
	if rowIndex < 0 {
		return gachaRefusal(gacha.OpResult, gachaRefusalEmptySlot),
			fmt.Sprintf("inventory slot %d is empty", request.InventorySlot)
	}
	if row := &character.MissionInventory[rowIndex]; row.RefObjID != rt.GachaCatalog.Card.RefObjID ||
		row.TypeFlags != rt.GachaCatalog.Card.TypeFlags ||
		row.Codename != rt.GachaCatalog.Card.Codename {
		return gachaRefusal(gacha.OpResult, gachaRefusalBadSlot),
			fmt.Sprintf("inventory slot %d holds no Magic Pop ticket", request.InventorySlot)
	}
	prize, ok := rt.GachaCatalog.PrizeForNpc(npc.RefObjID, request.SelectedEntryID)
	if !ok {
		return gachaRefusal(gacha.OpResult, gachaRefusalNoEntry), fmt.Sprintf(
			"entry %d is not mapped to NPC RefObjID %d",
			request.SelectedEntryID,
			npc.RefObjID,
		)
	}
	// INFERENCE: the v1.696 client lists a row only while the level cap
	// reaches its column 16 (the cap byte gate in CIFGhaCha); the server
	// refuses the same rows, so a forged request cannot pick one.
	if int64(prize.MinLevelCap) > rt.GachaLevelCap {
		return gachaRefusal(gacha.OpResult, gachaRefusalNoEntry), fmt.Sprintf(
			"entry %d needs level cap %d, the server's is %d",
			request.SelectedEntryID, prize.MinLevelCap, rt.GachaLevelCap,
		)
	}

	failure := "ticket row changed before commit"
	var frames []wire.Frame
	rolledWin, sunBound := false, false
	var rolledReward, rolledQuantity uint32
	committed := rt.deps.Update(character, "gacha-roll", func() bool {
		if character.DeletePending || !inventory.IsBagSlot(request.InventorySlot, inventory.BagEnd(character)) {
			return false
		}
		rowIndex := -1
		for index := range character.MissionInventory {
			if character.MissionInventory[index].Slot == int64(request.InventorySlot) {
				rowIndex = index
				break
			}
		}
		if rowIndex < 0 {
			return false
		}
		row := &character.MissionInventory[rowIndex]
		if row.ForgeBound || row.StackCount != 1 || row.RefObjID != rt.GachaCatalog.Card.RefObjID ||
			row.TypeFlags != rt.GachaCatalog.Card.TypeFlags ||
			row.Codename != rt.GachaCatalog.Card.Codename {
			return false
		}

		roll, err := rt.GachaRoll()
		if err != nil {
			failure = err.Error()
			return false
		}
		if roll >= gachaRollDenominator {
			failure = "Gacha random source returned an out-of-range value"
			return false
		}
		target := prize
		win := gachaWins(roll, prize.ChancePer10000)
		if !win {
			sample, err := rt.GachaRoll()
			if err != nil {
				failure = err.Error()
				return false
			}
			waste, ok := rt.GachaCatalog.WastePrizeForNpc(npc.RefObjID, sample)
			if !ok {
				failure = "Gacha waste draw is unavailable or out of range"
				return false
			}
			prize = waste
		}

		rolledWin = win
		rolledReward, rolledQuantity = prize.RewardRefObjID, prize.Quantity
		result := rt.GachaCatalog.LoseCard
		code := gacha.ResultLose
		if win {
			result = rt.GachaCatalog.WinCard
			code = gacha.ResultWin
		}
		// Natively both parameters are written for either result card.
		magicOptions := []uint64{uint64(prize.RewardRefObjID), uint64(prize.Quantity)}
		delta := gacha.EncodeResultItemDelta(request.InventorySlot, result.RefObjID, prize.RewardRefObjID, prize.Quantity)
		sunBound = rt.sunPrizeAccountBound(prize.RewardRefObjID)
		card := *row
		// Normalize legacy earned pickups that did not carry the binding
		// bit. Only a redeemed prize can receive a sale right.
		*row = enterworld.InventoryRow{
			RecordID:       rt.recordGachaRoll(character, row.RecordID, request.SelectedEntryID, target, prize, win),
			Slot:           int64(request.InventorySlot),
			RefObjID:       result.RefObjID,
			Codename:       result.Codename,
			TypeFlags:      result.TypeFlags,
			VarianceBits:   "0",
			StackCount:     1,
			MagicOptions:   magicOptions,
			CharacterBound: rt.GachaEarnSources || row.CharacterBound || sunBound,
			AccountSupply:  sunBound,
		}
		frames = []wire.Frame{
			{Opcode: gacha.OpItemStateDelta, Payload: delta},
			{Opcode: gacha.OpResult, Payload: gacha.EncodeResult(code)},
		}
		frames = append(frames, voucherBindingFrames(card, *row)...)
		return true
	})
	if !committed {
		return gachaRefusal(gacha.OpResult, gachaRefusalFailed), failure
	}
	if rt.GachaPoolV2 {
		outcome := "lose"
		if rolledWin {
			outcome = "win"
		}
		log.Infof("gacha pool v2: %s rolled entry %d at NPC %d: %s, reward %d x%d",
			character.Name, request.SelectedEntryID, npc.RefObjID, outcome, rolledReward, rolledQuantity)
	}
	if rolledWin {
		// The win is announced to the whole shard (#2425): the winner
		// reads the banner at the tail of their own burst, every other
		// session through the shard push, as for a Global Chatting line.
		// A loss announces nothing, and a refused roll never reaches
		// here, so no uncommitted win is ever published.
		announce := wire.Frame{Opcode: gacha.OpWinAnnounce,
			Payload: gacha.EncodeWinAnnounce(rolledReward, uint16(rolledQuantity))}
		frames = append(frames, announce)
		if rt.PushShardPeerFrames != nil {
			rt.PushShardPeerFrames(divisionID, character.Name, []wire.Frame{announce})
		}
		// The Event-feed line naming the winner (#2852), behind its
		// flag; the banner above goes out either way.
		rt.announceGachaWin(divisionID, character.Name, rolledReward, rolledQuantity, rt.Now().UnixMilli())
		if sunBound {
			frames = append(frames, exchangeBanner(sunBoundNotice))
		} else if rt.GachaEarnSources && rt.HonorWallet != nil && rt.Market != nil {
			ref, ok := rt.deps.ItemReferences().ItemRefByID(rolledReward)
			if ok && ref != nil && commerce.GachaSeal(ref.Codename, ref.TypeFlags()) {
				frames = append(frames, exchangeBanner("Redeem at Gori. You can equip or upgrade this seal and sell it once for gold on the Market."))
			}
		}
	}
	return frames, ""
}
