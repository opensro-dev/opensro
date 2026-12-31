/*
===========================================================================

party_pickup.go - native shared-loot recipient selection and private receipts

The party owns its rotation. Action resolves eligibility against detached
live poses, then commits the grant through the chosen character authority.

===========================================================================
*/
package action

import (
	"math"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

const sharedLootRange = 1000
const sharedLootOption uint8 = 2
const (
	questNonItemMask  uint16 = 2
	questClassMask    uint16 = 0x1c
	questClass        uint16 = 0xc
	questCategoryMask uint16 = 0x60
	questCategory     uint16 = 0x60
	questGroupMask    uint16 = 0x780
	questItemBand     uint16 = 0x480
)
const questAlchemyPrefix = "ITEM_QNO_RM_ARCHEMY"

/*
================
isPersonalQuestPickupItem

The native quest item test (TypeID1=3, TypeID2=3, TypeID3=9)
without the ITEM_QNO_RM_ARCHEMY prefix.
================
*/
func isPersonalQuestPickupItem(item grounditem.Item) bool {
	return isQuestItemTypeID(item.TypeFlags, item.RefObjID) && !strings.HasPrefix(item.Codename, questAlchemyPrefix)
}

/*
================
isQuestItemTypeID

The quest-item test on the TypeID bits alone (TypeID1=3, TypeID2=3,
TypeID3=9), with no codename exemption. The manual bag-to-COS transfer
judges the item's class only; the pickup policy's alchemy exemption
above stays its own and is not borrowed here.

Port-only (SRO_ATTACK_PET_EXPANSION): the attack-pet gear rows are plain
carry items cloned from a 3/3/9 ETC row (portItemRows.mjs), so they wear
the quest class without being quest items. They are left out by their
reserved reference range (wire.IsPetGearRef); counted as quest items, a
pick pet handed every collar, harness and charm to its owner's bag and
the bag-to-pet drag refused them (bug report BR-261215-2339-1870).
================
*/
func isQuestItemTypeID(flags uint16, refObjID uint32) bool {
	if wire.IsPetGearRef(refObjID) {
		return false
	}
	return flags&questNonItemMask == 0 && flags&questClassMask == questClass && flags&questCategoryMask == questCategory && flags&questGroupMask == questItemBand
}

/*
================
partyShareRoster

The share lanes' slice of the reward roster: the picker and its party
members, resolved with the roster's own eligibility (deletion and
presence over the division list, read inside the same read door), but
without materializing every other character in the division four
times per pickup (#2030). Only actors are built; the participant
list stays empty and no settlement ever receives this roster.
================
*/
func (rt *Runtime) partyShareRoster(division string, self *enterworld.Character) rewardRoster {
	r := rewardRoster{division: division, actors: map[uint32]rewardActor{}}
	if self == nil {
		return r
	}
	selfGID := enterworld.ObjectIDForCharacter(self)
	var party *RewardParty
	if rt.RewardParties != nil {
		parties := rt.RewardParties(division)
		// The last listing wins, as the full roster's member map has it.
		for i := range parties {
			if slices.Contains(parties[i].Members, selfGID) {
				party = &parties[i]
			}
		}
	}
	wanted := map[uint32]bool{selfGID: true}
	if party != nil {
		for _, gid := range party.Members {
			wanted[gid] = true
		}
	}
	return rt.shareRosterOf(division, wanted, party)
}

/*
================
shareRosterOf

The share lanes' actors for the wanted gids, each carrying party. Shared
by the party lanes and the reserved ones (enraged_reservation.go).
================
*/
func (rt *Runtime) shareRosterOf(division string, wanted map[uint32]bool, party *RewardParty) rewardRoster {
	r := rewardRoster{division: division, actors: map[uint32]rewardActor{}}
	// The division list is taken before the read door, exactly as the
	// full roster takes it: the store read lock must not nest.
	characters := rt.presentCandidates(division)
	rt.deps.Read(division, func() {
		for _, c := range characters {
			if c == nil || c.DeletePending {
				continue
			}
			gid := enterworld.ObjectIDForCharacter(c)
			if !wanted[gid] {
				continue
			}
			if rt.RewardActorPresent != nil && !rt.RewardActorPresent(division, c.Name) {
				continue
			}
			r.actors[gid] = rewardActor{world: domain.CharacterWorldInstance(c), character: c, party: party}
		}
	})
	return r
}

/*
================
partyPickupRecipient

The reference server: item-share bit, rotating member alive (life byte 1),
same packed world, 3D distance <= 1000; fallback is the picker. Quest items stay personal,
except the native alchemy prefix.
================
*/
func (rt *Runtime) partyPickupRecipient(division string, picker *enterworld.Character, item grounditem.Item, nowMs int64) *enterworld.Character {
	// Port-only, custom (Treasure Rush): an exclusive reservation is the
	// owner's own, so the rotation never hands it to another member.
	if isPersonalQuestPickupItem(item) || item.OwnerExclusive {
		return picker
	}
	// Port-only, custom (the Enraged ranked rewards): a rank's drop
	// rotates over its beneficiaries, not the live party.
	if item.Reserved != nil {
		return rt.reservedPickupRecipient(division, picker, item.Reserved, nowMs)
	}
	if rt.NextPartyLootMember == nil {
		return picker
	}
	roster := rt.partyShareRoster(division, picker)
	origin, found := roster.actors[enterworld.ObjectIDForCharacter(picker)]
	if !found || origin.party == nil || origin.party.Options&sharedLootOption == 0 {
		return picker
	}
	originPose := rt.rewardActorPose(division, origin, nowMs)
	from := monster.Pose{RegionID: originPose.RegionID, X: originPose.X, Y: originPose.Y, Z: originPose.Z}
	for range origin.party.Members {
		gid := rt.NextPartyLootMember(division, picker.Name)
		candidate, found := roster.actors[gid]
		if !found || candidate.party == nil || candidate.party.Order != origin.party.Order || candidate.world != origin.world ||
			!enterworld.CharacterAlive(candidate.character) {
			continue
		}
		candidatePose := rt.rewardActorPose(division, candidate, nowMs)
		to := monster.Pose{RegionID: candidatePose.RegionID, X: candidatePose.X, Y: candidatePose.Y, Z: candidatePose.Z}
		x, y, z := monster.NativeActorRelative(from, to)
		squared := float32(float64(x)*float64(x) + float64(y)*float64(y) + float64(z)*float64(z))
		if math.Sqrt(float64(squared)) <= sharedLootRange {
			return candidate.character
		}
	}
	return picker
}

/*
================
goldShare
================
*/
type goldShare struct {
	character *enterworld.Character
	amount    uint32
}

/*
================
partyGoldShares

The reference server's picked-up gold credit and party gold split: with
the item-share option set, the heap the rotation handed to recipient is split
among the recipient and every party member, in party-list order, who is
online, in the recipient's world and within 1000 of the recipient
(3D, float32 sum of squares, <= 1000.0). Life is
not checked. share = amount / n and the recipient also takes amount % n;
when share is 0 the recipient takes the whole heap. Returns nil when no
split applies (no party, option clear).
================
*/
func (rt *Runtime) partyGoldShares(division string, recipient *enterworld.Character, amount uint32, nowMs int64) []goldShare {
	roster := rt.partyShareRoster(division, recipient)
	self := enterworld.ObjectIDForCharacter(recipient)
	origin, found := roster.actors[self]
	if !found || origin.party == nil || origin.party.Options&sharedLootOption == 0 {
		return nil
	}
	originPose := rt.rewardActorPose(division, origin, nowMs)
	from := monster.Pose{RegionID: originPose.RegionID, X: originPose.X, Y: originPose.Y, Z: originPose.Z}
	var eligible []*enterworld.Character
	for _, gid := range origin.party.Members {
		member, ok := roster.actors[gid]
		if !ok || member.character == nil {
			continue
		}
		if gid != self {
			memberPose := rt.rewardActorPose(division, member, nowMs)
			to := monster.Pose{RegionID: memberPose.RegionID, X: memberPose.X, Y: memberPose.Y, Z: memberPose.Z}
			if member.world != origin.world || !withinGoldShareRange(from, to) {
				continue
			}
		}
		eligible = append(eligible, member.character)
	}
	return splitGold(recipient, amount, eligible)
}

/*
================
splitGold

The native even split: share = amount / n, the recipient also takes
amount % n; when share is 0 (or nobody is eligible) the recipient takes
the whole heap.
================
*/
func splitGold(recipient *enterworld.Character, amount uint32, eligible []*enterworld.Character) []goldShare {
	n := uint32(len(eligible))
	if n == 0 {
		return []goldShare{{recipient, amount}}
	}
	share, remainder := amount/n, amount%n
	if share == 0 {
		return []goldShare{{recipient, amount}}
	}
	out := make([]goldShare, 0, n)
	for _, c := range eligible {
		credit := share
		if c == recipient {
			credit += remainder
		}
		out = append(out, goldShare{c, credit})
	}
	return out
}

/*
================
withinGoldShareRange

The native share range test: the squared distance is stored as
float32 before the square root, and an unordered result is refused.
================
*/
func withinGoldShareRange(from, to monster.Pose) bool {
	x, y, z := monster.NativeActorRelative(from, to)
	squared := float32(float64(x)*float64(x) + float64(y)*float64(y) + float64(z)*float64(z))
	return math.Sqrt(float64(squared)) <= sharedLootRange
}

/*
================
inSharedLootParty

Whether c is in a live party whose item-share option bit (0x02) is set.
================
*/
func (rt *Runtime) inSharedLootParty(division string, c *enterworld.Character) bool {
	roster := rt.partyShareRoster(division, c)
	origin, found := roster.actors[enterworld.ObjectIDForCharacter(c)]
	return found && origin.party != nil && origin.party.Options&sharedLootOption != 0
}

/*
================
isPickupFault

Whether an uncommitted pickup result failed with the given category-1 error byte.
================
*/
func isPickupFault(result OpResult, code uint8) bool {
	if len(result.Broadcast) != 0 {
		return false
	}
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpItemMoveResponse && len(frame.Payload) == 2 &&
			frame.Payload[0] == 2 && frame.Payload[1] == code {
			return true
		}
	}
	return false
}

