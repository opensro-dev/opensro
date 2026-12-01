/*
===========================================================================

gate_blocking.go - a shut gate stops the mover at its event-zone boundary

The movement clip reports each crossing of a gate's event cells
(world/movement/event_zone_gate.go) and asks this rule first. The native
answer is the v1.188 server's character event callback (traced in
../research/findings/event-zone-gate-blocking-v1188.md):

  - an event-zone object on the zone decides Forgotten World gates: its
    logical state 1 (the port's state word 0, closed) blocks both
    directions, any other state passes;
  - otherwise the zone's type (eventzonedata Param1) decides:
    type 3 (a fortress GATE) blocks ENTERING while no structure stands on
    the zone or its state word (the siege structure's state, the pulley's
    word) is 0; a non-zero word - opened or destroyed - passes, and
    leaving never blocks;
  - every other type returns 0 and passes.

Types 1 (guard towers) and 2 (built barricades) are the same callback's
other branches; they are not ported here, so a walk in their way keeps
today's behaviour.

The gate lives in one world layer: two tiers of a Forgotten World share
geography but not their gates, so the mover's population lease chooses
which structure answers.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// eventZoneKindGate is a fortress gate's type; eventZoneKindGodObject
	// the Forgotten World gate's (enterworld/fortress_structures.go reads
	// the same column).
	eventZoneKindGate      = "3"
	eventZoneKindGodObject = "4"
)

/*
================
GateRule

The movement-facing doorway rule for one shard. Wiring installs this one
value on the movement runtime and derives the monster planner's per-world
mover from it; the closure is built here once, not per step or per plan
(the tick budget measures that path).
================
*/
func (rt *Runtime) GateRule(division string) simulation.GateRule {
	return simulation.GateRule{
		Blocks: func(mover simulation.GateMover, zone string, entering bool) (bool, bool) {
			return rt.GateBlocks(division, mover, zone, entering)
		},
		Knows: rt.gateZoneDecided,
	}
}

/*
================
gateZoneDecided

The stateless half of the rule: whether the zone is one of the two types
this port decides (a fortress GATE or a Forgotten World OBJECT gate). The
movement visit filter asks it before a mover is confirmed on the surface,
so it reads only the loaded table.
================
*/
func (rt *Runtime) gateZoneDecided(zone string) bool {
	gate, ok := rt.gateZones[zone]
	return ok && (gate.kind == eventZoneKindGate || gate.kind == eventZoneKindGodObject)
}

/*
================
GateBlocks

Whether the mover may cross zone's doorway in this direction, and whether
the zone is this rule's at all. Unknown zones, the structure types this
port does not decide (1/2) and missing gate owners answer known=false, so
the movement clip leaves the edge to its ordinary wall rules. division is
the shard whose populations hold the gate.
================
*/
func (rt *Runtime) GateBlocks(division string, mover simulation.GateMover, zone string, entering bool) (blocked, known bool) {
	if rt.Monsters == nil {
		return false, false
	}
	gate, ok := rt.gateZones[zone]
	if !ok {
		return false, false
	}
	lease, ok := rt.gateMoverLease(division, mover)
	if !ok {
		return false, false
	}
	switch gate.kind {
	case eventZoneKindGodObject:
		// The Forgotten World gate: the event-zone object's logical state.
		// Closed (state word 0) blocks both ways; an open or destroyed gate
		// passes. A zone with no gate object falls through the native type
		// branches, where type 4 passes.
		object, standing := rt.Monsters.StructureByZone(division, lease, gate.id)
		if !standing {
			return false, true
		}
		return object.StructureState == 0, true
	case eventZoneKindGate:
		if !entering {
			return false, true
		}
		object, standing := rt.Monsters.StructureByZone(division, lease, gate.id)
		if !standing {
			return true, true
		}
		return object.StructureState == 0, true
	default:
		return false, false
	}
}

/*
================
gateMoverLease

The live population the mover walks in: a character's admission lease, or
the AI planner's instance world. False when either is gone.
================
*/
func (rt *Runtime) gateMoverLease(division string, mover simulation.GateMover) (instance.Lease, bool) {
	if mover.Character != "" {
		return rt.EntryPopulationLease(division, mover.Character)
	}
	if mover.World == 0 {
		return instance.Lease{}, false
	}
	return rt.Monsters.PopulationLease(division, mover.World)
}
