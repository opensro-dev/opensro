/*
===========================================================================

fortress_revival.go - where a PC revives inside a fortress during its war

The native town-recall position asks the PC's world while a
fortress war runs and the world is a siege world (slot 31,
the native siege test). The native siege revival position
(siege vtable +0x90) then answers by the PC's side:

  - no guild: one of the fortress's gates in the field
  - the holder's guild: a revival gate of the fortress world (TID4 2)
  - an ally of the holder: a fortress gate inside the world (TID4 1)
  - an attacker: its guild's camp (the native attacker stone
    position, a headquarters it placed), else a field gate

Each kind picks one matching teleport at random (rand() % count).

A field gate joins its fortress through the building's fortress codename,
teleportbuilding column 56 counted from 0 (STORE_CH_FORT_GATE1..3 name
FORTRESS_JANGAN there; the town gate's column 55 is its tax fortress, not
this). An attacker revives at a random angle on a ring of 250 units (25 m)
around its guild's camp: the native attacker stone position takes
rand() / 32767 * 2pi and adds 250 cos to x and 250 sin to z.

An attacker's camp is the one its guild's camp manual raised
(siege_manual.go); a destroyed camp no longer counts, because the
reference server turns it back into the headquarters site with no owner
guild (siege_manual.go banner), so the attacker revives at a field gate.

===========================================================================
*/
package action

import (
	"math"
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The TID4 of a 4/1/1 teleport building that the native lookup selects by.
	gateKindFortressGate uint8 = 1
	gateKindRevival      uint8 = 2

	// campRevivalRadius is the native attacker stone position's ring around
	// the camp, in world units (250, 25 m).
	campRevivalRadius = 250.0
	// campRevivalRollRange is the rand() range the angle divides by (32767).
	campRevivalRollRange = 32767.0
)

/*
================
fortressRevival

The native siege revival answer for c, or false when c revives at its appointed town.
================
*/
func (rt *Runtime) fortressRevival(division string, c *enterworld.Character) (travelPoint, bool) {
	if rt.Fortresses == nil || rt.portals == nil || !rt.Fortresses.WarActive(division) {
		return travelPoint{}, false
	}
	definition, ok := enterworld.WorldDefinition(c)
	if !ok || !definition.Siege() {
		return travelPoint{}, false
	}
	fortressID, ok := rt.Fortresses.ForWorld(definition)
	if !ok {
		return travelPoint{}, false
	}
	record, _ := rt.Fortresses.Get(division, fortressID)
	var guildID int64
	if c.GuildID != nil {
		guildID = *c.GuildID
	}
	kind := uint8(0)
	switch {
	case guildID != 0 && guildID == record.Holder():
		kind = gateKindRevival
	case rt.alliedWithFortress(division, record, guildID):
		kind = gateKindFortressGate
	}
	if kind != 0 {
		if point, ok := rt.randomGate(rt.worldGates(definition.ID, kind)); ok {
			return point, true
		}
	} else if camp, ok := rt.guildCamp(division, fortressID, guildID); ok {
		spawn, ok := rt.campRevivalSpawn(simulation.Spawn{RegionID: camp.Spawn.RegionID, X: camp.Spawn.X, Y: camp.Spawn.Y, Z: camp.Spawn.Z})
		if ok {
			return travelPoint{spawn: spawn, world: instance.Pack(definition.ID, portalWorldLayer)}, true
		}
	}
	point, ok := rt.randomGate(rt.fieldGates(record.CodeName))
	return point, ok
}

/*
================
worldGates

The teleports of one world whose building is a 4/1/1 gate of kind.
================
*/
func (rt *Runtime) worldGates(world instance.DefinitionID, kind uint8) []portalDestination {
	var out []portalDestination
	for _, d := range rt.portals.destinations {
		if d.world == world && d.gateKind == kind {
			out = append(out, d)
		}
	}
	return out
}

/*
================
campRevivalSpawn

The native attacker revival point: the camp's position moved 250 units at
the angle rand() / 32767 * 2pi, x by the cosine and z by the sine, folded
into the region it lands in. False when the roll fails.
================
*/
func (rt *Runtime) campRevivalSpawn(camp simulation.Spawn) (simulation.Spawn, bool) {
	roll := rt.RevivalRoll
	if roll == nil {
		roll = combat.SecureRoll32767
	}
	value, err := roll()
	if err != nil {
		return simulation.Spawn{}, false
	}
	// The native stores the angle as a float before cos and sin.
	angle := float64(float32(float64(value) / campRevivalRollRange * 2 * math.Pi))
	spawn := simulation.Spawn{RegionID: camp.RegionID, X: camp.X + campRevivalRadius*math.Cos(angle), Y: camp.Y,
		Z: camp.Z + campRevivalRadius*math.Sin(angle)}
	return simulation.NormalizeSpawnFrame(spawn), true
}

