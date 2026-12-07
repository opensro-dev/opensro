/*
===========================================================================

fortress_dismantle.go - a fortress guild dismisses its summoned objects and
demolishes its structures

0x71E1 actions 0x16 and 0x17. The reference server's siege action skips
the NPC range check for both and hands the target object to its
summoned-object dismissal or its structure demolition; each reads the
fortress ID that follows. Success goes through the siege database queue and
answers from the siege database result: 0x16 with
{0x16, 1}, 0x17 with {0x17, 1, zone}.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// Low bytes of the 0x16 and 0x17 refusals.
	fortressErrNotSiegeObject   uint8 = 0x2a // 0x282A
	fortressErrNotStructure     uint8 = 0x2b // 0x282B
	fortressErrNotOwnGuild      uint8 = 0x2c // 0x282C
	fortressErrDismissRole      uint8 = 0x2e // 0x282E
	fortressErrDemolishRole     uint8 = 0x2f // 0x282F
	fortressRoleCommander       uint8 = 1    // fortress role 1
	fortressRoleSubCommander    uint8 = 2    // fortress role 2
	fortressRoleBattleCommander uint8 = 4    // fortress role 4
)

/*
================
guildFortressRole

The character's fortress role byte from its guild member record (the
native member record the role predicates read); 0 without one. Each
predicate compares the byte for equality, not as a mask.
================
*/
func (rt *Runtime) guildFortressRole(division string, c *enterworld.Character) uint8 {
	if rt.Guilds == nil || c.GuildID == nil {
		return 0
	}
	_, members, found := rt.Guilds.Guild(division, *c.GuildID)
	if !found {
		return 0
	}
	for _, member := range members {
		if member.CharID == c.ID {
			return member.FortressRole
		}
	}
	return 0
}

/*
================
siegeObject

A fortress-summoned object (vfunc +0x3C4) and the guild it belongs to
(vfunc +0x648).
================
*/
type siegeObject struct {
	guildID int64
}

/*
================
fortressSiegeObject

The summoned siege object the gid names: a living monster standing
for a guild (the tablet monsters today, the guards once their scrolls
summon them). A structure, an ordinary monster and a corpse each
answer false, and 0x16 refuses 0x282A for them.
================
*/
func (rt *Runtime) fortressSiegeObject(division string, gid uint32) (siegeObject, bool) {
	if rt.Monsters == nil {
		return siegeObject{}, false
	}
	object, stands := rt.Monsters.Get(division, gid)
	if !stands || object.SiegeGuildID == 0 || object.CurrentHP == 0 {
		return siegeObject{}, false
	}
	return siegeObject{guildID: int64(object.SiegeGuildID)}, true
}

/*
================
releaseSiegeObject

Natively the object leaves its fortress and the world, and its stored
row goes with it (the siege release query). The removal is the same
Defeat a death takes; the row is released beside it
(fortress_siege_objects.go), so the tick's exit drain finds nothing
left to release.
================
*/
func (rt *Runtime) releaseSiegeObject(division string, gid uint32) bool {
	if rt.Monsters == nil {
		return false
	}
	if !rt.Monsters.Defeat(division, gid, rt.Now()) {
		return false
	}
	rt.deleteSiegeObjectRow(division, gid)
	return true
}

/*
================
fortressDismissObject

The native dismissal in its refusal order: not a summoned siege object (0x282A), another
guild's (0x282C), a member that is neither commander nor battle commander
(0x282E), an unknown fortress (3). Success releases the object and
its stored row (fortress_siege_objects.go) and answers {0x16, 1}.
================
*/
func (rt *Runtime) fortressDismissObject(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	object, ok := rt.fortressSiegeObject(division, request.Target)
	if !ok {
		return fortressRefusal(request.Action, fortressErrNotSiegeObject)
	}
	if c.GuildID == nil || *c.GuildID != object.guildID {
		return fortressRefusal(request.Action, fortressErrNotOwnGuild)
	}
	role := rt.guildFortressRole(division, c)
	if role != fortressRoleCommander && role != fortressRoleBattleCommander {
		return fortressRefusal(request.Action, fortressErrDismissRole)
	}
	if rt.Fortresses == nil {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	if _, exists := rt.Fortresses.Get(division, request.Fortress); !exists {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	if !rt.releaseSiegeObject(division, request.Target) {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: []byte{request.Action, 1}}}}
}

