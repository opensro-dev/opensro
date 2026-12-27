/*
===========================================================================

skillhostility.go - committed aggression and monster opponent selection

Damage credit and aggression are independent. Linked threat moves aggression
to its source without changing HP, reward attribution or transmitted damage.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
commitSkillHostility

Each impact contributes to the cumulative aggression (reference server), while damage
remains separate. Fatal results no longer own a live opponent ledger, but
their damage still feeds the attacker's Mana Switch links (linkedmana.go),
so the area owners call this for a killed victim too.
================
*/
func (rt *Runtime) commitSkillHostility(division string, attacker, target uint32, skill enterworld.SkillRow, impacts []simulation.MonsterDamageResult, now int64) {
	rt.commitLinkedMana(division, attacker, impacts, now)
	rt.commitImpactAggression(division, attacker, target, skill, impacts, now)
}

/*
================
commitCompanionHostility

A companion on foot owns the anger it earns. A ridden one is struck through
its rider, and the native hostility evaluation credits the rider: the
monster turns on the player in the saddle and hits the vehicle. The rider's
Mana Switch links still see only the rider's own damage.
================
*/
func (rt *Runtime) commitCompanionHostility(step petCombatStep, target uint32, skill enterworld.SkillRow, impacts []simulation.MonsterDamageResult) {
	if !step.pet.Mounted {
		rt.commitSkillHostility(step.key.division, step.pet.GID, target, skill, impacts, step.nowMs)
		return
	}
	rt.commitImpactAggression(step.key.division, enterworld.ObjectIDForCharacter(step.snapshot), target, skill, impacts, step.nowMs)
}

/*
================
commitImpactAggression
================
*/
func (rt *Runtime) commitImpactAggression(division string, attacker, target uint32, skill enterworld.SkillRow, impacts []simulation.MonsterDamageResult, now int64) {
	if len(impacts) == 0 || impacts[len(impacts)-1].Fatal {
		return
	}
	var damage, aggression uint32
	for _, impact := range impacts {
		damage += impact.Applied
		aggression = combat.AccumulateThreat(aggression, impact.Applied, skill.Threat)
	}
	rt.commitAggression(division, target, simulation.HostilityEvent{Attacker: attacker, Damage: damage, Aggression: int32(aggression)}, now)
}

/*
================
commitAggression

Both damaging hits and taunts share link transfer and live target resolution.
================
*/
func (rt *Runtime) commitAggression(division string, target uint32, event simulation.HostilityEvent, now int64) {
	if event.Damage == 0 && event.Aggression == 0 {
		return
	}
	rt.dispatchAggression(division, target, event, now)
}

/*
================
dispatchAggression

The healing caller dispatches even when halving a nonzero heal yields zero
threat (reference server). Keep that event and any linked source in the ledger.
================
*/
func (rt *Runtime) dispatchAggression(division string, target uint32, event simulation.HostilityEvent, now int64) {
	attacker, damage, aggression := event.Attacker, event.Damage, uint32(event.Aggression)
	var events []simulation.HostilityEvent
	if c := rt.findCharacterByGid(division, attacker); c != nil {
		if link, ok := rt.effects.ThreatLink(division, c.Name, now); ok {
			// Native dispatches the linked source event before the original
			// attacker's event, including a zero transfer. Never transfer HP.
			if rt.findCharacterByGid(division, link.SourceGID) != nil {
				var transferred uint32
				aggression, transferred = combat.SplitLinkedThreat(aggression, link.ThreatPercent)
				events = append(events, simulation.HostilityEvent{Attacker: link.SourceGID, Aggression: int32(transferred)})
			}
		}
	}
	events = append(events, simulation.HostilityEvent{Attacker: attacker, Damage: damage, Aggression: int32(aggression)})
	rt.recordSkillHostility(division, target, events, now)
}