/*
================
routeSharedPickup

Movement/action completion belongs to the picker; inventory, currency and
quest receipts belong to the awarded member. Public scoop/despawn is shared.
When a player pickup's rotated recipient has a full bag, the native ground pickup
sends 0x1807 (ErrCodeStorageFull) to the recipient and
returns 0x18DA (ErrCodePartyInventoryFull) to the picker.

The awarded member may never have seen the drop, so its receipts lead with
the item's reference rows (#1612): the browser has no item table, and a
grant naming an unknown reference ends its session. Port-only; the native
client reads its own table.
================
*/
func (rt *Runtime) routeSharedPickup(result OpResult, g pickupGrant) OpResult {
	picker, recipient, playerPickup := g.picker, g.recipient, g.actor == nil
	if picker == recipient {
		return result
	}
	if len(result.Broadcast) == 0 {
		if playerPickup && isPickupFault(result, wire.ErrCodeStorageFull) {
			refused := pickupRefusal(wire.ErrCodePartyInventoryFull)
			refused.Recipients = append(result.Recipients, RecipientFrames{
				CharacterID: recipient.ID,
				Frames:      []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: wire.EncodeItemMoveError(wire.ErrCodeStorageFull)}},
			})
			return refused
		}
		return result
	}
	var local, private []wire.Frame
	for _, frame := range result.Frames {
		switch frame.Opcode {
		case wire.OpActionState, wire.OpPickupAnim, wire.OpObjectDespawn:
			local = append(local, frame)
		default:
			private = append(private, frame)
		}
	}
	result.Frames = local
	if len(private) > 0 {
		private = append(rt.groundReferences([]grounditem.Item{g.item}), private...)
		result.Recipients = append(result.Recipients, RecipientFrames{CharacterID: recipient.ID, Frames: private})
	}
	return result
}

