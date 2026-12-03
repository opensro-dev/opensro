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

INFERENCE: the native teleport lookup joins a field gate to its fortress through the
building's fortress codename, which the v1.150 teleportbuilding rows leave
empty for STORE_CH_FORT_GATE1..3; this server joins them through the
teleport link that leads from the gate into the fortress world. An
attacker's camp is the one its guild's camp manual raised
(siege_manual.go); a destroyed camp no longer counts, because the
reference server turns it back into the headquarters site with no owner
guild (siege_manual.go banner), so the attacker revives at a field gate.

===========================================================================
*/
package action

import (
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The TID4 of a 4/1/1 teleport building that the native lookup selects by.
	gateKindFortressGate uint8 = 1
	gateKindRevival      uint8 = 2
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
	definition, ok := instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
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
		return travelPoint{spawn: simulation.Spawn{RegionID: camp.Spawn.RegionID, X: camp.Spawn.X, Y: camp.Spawn.Y, Z: camp.Spawn.Z},
			world: instance.Pack(definition.ID, portalWorldLayer)}, true
	}
	point, ok := rt.randomGate(rt.fieldGates(definition.ID))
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
fieldGates

The fortress gates outside the world whose links lead into it.
================
*/
func (rt *Runtime) fieldGates(world instance.DefinitionID) []portalDestination {
	var out []portalDestination
	for key := range rt.portals.links {
		source, target := rt.portals.destinations[key[0]], rt.portals.destinations[key[1]]
		if source.gateKind == gateKindFortressGate && source.world != world && target.world == world {
			out = append(out, source)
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
point, as rebirth does. A resumed socket (already admitted) keeps its live
scene. The caller holds the division door.
================
*/
func (rt *Runtime) recoverSiegeWorldLogin(division string, c *enterworld.Character) {
	if c == nil || c.World == nil {
		return
	}
	if _, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, c.Name)); admitted {
		return
	}
	point, ok := rt.fortressRevival(division, c)
	if !ok {
		return
	}
	rt.deps.Update(c, "siege-world-login", func() bool {
		state := simulation.SeedWorldState(c)
		state.Spawn, state.SpawnSet, state.MoveSegment = point.spawn, true, nil
		writeBackWorld(c, state)
		setCharacterWorld(c, point.world)
		return true
	})
	rt.Worlds.Forget(simulation.WorldKey(division, c.Name))
}