/*
================
recordSkillHostility

Resolve live eligible opponents before the population owner updates its ledger.
================
*/
func (rt *Runtime) recordSkillHostility(division string, target uint32, events []simulation.HostilityEvent, now int64) {
	instance, ok := rt.Monsters.Get(division, target)
	if !ok {
		return
	}
	mover, ok := rt.Monsters.Mover(division, target)
	if !ok {
		return
	}
	pose := mover.LivePoseAt(now, nil)
	from := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
	candidates := make(map[uint32]monster.OpponentCandidate)
	gids := []uint32{instance.Opponents[0].GID, instance.Opponents[1].GID}
	for _, event := range events {
		gids = append(gids, event.Attacker)
	}
	for _, gid := range gids {
		character := rt.findCharacterByGid(division, gid)
		if character == nil {
			if candidate, ok := rt.companionOpponentCandidate(division, instance, gid, from, now); ok {
				candidates[gid] = candidate
				continue
			}
			// A monster in a Temptation fight (temptation.go).
			if candidate, ok := rt.temptedOpponentCandidate(division, instance, gid, from, now); ok {
				candidates[gid] = candidate
				continue
			}
			// A siege object in a siege fight (#5095).
			if candidate, ok := rt.siegeOpponentCandidate(division, instance, gid, from, now); ok {
				candidates[gid] = candidate
				continue
			}
			// The Magic POP taunt flower's pull (summonflowertaunt.go).
			if candidate, ok := rt.tauntFlowerOpponentCandidate(division, instance, gid, from, now); ok {
				candidates[gid] = candidate
			}
			continue
		}
		// The three life facts as values, not a copy of the whole record:
		// a full snapshot per struck player was 90 MB of a 30 s live
		// capture (2026-12-12).
		alive, deletePending, bodyStatus := rt.characterLifeState(division, character)
		if !alive || deletePending || !monster.AllowsTargetStatus(instance.Ref.TidWord, instance.Nest.NativeTacticsFlags, bodyStatus) {
			continue
		}
		to := rt.liveSpawn(simulation.WorldKey(division, character.Name), character, now)
		candidates[gid] = monster.OpponentCandidate{GID: gid, Eligible: true, Distance: simulation.WorldDistance2D(from, to), ActorDistance: monster.NativeActorDistance(pose, monster.Pose{RegionID: to.RegionID, X: to.X, Y: to.Y, Z: to.Z})}
	}
	rt.Monsters.RecordHostilitySequence(division, target, events, candidates, now)
}

/*
================
siegeOpponentCandidate

A siege attacker resolves as an eligible opponent of the siege object
it struck while the war rule calls it hostile; its distance is the live
centre-to-centre distance the player candidates use.
================
*/
func (rt *Runtime) siegeOpponentCandidate(division string, struck monster.Instance, gid uint32, from simulation.Spawn, now int64) (monster.OpponentCandidate, bool) {
	attacker, ok := rt.Monsters.Get(division, gid)
	if !ok || attacker.CurrentHP == 0 || !rt.siegeFightAdmitted(division, attacker, struck) {
		return monster.OpponentCandidate{}, false
	}
	return rt.monsterOpponentCandidate(division, gid, from, now)
}

/*
================
monsterOpponentCandidate

A monster attacker's opponent record: eligible, at the live
centre-to-centre distance the player candidates use. The caller has
already admitted the fight.
================
*/
func (rt *Runtime) monsterOpponentCandidate(division string, gid uint32, from simulation.Spawn, now int64) (monster.OpponentCandidate, bool) {
	mover, ok := rt.Monsters.Mover(division, gid)
	if !ok {
		return monster.OpponentCandidate{}, false
	}
	pose := mover.LivePoseAt(now, nil)
	to := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
	return monster.OpponentCandidate{GID: gid, Eligible: true, Distance: simulation.WorldDistance2D(from, to), ActorDistance: monster.NativeActorDistance(monster.Pose{RegionID: from.RegionID, X: from.X, Y: from.Y, Z: from.Z}, pose)}, true
}

/*
================
companionOpponentCandidate

A COS hit names the COS in the opponent ledger. Resolve its admitted world
presentation, leaving reward attribution on the separate damage-credit path.
================
*/
func (rt *Runtime) companionOpponentCandidate(division string, attacker monster.Instance, gid uint32, from simulation.Spawn, now int64) (monster.OpponentCandidate, bool) {
	owner := rt.characterByCosGID(division, gid)
	if owner == nil {
		return monster.OpponentCandidate{}, false
	}
	for _, pet := range rt.companionTargets(division, enterworld.ObjectIDForCharacter(owner), now) {
		if pet.Gid != gid || !monster.AllowsTargetStatus(attacker.Ref.TidWord, attacker.Nest.NativeTacticsFlags, pet.NativeBodyStatus) {
			continue
		}
		pose := monster.Pose{RegionID: pet.Pose.RegionID, X: pet.Pose.X, Y: pet.Pose.Y, Z: pet.Pose.Z}
		origin := monster.Pose{RegionID: from.RegionID, X: from.X, Y: from.Y, Z: from.Z}
		return monster.OpponentCandidate{GID: gid, Eligible: true, Distance: simulation.WorldDistance2D(from, pet.Pose), ActorDistance: monster.NativeActorDistance(origin, pose)}, true
	}
	return monster.OpponentCandidate{}, false
}