/*
================
fieldGates

The field (world 1) fortress gates whose building names fortress in
teleportbuilding column 56.
================
*/
func (rt *Runtime) fieldGates(fortress string) []portalDestination {
	var out []portalDestination
	for _, d := range rt.portals.destinations {
		if d.gateKind == gateKindFortressGate && d.world == ordinaryWorldID && d.siegeFortress == fortress {
			out = append(out, d)
		}
	}
	return out
}

/*
================
randomGate

The native rand() % count over the gates, in teleport order.
================
*/
func (rt *Runtime) randomGate(gates []portalDestination) (travelPoint, bool) {
	if len(gates) == 0 {
		return travelPoint{}, false
	}
	sort.Slice(gates, func(i, j int) bool { return gates[i].id < gates[j].id })
	unique := gates[:1]
	for _, gate := range gates[1:] {
		if gate.id != unique[len(unique)-1].id {
			unique = append(unique, gate)
		}
	}
	roll := rt.RevivalRoll
	if roll == nil {
		roll = combat.SecureRoll32767
	}
	value, err := roll()
	if err != nil {
		return travelPoint{}, false
	}
	gate := unique[int(value)%len(unique)]
	return travelPoint{spawn: gate.spawn, world: portalWorld(gate)}, true
}

/*
================
recoverSiegeWorldLogin

A lobby login whose saved world is a siege world while its fortress war
runs: the native enter-game step tests the saved world for a siege world
and the war for running, then places the PC at the town-recall position,
which in a siege world during the war is this file's revival answer by
side (holder, ally, attacker, anyone else). The saved position adopts the
point, as rebirth does. Natively every lobby login enters the PC its lobby
entry built, never a live one, so a new session that replaces a character
still admitted under an older session is placed too and its live actor
moves with it (siegeLoginMoveLive). The same session (a socket resume or a
re-entry) keeps its live scene. The caller holds the division door.
================
*/
func (rt *Runtime) recoverSiegeWorldLogin(division string, c *enterworld.Character, session uint64) {
	if c == nil || c.World == nil {
		return
	}
	owner, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, c.Name))
	if admitted && owner.(populationAdmission).session == session {
		return
	}
	point, ok := rt.fortressRevival(division, c)
	if !ok {
		point, ok = rt.recoverFieldWarp(c)
	}
	if !ok {
		return
	}
	if admitted {
		rt.siegeLoginMoveLive(division, c, point)
		return
	}
	rt.deps.Update(c, "siege-world-login", func() bool {
		state := simulation.SeedWorldState(c)
		state.Spawn, state.SpawnSet, state.MoveSegment = point.spawn, true, nil
		writeBackWorld(c, state)
		rt.setCombatPetWorld(c, point.world)
		return true
	})
	rt.Worlds.Forget(simulation.WorldKey(division, c.Name))
}

/*
================
siegeLoginMoveLive

Moves a still-admitted actor and its world membership to point for the
login that replaces its session. The new session's bootstrap enters it
there, so unlike a relocation no re-entry goes to the character; its peers
see the correction a relocation sends. A refused membership move leaves
everything where it stood.
================
*/
func (rt *Runtime) siegeLoginMoveLive(division string, c *enterworld.Character, point travelPoint) {
	key := simulation.WorldKey(division, c.Name)
	from := instance.ID(domain.CharacterWorldInstance(c))
	var previousCombatPets []combatPetModeVitals
	var previous simulation.WorldState
	if !rt.deps.Update(c, "siege-world-login", func() bool {
		state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			previous = *w
			w.Spawn, w.SpawnSet, w.MoveSegment = point.spawn, true, nil
		})
		writeBackWorld(c, state)
		previousCombatPets = rt.setCombatPetWorld(c, point.world)
		return true
	}) {
		return
	}
	if _, moved := rt.moveWorldMembership(division, c, from, point.world); !moved {
		rt.deps.Update(c, "siege-world-login-rollback", func() bool {
			rt.Worlds.Update(key, func() simulation.WorldState { return previous }, func(w *simulation.WorldState) { *w = previous })
			writeBackWorld(c, previous)
			setCharacterWorld(c, from)
			restoreCombatPetModeVitals(previousCombatPets)
			return true
		})
		return
	}
	if rt.PushDivisionPeerFrames != nil {
		spawn := point.spawn
		rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{{Opcode: wire.OpObjectSourceCorrection, Payload: wire.ObjectSourceCorrection{Gid: enterworld.ObjectIDForCharacter(c),
			Position: wire.Position{RegionID: spawn.RegionID, X: float32(spawn.X), Y: float32(spawn.Y), Z: float32(spawn.Z), Heading: spawn.Angle}}.Encode()}})
	}
}
