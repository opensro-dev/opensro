/*
===========================================================================

temple_trigger.go - the simulation's part of the Forgotten World triggers

The trigger definitions and the action lane's per-layer state live in
world/temple and action/temple_trigger.go. This file exposes the three
population operations those lanes need: activate a dormant nest, ask the
population's one entropy owner for a trigger draw, and find a gate standing
on an event zone. Values: forgotten-world-triggers-v1188.md claims 2-5.

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
TempleTriggers

The staged trigger data, nil with SRO_FORGOTTEN_WORLD_ENTRY off.
================
*/
func (s *MonsterState) TempleTriggers() *temple.Definitions {
	return s.template.TempleTriggers
}

/*
================
templeDormantNest

Claim 2: a kind-1 temple nest starts empty until a trigger activates it.
The boot-time loaded trigger data is the switch: nil is the native state,
so the hot nest path costs one pointer test.
================
*/
func (s *MonsterState) templeDormantNest(nest monster.NestRow) bool {
	return s.template.TempleTriggers != nil && nest.SpawnType == 1 && temple.IsWorldCode(nest.WorldCode)
}

/*
================
ActivateNest

Enables one dormant nest in a layer (claim 4). The nest then hatches on its
own timer; the action itself never spawns. Reports false when the layer is
gone or the staged population has no nest with that id.
================
*/
func (s *MonsterState) ActivateNest(division string, lease instance.Lease, nestID uint32) bool {
	if nestID == 0 {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(division, lease)
	if state == nil {
		return false
	}
	index, found := -1, false
	for candidate, nest := range s.template.Nests {
		if nest.NestID != nestID {
			continue
		}
		// A nest outside the layer's own world never materializes here;
		// activating it would enable another world's timer by accident.
		definition, ok := instance.Lookup(lease.ID.Definition())
		if !ok || nest.WorldCode != definition.CodeName {
			return false
		}
		index, found = candidate, true
		break
	}
	if !found {
		return false
	}
	if state.nests[index] == nil {
		s.materializeNest(state, index, s.nowMillis())
	}
	nest := state.nests[index]
	if nest == nil {
		return false
	}
	nest.enabled = true
	return true
}

/*
================
TriggerChanceMillionths

The action's one chance roll, from the population's entropy owner. Native
draws two 15-bit rand() words into one 30-bit value, takes it modulo one
million and adds one, so the roll is 1..1,000,000; the action fires when
its stored chance is at least the roll. A zero chance therefore never
fires and a full 1,000,000 always does
(trigger-load-monster-v1188.md).
================
*/
func (s *MonsterState) TriggerChanceMillionths(chance uint32) bool {
	s.mu.Lock()
	hit := s.triggerChanceMillionthsLocked(chance)
	s.mu.Unlock()
	return hit
}

/*
================
triggerChanceMillionthsLocked

The roll itself. The caller holds s.mu: the pillar's kill hook already
holds it around its eligibility lookups and asks for the roll before
releasing (trigger-load-monster-v1188.md).
================
*/
func (s *MonsterState) triggerChanceMillionthsLocked(chance uint32) bool {
	roll := ((s.randomWord()<<15)|s.randomWord())%temple.ChanceSpanMillionths + 1
	return chance >= roll
}

/*
================
TriggerPick

One draw in [0, size) from the population's entropy owner, for a RANDOM
target.
================
*/
func (s *MonsterState) TriggerPick(size int) int {
	if size <= 1 {
		return 0
	}
	s.mu.Lock()
	pick := int(s.random() * float64(size))
	s.mu.Unlock()
	if pick < 0 {
		return 0
	}
	if pick >= size {
		return size - 1
	}
	return pick
}

/*
================
StructureByZone

The structure instance standing on a layer's event zone. A gate the
trigger names but that did not spawn reports false; the action then does
nothing rather than inventing an object.
================
*/
func (s *MonsterState) StructureByZone(division string, lease instance.Lease, zone uint32) (monster.Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(division, lease)
	if state == nil {
		return monster.Instance{}, false
	}
	for _, row := range state.instances.values() {
		if row.Ref.Structure && row.Nest.EventStructID == zone {
			return row, true
		}
	}
	return monster.Instance{}, false
}
