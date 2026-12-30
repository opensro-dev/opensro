/*
===========================================================================

itemuse.go - inventory admission and atomic consumable dispatch

Validate the authoritative row and its requirements before choosing a family.
Each family commits its effect and inventory consumption through one update.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"math"
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/recovery"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	cosSummonBusy     uint8 = 5
	cosSummonInBattle uint8 = 0x78
	cosSummonPosture  uint8 = 0x7a
)

// zombiePotionHPFloor is the v1.150 rule as reported by the owner from the
// original client: reversed potion damage stops at one HP. The server binary
// is not available to check it.
const zombiePotionHPFloor int64 = 1

/*
================
cosSummonerType
================
*/
func cosSummonerType(typeIDs [4]int64) bool {
	return typeIDs == [4]int64{3, 3, 3, 2}
}

/*
================
consumeItemUseRow

Replace the inventory slice so published snapshots retain their old values.
The caller has already validated the slot and positive stack count. An item
in the operator's unlimited set (UnlimitedItems, the beta starter kit) takes
effect without being spent.
================
*/
func (rt *Runtime) consumeItemUseRow(character *enterworld.Character, rowIndex int) uint16 {
	row := character.MissionInventory[rowIndex]
	if rt.UnlimitedItems[row.Codename] {
		return uint16(row.StackCount)
	}
	remaining := uint16(row.StackCount - 1)
	if remaining == 0 {
		nextRows := make([]enterworld.InventoryRow, 0, len(character.MissionInventory)-1)
		nextRows = append(nextRows, character.MissionInventory[:rowIndex]...)
		nextRows = append(nextRows, character.MissionInventory[rowIndex+1:]...)
		character.MissionInventory = nextRows
	} else {
		nextRows := append([]enterworld.InventoryRow(nil), character.MissionInventory...)
		nextRows[rowIndex].StackCount = int64(remaining)
		character.MissionInventory = nextRows
	}
	return remaining
}

/*
================
itemUseFailure
================
*/
func itemUseFailure(errorCode uint8) OpResult {
	return OpResult{Frames: []wire.Frame{{
		Opcode:  wire.OpItemUseResponse,
		Payload: wire.EncodeItemUseError(errorCode),
	}}}
}

// statRecallTopItem and statRecallTopLevel: under the statrecall preset the
// top recall scroll serves 81-110 (owner, 2026-10-26, #1609), since v1.150
// ships no tier past 90.
const (
	statRecallTopItem  = "ITEM_MALL_STATS_POINT_RECALL_81LV"
	statRecallTopLevel = 110
)

/*
================
statRecallWindow

Port-only, not native (#1609). A recall scroll's itemdata carries its tier
as two level requirements, the first and last level (9258: 81 and 90);
the native any-of walk (itemUseRequirements) admits from the first and
never stops at the last, so while the mall sells the scrolls this holds
the character to the last too: a level-85 cannot spend the 30-silk 1-40
scroll. The top scroll's last level is statRecallTopLevel.
================
*/
func statRecallWindow(character *enterworld.Character, ref *enterworld.ItemRef) bool {
	levels, last := 0, int64(0)
	for slot := 0; slot < 4; slot++ {
		if ref.ReqQuadTypes[slot] == 1 {
			levels++
			last = max(last, ref.ReqQuadValues[slot])
		}
	}
	if ref.Codename == statRecallTopItem {
		levels, last = 2, statRecallTopLevel
	}
	// One level requirement names no last level.
	if levels < 2 {
		return true
	}
	requirements := characterEquipRequirements{character: character}
	return requirements.characterLevel() <= last
}

/*
================
potionType
================
*/
func potionType(typeIDs [4]int64) (uint8, bool) {
	if typeIDs[0] != 3 || typeIDs[1] != 3 || typeIDs[2] != 1 {
		return 0, false
	}
	tid4 := typeIDs[3]
	return uint8(tid4), tid4 >= 1 && tid4 <= 3
}

func cureCooldown(tid4 int64) (int, int64) {
	if tid4 == 1 {
		return 0, 20100
	}
	return 1, 1100
}

/*
================
itemUseCommit

The character update door an item use commits its effect and consumption
through: the immediate door for a client request, which must be committed
before the answer, and the tick's deferred door for a server actor the
simulation tick drives, whose row the tick batch commits (#4587).
================
*/
type itemUseCommit func(character *enterworld.Character, label string, update func() bool) bool

