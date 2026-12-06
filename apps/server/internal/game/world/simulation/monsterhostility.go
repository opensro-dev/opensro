/*
===========================================================================

monsterhostility.go - simulation monster hostility ownership

===========================================================================
*/

package simulation

import "opensro.online/server/internal/game/world/monster"

/*
==================
HostilityEvent

One hate event for a monster's opponent ledger: the damage and
aggression it adds for Attacker, and Percent, the share of Attacker's held
aggression it adds first. Aggression and Percent are signed: a threat
decrease (dtnt) sends them negative and the ledger clamps at zero.
==================
*/
type HostilityEvent struct {
	Attacker, Damage    uint32
	Aggression, Percent int32
}

// RecordHostility commits one completed action's damage/aggression event.
// MonsterState owns both records and the resulting mover transition; a caller
// cannot replace a live mover from its earlier snapshot.
/*
================
RecordHostility
================
*/
func (s *MonsterState) RecordHostility(division string, gid, attacker, damage, aggression uint32, candidates [3]monster.OpponentCandidate, now int64) bool {
	byGID := make(map[uint32]monster.OpponentCandidate, len(candidates))
	for _, c := range candidates {
		byGID[c.GID] = c
	}
	return s.RecordHostilitySequence(division, gid, []HostilityEvent{{Attacker: attacker, Damage: damage, Aggression: int32(aggression)}}, byGID, now)
}

// Linked threat dispatches source then attacker. Both events must see the
// preceding ledger mutation before a mover tick can observe the final target.
/*
================
RecordHostilitySequence
================
*/
func (s *MonsterState) RecordHostilitySequence(division string, gid uint32, events []HostilityEvent, byGID map[uint32]monster.OpponentCandidate, now int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	instance, ok := state.instances.lookup(gid)
	// Job war (jobwar_actor.go): the scripted Behemoth never turns on its
	// attackers; a retaliation mode would lock its route walk.
	// A tacticsless instance (the spawn replace table's monster) was
	// created with no tactics row: no opponent ledger ever arms for it.
	if !ok || instance.CurrentHP == 0 || len(events) == 0 || instance.Ref.EventActor || instance.Nest.Tacticsless {
		return false
	}
	for _, e := range events {
		if e.Attacker == 0 {
			return false
		}
	}
	mover, exists := state.movers.lookup(gid)
	if !exists {
		mover = monster.NewSpawnMover(instance, now)
	}
	for _, event := range events {
		if attacker, known := byGID[event.Attacker]; known && instance.IgnoresDistantHate(attacker.ActorDistance) {
			monster.ZeroOpponentAggression(&instance.Opponents, event.Attacker)
			// The impact already credited the hit toward the next summon
			// (applyDamageLocked); the native ledger credits +0xB0 only past this branch.
			instance.DamageSinceSummon -= min(instance.DamageSinceSummon, event.Damage)
			state.instances.set(gid, instance)
			continue
		}
		var candidates [3]monster.OpponentCandidate
		for i, candidate := range [3]uint32{instance.Opponents[0].GID, instance.Opponents[1].GID, event.Attacker} {
			candidates[i] = byGID[candidate]
			candidates[i].GID = candidate
		}
		target := monster.RecordOpponentHit(&instance.Opponents, instance.Nest.TargetPolicy, event.Attacker, event.Damage, event.Aggression, event.Percent, uint32(now), mover.AttackIntervalMs, candidates)
		state.instances.set(gid, instance)
		if target == 0 {
			continue
		}
		if mover.TargetGID() == target && mover.Retaliating() && (mover.Mode() == monster.MoverChasing || mover.Mode() == monster.MoverAttacking) {
			continue
		}
		if err := mover.Transition(monster.MoverEventRetaliationArmed, target); err != nil {
			panic(err)
		}
		if state.movers == nil {
			state.movers = newMoverStorage(nil)
		}
		state.movers.set(gid, mover)
		state.syncApproachActor(gid, mover)
		state.behavior.set(gid, 0)
	}
	return true
}