/*
================
fortressStructureOwner

The fortress whose world holds structure gid, with that world, the
structure and its own guild (vfunc +0x644: the owner stored with the
structure, the guild that built it). Only a barricade's builder is
kept (fortressBarricades); every other structure answers 0, as only a
barricade passes the demolition's kind test.
================
*/
func (rt *Runtime) fortressStructureOwner(division string, gid uint32) (uint32, instance.ID, monster.Instance, int64, bool) {
	for fortressID, world := range rt.fortressWorlds() {
		for _, row := range rt.Monsters.WorldStructures(division, world) {
			if row.Gid != gid {
				continue
			}
			owner := rt.fortressBarricades.owner(fortressCampKey{division, fortressID, row.Nest.EventStructID})
			return fortressID, world, row, owner, true
		}
	}
	return 0, 0, monster.Instance{}, 0, false
}

/*
================
fortressDemolishStructure

The native demolition in its refusal order: not a barricade (0x282B: the
siege structure's kind test, vfunc +0x3F8, is the TypeID4 6 barricade test,
so the heart, gates, towers and camps all refuse), another guild's than
the one that built it (0x282C), a member that is none of commander, sub-commander and
battle commander (0x282F), then an unknown fortress or a structure whose
state is already 1 (3). Success empties the zone (the structure leaves the
fortress and the world, database result case 0x15), stores the vacancy and answers
{0x17, 1, zone}.
================
*/
func (rt *Runtime) fortressDemolishStructure(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if rt.Fortresses == nil || rt.Monsters == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	fortressID, world, row, owner, ok := rt.fortressStructureOwner(division, request.Target)
	if !ok || row.Ref.TypeID4 != structureKindBarricade {
		return fortressRefusal(request.Action, fortressErrNotStructure)
	}
	if c.GuildID == nil || owner == 0 || *c.GuildID != owner {
		return fortressRefusal(request.Action, fortressErrNotOwnGuild)
	}
	role := rt.guildFortressRole(division, c)
	if role != fortressRoleCommander && role != fortressRoleSubCommander && role != fortressRoleBattleCommander {
		return fortressRefusal(request.Action, fortressErrDemolishRole)
	}
	// The native structure lookup finds the structure in
	// the requested fortress; vfunc +0x654 is its state.
	if _, exists := rt.Fortresses.Get(division, request.Fortress); !exists || request.Fortress != fortressID ||
		row.StructureState == structureDestroyedMask {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	zone := row.Nest.EventStructID
	if !rt.Monsters.SetStructureOccupant(division, world, zone, 0, rt.Now().UnixMilli()) {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	rt.fortressBarricades.drop(fortressCampKey{division, fortressID, zone})
	record, _ := rt.Fortresses.Get(division, fortressID)
	rt.storeStructureRow(division, domain.FortressStructureRecord{FortressID: fortressID, EventStructID: zone, OwnerGuildID: record.Holder()})
	rt.pushStructureRoster(division, fortressID, world)
	reply := wire.NewWriter(6).U8(request.Action).U8(1).U32(zone)
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: reply.Payload()}}}
}

/*
================
storeStructureRow

Writes a zone's occupant row at once (QUERY_SIEGE_STRUCT_REMOVE and _ADD):
RefObjID 0 for a vacated zone, the new structure for a built one. The
periodic save walks standing structures only and rewrites a row only when
it moved, so the row is remembered as saved.
================
*/
func (rt *Runtime) storeStructureRow(division string, record domain.FortressStructureRecord) {
	if rt.FortressStore == nil {
		return
	}
	fortressID, zone := record.FortressID, record.EventStructID
	rt.fortressPersistMu.Lock()
	defer rt.fortressPersistMu.Unlock()
	if rt.FortressStore.SaveFortressStructure(division, record, true) != nil {
		return
	}
	if rt.fortressPersist.saved == nil {
		rt.fortressPersist.saved = map[savedStructureKey]domain.FortressStructureRecord{}
	}
	rt.fortressPersist.saved[savedStructureKey{division, fortressID, zone}] = record
}