/*
==================
HandleItemUse

HandleItemUse is the server authority for the common v1.150 potion path:
strict 0x75BD decode, selected-row/type echo validation, itemdata-driven
HP/MP recovery, one-unit stack consumption, then the exact 0xB5BD success
row followed by the normal 0x33A6 vitals refresh.

admittedItemUseFamily owns the closed recovery/summoner/pet-skill dispatch.
Other client 6961B0 families remain refused until their effect, prerequisites,
cooldown and result conversation are implemented together.
==================
*/
func (rt *Runtime) HandleItemUse(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) OpResult {
	result := rt.handleItemUse(divisionID, character, payload, rt.deps.Update)
	return rt.noteItemUseResult(divisionID, character, payload, result)
}

/*
================
handleItemUse

The item use itself (HandleItemUse names a refusal in the log).
================
*/
func (rt *Runtime) handleItemUse(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
	commit itemUseCommit,
) OpResult {
	request, tail, err := wire.ReadItemUseRequest(payload)
	// Check the wire's maximum here; the authority door checks the current
	// character capacity before a persisted row can authorize an effect.
	if err != nil || character == nil || !inventory.IsBagSlot(request.Slot, inventory.MaxBagEnd) {
		return itemUseFailure(wire.ErrCodeInvalidRequest)
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()

	// The native use door refuses while the character interacts with a
	// stall, as its keeper or as a visitor, before the item is read
	// (ErrCodeCantUseItemWhileInteract). An open exchange is a
	// different interaction state and keeps its uses.
	if rt.Stalls.Keeping(divisionID, character.Name) {
		return itemUseFailure(wire.ErrCodeCantUseItemWhileInteract)
	}
	if _, visiting := rt.Stalls.Visiting(divisionID, character.Name); visiting {
		return itemUseFailure(wire.ErrCodeCantUseItemWhileInteract)
	}

	// Port-only (SRO_CHAT_ITEM_LINKS): a Global Chatting line's warehouse
	// links are read here, before the door that holds the store's lock.
	globalChatStorage := rt.globalChatStorageLinks(divisionID, character, request, tail)
	result := itemUseFailure(wire.ErrCodeInvalidRequest)
	// A use that revives the player publishes after its commit (revivalFrames
	// rebinds the resident region, which reads the committed character).
	var after func()
	var used *enterworld.ItemRef
	// A name-change scroll the closure admitted: the rename queues after
	// this door closes, then the scroll is spent (namechange.go).
	var queuedName string
	var queuedNowMs int64
	// A crest delete the closure admitted: the crest clears after this
	// door closes, then the item is spent (crestdelete.go).
	var crestDelete string
	// A warehouse addition the closure admitted: the room grows after
	// this door closes, then the item is spent (expansion.go).
	var warehouseUse *pendingWarehouseUse
	// A guild recall the closure admitted: the gates judge, the scroll
	// is spent and the guild is asked after this door closes
	// (guildrecall.go).
	var recallUse *guildRecallUse
	// A reverse party move the closure admitted: the member's standing
	// point is judged and the cast started after this door closes
	// (reverseuser.go).
	var reverseParty *reversePartyMove
	// A siege manual the closure admitted: judged, spent and raised
	// after this door closes (siege_manual.go).
	var siegeManual *siegeManualUse
	// A fortress tablet the closure admitted: judged, spent and its
	// monster raised after this door closes (siege_tablet.go).
	var siegeTablet *siegeTabletUse
	// A shock bomb the closure admitted: judged, cast and spent after
	// this door closes (shock_bomb.go).
	var shockBomb *shockBombUse
	// The object the 0x3449 sparkle plays on: the user, unless the item
	// names a pet (petItemVisualTarget).
	var visualGID uint32
	var mercenaryContext domain.MercenaryContext
	// Read before the door: the guild read inside it would deadlock
	// (admitContext.FortressRole).
	fortressRole := rt.guildFortressRole(divisionID, character)
	atStable := rt.FellowEvolution && request.TypeWord == wire.PackTypeFlags(3, 3, 15, 30) && rt.fellowEvolutionAtStable(divisionID, character)
	update := func() bool {
		if character.DeletePending || rt.deps.ItemReferences() == nil ||
			!inventory.IsBagSlot(request.Slot, inventory.BagEnd(character)) {
			return false
		}

		rowIndex := -1
		for index := range character.MissionInventory {
			if character.MissionInventory[index].Slot == int64(request.Slot) {
				if rowIndex >= 0 {
					return false // Ambiguous persisted slot identity cannot authorize use.
				}
				rowIndex = index
			}
		}
		if rowIndex < 0 {
			return false
		}
		row := character.MissionInventory[rowIndex]
		if row.StackCount < 1 || row.StackCount > 0xFFFF {
			return false
		}

		ref, ok := rt.deps.ItemReferences().ItemRefByCodename(row.Codename)
		if !ok || ref == nil ||
			ref.RefObjID == 0 || ref.RefObjID != row.RefObjID || ref.Codename != row.Codename ||
			ref.TypeFlags() != row.TypeFlags ||
			request.TypeWord != row.TypeFlags {
			return false
		}
		family := admittedItemUseFamily(ref)
		used = ref
		// Only the resurrection scroll is usable dead; it refuses the living
		// itself, as natively.
		if family != itemUseResurrection && !enterworld.CharacterAlive(character) {
			result = itemUseFailure(wire.ErrCodeItemUseDead)
			return false
		}
		// Natively the siege-world refusal precedes every per-class use
		// (fortitemuse.go), so it answers even for a class the port
		// does not serve.
		if fortressRefusesItem(character, ref) {
			result = itemUseFailure(errCodeFortItemUse)
			return false
		}
		if family == itemUseUnsupported {
			result.DiagnosticRefusal = "item-use: unsupported reference family " + ref.Codename
			return false
		}
		if family == itemUseNameChange && !rt.NameChangeScroll {
			// Port-only (#1689): with the flag off the scroll is the
			// native game - an item no family serves.
			result.DiagnosticRefusal = "item-use: name change scroll is off (" + EnvNameChangeScroll + ")"
			return false
		}
		if family == itemUseBerserkLook && !rt.BerserkLooks {
			result.DiagnosticRefusal = "item-use: Berserk looks are off (" + EnvBerserkLooks + ")"
			return false
		}
		// Port-only: a reset scroll with its own switch off is the native
		// game, its item sold nowhere (commerce/resetscrolls.go).
		if scroll, isReset := commerce.ResetScrollByCodename(ref.Codename); isReset && !rt.ResetScrolls[scroll.Kind] {
			result.DiagnosticRefusal = "item-use: reset scroll is off (" + scroll.Env + ")"
			return false
		}
		if family == itemUseEquipSwitch {
			// Port-only: with its own flag off a switch scroll is the
			// native game (commerce/equipswitch.go).
			if scroll, _ := commerce.EquipSwitchScrollByCodename(ref.Codename); !rt.EquipSwitch[scroll.Kind] {
				result.DiagnosticRefusal = "item-use: equipment switch scroll is off (" + scroll.Env + ")"
				return false
			}
		}
		if code := itemUseRequirements(character, ref); code != 0 {
			result = itemUseFailure(code)
			return false
		}
		if family == itemUseSpiritWake {
			if len(tail) != 0 {
				return false
			}
			return rt.wakeSpirit(character, ref, rowIndex, request, &result)
		}
		if code := rt.hwanItemRequirement(character, ref); code != 0 {
			result = itemUseFailure(code)
			return false
		}
		nowMs := rt.Now().UnixMilli()
		switch family {
		case itemUseQuestTool, itemUseBerserk, itemUseRecovery:
			// The families with no COOLTIME check of their own.
			if itemReuseDelayed(character, ref, nowMs) {
				result = itemUseFailure(wire.ErrCodeItemReuseDelay)
				return false
			}
		}
		if family == itemUseMercenary {
			if len(tail) != 0 {
				return false
			}
			return rt.useMercenaryScroll(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, mercenaryContext, &result)
		}
		if family == itemUseSummonScroll {
			if len(tail) != 0 {
				return false
			}
			return rt.useSummonScroll(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, &result)
		}
		if family == itemUsePartySummonScroll {
			if len(tail) != 0 {
				return false
			}
			return rt.usePartySummonScroll(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, &result)
		}
		if family == itemUseSummonFlower {
			return rt.useSummonFlower(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, tail, &result)
		}
		if family == itemUseMonsterSummonScroll {
			if len(tail) != 0 {
				return false
			}
			return rt.useMonsterSummonScroll(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, &result)
		}
		if family == itemUsePandoraBox {
			if len(tail) != 0 {
				return false
			}
			return rt.usePandoraBox(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, &result)
		}
		if family == itemUseStructureRepair {
			return rt.useStructureRepair(character, skillItemUse{division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs, fortressRole: fortressRole}, tail, &result)
		}
		if family == itemUseQuestTool {
			if len(tail) != 0 || rt.UseQuestItem == nil || character.NativeTeleportMode != 0 {
				return false
			}
			at := rt.liveSpawn(simulation.WorldKey(divisionID, character.Name), character, nowMs)
			frames, admitted := rt.UseQuestItem(character, ref.Codename, at, nowMs)
			if !admitted {
				result.Frames = append(result.Frames, frames...)
				return false
			}
			// A quest tool may grant its result before it is spent (the
			// warehouse amulets): find the used row again by its slot.
			rowIndex = slices.IndexFunc(character.MissionInventory, func(row enterworld.InventoryRow) bool {
				return row.Slot == int64(request.Slot) && row.Codename == ref.Codename
			})
			if rowIndex < 0 {
				return false
			}
			remaining := rt.consumeItemUseRow(character, rowIndex)
			startItemReuse(character, ref, nowMs)
			result.Frames = []wire.Frame{{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}
			result.Frames = append(result.Frames, frames...)
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family == itemUseBerserk {
			// Native49B710: no recovery cooldown; a full gauge still consumes the item.
			if character.NativeBodyStatus == 1 {
				result = itemUseFailure(0xce)
				return false
			}
			changed := character.ModifyBerserkPoints(5)
			remaining := rt.consumeItemUseRow(character, rowIndex)
			startItemReuse(character, ref, nowMs)
			result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}}
			if changed {
				result.Frames = append(result.Frames, berserkPointsFrame(character, 0))
			}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family == itemUseTempleHole {
			if len(tail) != 0 {
				return false
			}
			return rt.useTempleHole(divisionID, character, ref, rowIndex, request, nowMs, &result)
		}
		if family == itemUseCollectionBook {
			if len(tail) != 0 {
				return false
			}
			return rt.useCollectionBook(character, ref, rowIndex, request, &result)
		}
		if family == itemUseComposite {
			if len(tail) != 0 {
				return false
			}
			return rt.useCompositeScroll(divisionID, character, ref, rowIndex, request, nowMs, &result)
		}
		if family == itemUseReturn {
			return rt.beginReturnScroll(divisionID, character, ref, rowIndex, request, nowMs, &result)
		}
		if family == itemUseReverseReturn {
			// The tail is the u8 point the client's choice box picked (6971B0),
			// or the port-only map choice 7 with its u32 point id (reversemap.go),
			// or one of the two later destinations (reverseuser.go): the party
			// choice 4 with its u32 member gid, the user choice 5 and the
			// enroll choice 6 with no tail behind the byte.
			target := reverseReturnTarget{}
			switch {
			case len(tail) == 1:
				target.choice = tail[0]
			case len(tail) == reverseMapTailBytes && tail[0] == reverseReturnMapChoice:
				target.choice, target.point = tail[0], binary.LittleEndian.Uint32(tail[1:])
			case len(tail) == reverseMapTailBytes && tail[0] == reverseReturnPartyChoice:
				target.choice, target.member = tail[0], binary.LittleEndian.Uint32(tail[1:])
			default:
				return false
			}
			if target.choice == reverseReturnEnrollChoice {
				return rt.enrollReverseUserPoint(divisionID, character, request, uint16(row.StackCount), nowMs, &result)
			}
			if target.choice == reverseReturnPartyChoice {
				// The member's standing point is read after this door
				// closes (finishReversePartyMove): admit the shape here.
				reverseParty = &reversePartyMove{member: target.member, nowMs: nowMs}
				return false
			}
			return rt.beginReverseReturnScroll(divisionID, character, ref, rowIndex, target, nowMs, &result)
		}
		if family == itemUseRepairHammer {
			if len(tail) != 0 {
				return false
			}
			repaired := rt.hammerRepair(divisionID, character)
			if len(repaired.actor) == 0 {
				result = itemUseFailure(errCodeNothingToRepair)
				return false
			}
			remaining := rt.consumeItemUseRow(character, rowIndex)
			result = OpResult{Frames: append([]wire.Frame{{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}, repaired.actor...),
				Broadcast: repaired.public}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family == itemUseStallDecoration {
			// Natively item-use case 3: the item's reference id becomes the
			// character's permanent stall decoration; an open stall keeps the
			// booth it opened with until it reopens.
			if len(tail) != 0 {
				return false
			}
			character.StallDecoration = ref.RefObjID
			remaining := rt.consumeItemUseRow(character, rowIndex)
			result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family == itemUseFirework {
			if len(tail) != 0 {
				return false
			}
			remaining := rt.consumeItemUseRow(character, rowIndex)
			result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family == itemUsePremiumTicket || family == itemUseSkillTimeTicket {
			return rt.usePremiumTicket(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, family == itemUseSkillTimeTicket, &result)
		}
		if family == itemUseExpScroll {
			return rt.useExpScroll(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseBerserkLook {
			return rt.useBerserkLook(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseExpansion {
			return rt.useExpansion(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result, &warehouseUse)
		}
		if family == itemUseNameChange {
			// The queue door takes the store's own lock, so it cannot
			// run inside this character door: admit here, queue and
			// spend after the door closes (finishNameChangeUse).
			queuedName = rt.admitNameChangeUse(divisionID, character, tail, nowMs, &result)
			queuedNowMs = nowMs
			return false
		}
		if family == itemUseCrestDelete {
			// The guild and union doors take their own locks, so they
			// cannot run inside this character door: admit here, clear
			// and spend after the door closes (finishCrestDeleteUse).
			crestDelete = rt.admitCrestDeleteUse(character, ref, tail, &result)
			return false
		}
		if family == itemUseSiegeManual {
			// The fortress authority and the guild store take their own
			// locks: admit here, judge and raise after the door closes.
			// A use without the client's {fortress, zone} tail is refused
			// here, like the other queued admissions refuse a bad tail:
			// an unanswered use would leave the client waiting on 0xB5BD.
			siegeManual = admitSiegeManualUse(tail, nowMs)
			if siegeManual == nil {
				result = itemUseFailure(wire.ErrCodeInvalidRequest)
			}
			return false
		}
		if family == itemUseSiegeTablet {
			// The same queued admission as a manual, with the client's
			// {fortress, region, x, y, z} tail.
			siegeTablet = admitSiegeTabletUse(tail, nowMs)
			if siegeTablet == nil {
				result = itemUseFailure(wire.ErrCodeInvalidRequest)
			}
			return false
		}
		if family == itemUseShockBomb {
			// The bomb's side test reads other characters and the
			// unions: admit here, judge, cast and spend after the door.
			shockBomb = admitShockBombUse(tail, nowMs)
			if shockBomb == nil {
				result = itemUseFailure(wire.ErrCodeInvalidRequest)
			}
			return false
		}
		if family == itemUseGuildRecall {
			// The recall's gates read the guild through its own store
			// and its fan-out pushes to other sessions: admit here,
			// judge, spend and ask after the door closes
			// (finishGuildRecallUse).
			recallUse = rt.admitGuildRecallUse(character, ref, tail, nowMs, &result)
			return false
		}
		if family == itemUseGenderTool {
			return rt.useGenderTool(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseSpiritExtension {
			return rt.useSpiritExtension(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseModelSwitcher {
			return rt.useModelSwitcher(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseEquipSwitch {
			return rt.useEquipSwitchScroll(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseSkinChange {
			return rt.useSkinChangeScroll(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result, &after)
		}
		if family == itemUseGlobalChat {
			return rt.useGlobalChatting(globalChatUse{division: divisionID, character: character, row: rowIndex,
				request: request, storage: globalChatStorage}, tail, &result, &after)
		}
		if family == itemUseWarehouseTicket {
			if len(tail) != 0 || rt.storageAuthority == nil {
				return false
			}
			remaining := rt.consumeItemUseRow(character, rowIndex)
			result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			after = func() { rt.openRemoteStorage(divisionID, character) }
			return true
		}
		if family == itemUseStatRecall {
			// The scroll is spent only when a point came back.
			if len(tail) != 0 || rt.RecallStatPoints == nil {
				return false
			}
			if rt.StatRecallWindows && !statRecallWindow(character, ref) {
				result = itemUseFailure(wire.ErrCodeItemUseLevelRequired)
				return false
			}
			recalled, ok := rt.RecallStatPoints(character)
			if !ok {
				result.DiagnosticRefusal = "item-use: no stat point to recall"
				return false
			}
			remaining := rt.consumeItemUseRow(character, rowIndex)
			result = OpResult{Frames: append([]wire.Frame{{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}, recalled...)}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family == itemUseSkillRecall {
			return rt.useSkillRecall(skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, character, tail, &result)
		}
		if family == itemUseResurrection {
			return rt.useResurrectionScroll(character, skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs,
			}, tail, &result, &after)
		}

		if family == itemUseSkill {
			if len(tail) != 0 {
				return false
			}
			return rt.useSkillItem(character, skillItemUse{
				division: divisionID, ref: ref, row: rowIndex, request: request, nowMs: nowMs, fortressRole: fortressRole,
			}, &result)
		}

		if family == itemUseMonsterCapsule {
			if len(tail) != 0 {
				return false
			}
			return rt.useMonsterCapsule(divisionID, character, ref, rowIndex, request, nowMs, fortressRole, &result)
		}

		if family == itemUsePetSkill {
			// The window is a pet skill's usage time, so it needs the pet it
			// applies to: "Can only be used on growth pets" (the item's
			// TT_DESC). A summoned growth pet lives on its summoner row, not
			// in ActiveCOS (the transport), so look among the companions.
			seconds := itemParam1Seconds(ref)
			if seconds <= 0 || nowMs > math.MaxInt64-seconds*1000 || rt.summonedAttackPet(character) == nil {
				return false
			}
			if !petSkillWindowHasCapacity(character, ref) {
				return false
			}
			remaining := rt.consumeItemUseRow(character, rowIndex)
			character.PetSkillWindows = upsertPetSkillWindow(
				character.PetSkillWindows, ref.RefObjID, ref.Codename, nowMs+seconds*1000)
			rt.petSkillWindows.track(divisionID, character.Name)
			result = OpResult{Frames: []wire.Frame{
				{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)},
				// A fresh use has its whole window left; client 6E6E00 seeds the
				// row's elapsed accumulator to limit minus this value.
				{Opcode: wire.OpCosStateRefresh, Payload: wire.EncodeCosSummonTimer3691(ref.RefObjID, uint32(seconds), 0)},
			}}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}

		if family == itemUsePetExtension {
			return rt.extendCompanionLease(companionLeaseUse{character: character, ref: ref, row: rowIndex, request: request, tail: tail, nowUnix: nowMs / 1000}, &result)
		}
		if family == itemUsePersistentSummoner {
			if len(tail) != 0 {
				return false
			}
			return rt.usePersistentSummoner(persistentSummonUse{division: divisionID, character: character, ref: ref, row: rowIndex, request: request, nowMs: nowMs}, &result)
		}
		if family == itemUseSummoner {
			if len(tail) != 0 {
				return false
			}
			live := rt.liveSpawn(simulation.WorldKey(divisionID, character.Name), character, rt.Now().UnixMilli())
			cosRef, refusal, admitted := rt.vehicleSummonAdmission(divisionID, character, ref, live, nowMs)
			if !admitted {
				if refusal != 0 {
					result = itemUseFailure(refusal)
				}
				return false
			}
			gid, gidOK := enterworld.CosObjectIDForCharacter(character)
			if !gidOK {
				return false
			}
			name := cosRef.Name
			if name == "" {
				name = cosRef.Codename
			}
			pet := &domain.CharacterCOS{
				NativeBodyStatus: domain.InitialCOSBodyStatus(character.NativeBodyStatus),
				GID:              gid,
				RefObjID:         cosRef.RefObjID,
				Codename:         cosRef.Codename,
				Name:             name,
				Level:            cosRef.Level,
				CurrentHP:        cosRef.MaxHP,
				CurrentMP:        cosRef.MaxMP,
				Summoned:         true,
				StateFlags:       3,
			}
			// Natively the summoned vehicle is bound ridden; the ride owner
			// sets it (cosmount.go).
			rideNewVehicle(pet)
			// The creation arm keeps a bag for everything but pets, sized
			// by the owner's level (#4490 U11-01), not the row's authored
			// size; a riding horse authors none. The pages deviation
			// raises the native size as before.
			if cosRef.InventoryCapacity > 0 {
				pet.Container = &domain.COSContainer{Capacity: rt.PetInventoryPages.TransportCapacity(rt.transportBagCapacity(character, cosRef))}
			}
			// Validate the complete private record before inventory debit. Native
			// summoning automatically binds both riding and transport vehicles.
			record, recordErr := enterworld.BuildCOSRecord(pet, cosRef, rt.deps.ItemReferences())
			if recordErr != nil {
				return false
			}
			// The admitted summon retires the transform before binding.
			rt.endTransform(divisionID, character, nowMs)
			character.ActiveCOS = pet
			remaining := rt.consumeItemUseRow(character, rowIndex)
			spawn := wire.EncodeCosSpawnBand2(wire.CosSpawnBand2{
				BodyStatus: character.ActiveCOS.NativeBodyStatus,
				Band:       uint8(cosRef.TidWord >> 11),
				RefObjID:   cosRef.RefObjID,
				Gid:        gid,
				Position: wire.Position{
					RegionID: live.RegionID,
					X:        float32(live.X),
					Y:        float32(live.Y),
					Z:        float32(live.Z),
					Heading:  live.Angle,
				},
				Walk:      cosRef.WalkSpeed,
				Run:       cosRef.RunSpeed,
				Scale:     cosRef.Scale,
				Name:      name,
				OwnerName: enterworld.PartyMemberName(character),
				OwnerGid:  enterworld.ObjectIDForCharacter(character),
			})
			rt.rememberTransportCOS(divisionID, character, live)
			// Only the owner hears the summon here. Viewers meet the vehicle
			// through the peer COS lane (runPeerCOSVisibility), which spawns
			// it, binds the ride and keeps its own record of what each viewer
			// holds; a second spawn from this door reached every viewer
			// twice, and the client drops the session on a duplicate gid.
			frames := []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}
			frames = append(frames, rt.cosContainerReferenceFrames(pet)...)
			result = OpResult{
				Frames: append(frames,
					wire.Frame{Opcode: wire.OpCosRecordCreate, Payload: record},
					wire.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: spawn},
					wire.Frame{Opcode: wire.OpCosRideState, Payload: wire.EncodeCosRideState(enterworld.ObjectIDForCharacter(character), true, gid)},
				),
			}
			result.Frames = append(result.Frames, rt.refreshCosAbnormalSpeed(rt.newCosAbnormalOwner(divisionID, character, nowMs))...)
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}

		if family == itemUseFellowEvolution {
			if !rt.FellowEvolution {
				return false
			}
			if !atStable {
				result = petTrainingReceipt("Select a stable keeper nearby to evolve a growth pet.")
				return false
			}
			return rt.applyFellowEvolution(character, ref, rowIndex, request, tail, &result)
		}
		if family == itemUsePetPotion || family == itemUsePetCure || family == itemUsePetRevive || family == itemUsePetFeed {
			visualGID = petItemVisualTarget(family, tail)
			return rt.applyCosItemUse(divisionID, character, ref, family, rowIndex, request, tail, nowMs, &result)
		}
		if len(tail) != 0 {
			return false
		}
		if family == itemUseCure {
			// TID3 2: the reuse lane 0x100 (universal pill) or 0x40 (other
			// cures) refuses with the reuse delay; the cure result is ignored,
			// the use always succeeds and the reuse lock holds the lane for 20.1 s
			// (pill) or 1.1 s.
			lane, lockMs := cureCooldown(ref.TypeIDs[3])
			if character.ItemCureCooldowns[lane] > nowMs {
				result = itemUseFailure(wire.ErrCodeItemReuseDelay)
				return false
			}
			owner := rt.newPlayerAbnormalOwner(divisionID, character, nowMs)
			var levels *[6]int32
			var pill *[3]int32
			limit := -1
			if ref.TypeIDs[3] == 1 {
				stored := [3]int32{int32(ref.CureMask), int32(ref.CureChance), int32(ref.CureGradeSub)}
				pill = &stored
				limit = 1
			} else {
				stored := [6]int32{}
				for i := range ref.CureLevels {
					stored[i] = int32(ref.CureLevels[i])
				}
				levels = &stored
			}
			random := &abnormalRandom{rt: rt, actor: criticalActor{division: divisionID, character: character.Name}}
			owner.changed = owner.block.Cure(owner, levels, nil, pill, limit, random.Rand)
			if random.err != nil {
				return false
			}
			owner.commit()
			character.ItemCureCooldowns[lane] = nowMs + lockMs
			remaining := rt.consumeItemUseRow(character, rowIndex)
			published := rt.playerAbnormalPublication(divisionID, character, owner)
			frames := []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)}}
			frames = append(frames, published.actor...)
			frames = append(frames, published.public...)
			result = OpResult{Frames: frames, Broadcast: published.public}
			result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
			return true
		}
		if family != itemUseRecovery {
			return false // A future enum arm must not fall through into recovery.
		}
		// The cooldown debit and recovery/consumption share this update door.
		// Refused requests neither extend a deadline nor emit success frames.
		// TID3 1: the lane check precedes the amount; the recovery amount
		// sizes the potion; both amounts <= 0 is error 2; otherwise the item
		// is consumed even into a full gauge (the recovery is clamped).
		tid4, _ := potionType(ref.TypeIDs)
		if character.ItemUseCooldowns[tid4-1] > nowMs {
			result = itemUseFailure(wire.ErrCodeItemReuseDelay)
			return false
		}
		stats, _, statsErr := rt.playerCombatStats(divisionID, character)
		if statsErr != nil {
			return false
		}
		maxHP, maxMP, currentHP, currentMP := keeperVitalsFrom(character, stats, nil)
		amount, validAmount := computePotionAmount(ref, stats.Level, stats.Strength, stats.Intellect, maxHP, maxMP)
		duration, validRecovery := recoveryCooldownDuration(character, amount.absolute)
		if !validAmount || !validRecovery || nowMs > math.MaxInt64-duration {
			return false
		}
		if amount.hp <= 0 && amount.mp <= 0 {
			result = itemUseFailure(wire.ErrCodeInvalidRequest)
			return false
		}
		nextHP, nextMP := currentHP, currentMP
		block := rt.playerAbnormal(divisionID, character.Name)
		zombie := block != nil && block.Mask&abnormal.Zombie.Bit() != 0
		credit := recovery.Amount{HP: amount.hp, MP: amount.mp}
		if !zombie {
			credit = rt.admitPotionRecovery(divisionID, character, recovery.Admission{
				Current: recovery.Amount{HP: currentHP, MP: currentMP},
				Maximum: recovery.Amount{HP: maxHP, MP: maxMP}, Credit: credit, Absolute: amount.absolute,
			}, nowMs)
		}
		if credit.HP > 0 {
			// Mask bit 0x20 deals the whole HP amount through vfunc +308 with
			// reason 0x20 instead of healing; MP still recovers. The reversed
			// damage never kills: HP stops at the native floor.
			if zombie {
				nextHP = max(currentHP-amount.hp, zombiePotionHPFloor)
			} else {
				// Natively potion steps go through the same recovery
				// reduction as skills. Panic applies after potion sizing.
				reduction, _ := stats.Param(combat.HPRecoveryReductionParameter)
				nextHP = combat.RecoverVital(currentHP, maxHP, credit.HP, reduction)
			}
		}
		if credit.MP > 0 {
			reduction, _ := stats.Param(combat.MPRecoveryReductionParameter)
			nextMP = combat.RecoverVital(currentMP, maxMP, credit.MP, reduction)
		}

		character.CurrentHP = &nextHP
		character.CurrentMP = &nextMP
		character.ItemUseCooldowns[tid4-1] = nowMs + duration
		remaining := rt.consumeItemUseRow(character, rowIndex)
		startItemReuse(character, ref, nowMs)

		frames := []wire.Frame{
			{
				Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(
					request.Slot,
					remaining,
					request.TypeWord,
				),
			},
			{
				Opcode: simulation.OpVitalsUpdate,
				Payload: simulation.VitalsRefreshPayload(
					enterworld.ObjectIDForCharacter(character),
					simulation.Vitals{
						CurrentHP: uint32(nextHP),
						CurrentMP: uint32(nextMP),
					},
				),
			},
		}
		// A changed HP is broadcast; MP rides the actor's vitals frame.
		var public []wire.Frame
		if nextHP != currentHP {
			public = append(public, wire.Frame{Opcode: simulation.OpVitalsUpdate,
				Payload: simulation.HPRefreshPayload(enterworld.ObjectIDForCharacter(character), 0, uint32(nextHP))})
		}
		frames = append(frames, rt.updateQuestInventory(character)...)
		result = OpResult{Frames: frames, Broadcast: public}
		return true
	}
	committed := false
	mercenaryRef := enterworld.ItemRef{TypeIDs: [4]int64{3, 3, 12, 1}}
	if request.TypeWord == mercenaryRef.TypeFlags() {
		if store, ok := rt.deps.GuildAuthority().(domain.MercenaryStore); ok {
			committed = store.UpdateMercenaryOwner(divisionID, character, func(context domain.MercenaryContext) bool {
				mercenaryContext = context
				return update()
			})
		}
	} else {
		committed = commit(character, "item-use", update)
	}
	rt.settleItemUseFinishes(divisionID, character, request, itemUseFinishes{
		committed:    committed,
		after:        after,
		used:         used,
		visualGID:    visualGID,
		queuedName:   queuedName,
		queuedNowMs:  queuedNowMs,
		crestDelete:  crestDelete,
		warehouseUse: warehouseUse,
		recallUse:    recallUse,
		reverseParty: reverseParty,
		siegeManual:  siegeManual,
		siegeTablet:  siegeTablet,
		shockBomb:    shockBomb,
	}, &result)
	return result
}
