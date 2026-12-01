/*
===========================================================================

gate_mover.go - who asks the event-zone doorway rule

The movement clip finds where a move crosses a gate's event cells
(event_zone_gate.go); it must not decide whether the gate lets it through,
because the answer is per world layer (a Forgotten World's tier layers
share geography but not their gates). Movement asks the action lane,
naming the mover with this value: a character (its admission lease
answers) or an AI planner's instance world.

===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/instance"

/*
================
GateMover

The mover a doorway crossing belongs to. Character is set for a player or
a COS move (the name its admission lease is keyed by); World is set for an
AI planner that knows only the population it plans in. A zero value names
nothing, and the rule answers for no world.
================
*/
type GateMover struct {
	Character string
	World     instance.ID
}

/*
================
GateRule

The doorway answer bound to one mover. Blocks is the action lane's rule
(it reads the gate's per-layer state); Mover names the walker. The zero
value has no rule and answers "no opinion", so the movement clip keeps its
ordinary wall rules.

The rule is a value, not a per-call closure: the clip runs on every finite
step and every monster plan, and constructing a closure there allocated on
the tick path.
================
*/
type GateRule struct {
	Blocks func(GateMover, string, bool) (bool, bool)
	// Knows answers the stateless half: is this zone one the rule decides
	// at all? The movement visit filter asks it before the mover is
	// confirmed to reach a surface, so it must not read game state. Nil
	// means "the rule may decide any zone it is asked about".
	Knows func(string) bool
	Mover GateMover
}

/*
================
GateRule.Enabled

Whether a rule is installed at all.
================
*/
func (r GateRule) Enabled() bool { return r.Blocks != nil }

/*
================
GateRule.CouldDecide

The stateless admission question the visit filter asks. It never calls
Blocks, so an unvisited placement does not disturb the rule's state.
================
*/
func (r GateRule) CouldDecide(zone string) bool {
	if r.Blocks == nil {
		return false
	}
	if r.Knows != nil {
		return r.Knows(zone)
	}
	return true
}

/*
================
GateRule.Answer

The rule's answer for the mover this value names: blocked, and whether the
rule knows the zone.
================
*/
func (r GateRule) Answer(zone string, entering bool) (bool, bool) {
	if r.Blocks == nil {
		return false, false
	}
	return r.Blocks(r.Mover, zone, entering)
}