/*
================
partyLootNotice

The reference server's party loot notice: after a granted pickup in a party
whose item-share option is set, every member learns what the recipient got.
Gold never announces: the native ground pickup keeps the object's
is-gold slot (vtable +0x7C) and skips the call when it
is set.
================
*/
func (rt *Runtime) partyLootNotice(division string, picker, recipient *enterworld.Character, item grounditem.Item) []RecipientFrames {
	if item.IsGold() {
		return nil
	}
	roster := rt.partyShareRoster(division, picker)
	origin, found := roster.actors[enterworld.ObjectIDForCharacter(picker)]
	if !found || origin.party == nil || origin.party.Options&sharedLootOption == 0 {
		return nil
	}
	amount := uint32(max(item.StackCount, 1))
	// A member that never saw the drop has no reference for it; the native
	// client reads its own item table, so send the reference first.
	frames := append(rt.groundReferences([]grounditem.Item{item}), wire.Frame{
		Opcode:  wire.OpPartyLootNotice,
		Payload: wire.EncodePartyLootNotice(enterworld.ObjectIDForCharacter(recipient), item.RefObjID, item.TypeFlags, amount),
	})
	var out []RecipientFrames
	for _, gid := range origin.party.Members {
		member, ok := roster.actors[gid]
		if !ok || member.character == nil {
			continue
		}
		out = append(out, RecipientFrames{CharacterID: member.character.ID, Frames: frames})
	}
	return out
}
