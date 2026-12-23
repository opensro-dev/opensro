/*
===========================================================================

creditedhit.go - damage a player's standing effect deals a monster

A linked pulse, the attacking hawk and a returned hit are not casts: no
admission, cost or range test, only damage committed through the monster
HP door with the player credited. A fatal hit settles rewards inside the
roster's character doors; a surviving one mutates only the monster (its
abnormal application reads the character door, so holding that door's
write lock would deadlock).

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
creditedMonsterHit

The committed impacts and, for a kill, the settlement. False when nothing
was committed.
================
*/
type creditedMonsterHit struct {
	impacts    []simulation.MonsterDamageResult
	settlement monsterSettlement
}

/*
================
commitCreditedMonsterHit

Plans formula on target for row and commits it. reason names the roster
door transaction a kill runs in.
================
*/
func (rt *Runtime) commitCreditedMonsterHit(division string, c, snapshot *enterworld.Character, row enterworld.SkillRow, target monster.Instance, formula combat.Result, reason string, now int64) (creditedMonsterHit, bool) {
	return rt.commitCredited(creditedHitRequest{division: division, c: c, snapshot: snapshot, row: row, target: target,
		formula: formula, reason: reason, now: now})
}

/*
================
commitCompanionCreditedMonsterHit

commitCreditedMonsterHit for a hit a pet or COS landed in its owner's name
(the port-only pet shield and wolf hunt bursts): the owner keeps the
rewards and the pet takes the threat, but a fatal one is a companion kill, which credits no quest and
no job EXP (reward_group.go).
================
*/
func (rt *Runtime) commitCompanionCreditedMonsterHit(division string, c, snapshot *enterworld.Character, attacker uint32, row enterworld.SkillRow, target monster.Instance, formula combat.Result, reason string, now int64) (creditedMonsterHit, bool) {
	return rt.commitCredited(creditedHitRequest{division: division, c: c, snapshot: snapshot, row: row, target: target,
		formula: formula, reason: reason, now: now, companion: true, attacker: attacker})
}

/*
================
creditedHitRequest
================
*/
type creditedHitRequest struct {
	division    string
	c, snapshot *enterworld.Character
	row         enterworld.SkillRow
	target      monster.Instance
	formula     combat.Result
	reason      string
	now         int64
	// companion: a pet or COS landed the hit in c's name.
	companion bool
	attacker  uint32
}

/*
================
commitCredited
================
*/
func (rt *Runtime) commitCredited(in creditedHitRequest) (creditedMonsterHit, bool) {
	division, c, snapshot, row, target, formula, reason, now := in.division, in.c, in.snapshot, in.row, in.target, in.formula, in.reason, in.now
	var hit creditedMonsterHit
	plans, ok := rt.planMonsterImpacts(division, snapshot, row, target, []combat.Result{formula}, now)
	if !ok {
		return hit, false
	}
	// The roster serves a kill and nothing else: the deferred door's
	// participant list for a hit that can kill, and the settlement when
	// one lands. A surviving hit reads none of it, so the division-wide
	// build waits until a kill is possible (#2030); a hit planned short
	// of lethal that still kills builds it at the fatal impact, outside
	// any door, as the build has always run.
	// The flag is copied out: a closure reading in.companion would move
	// the whole input to the heap on every hit, surviving or not.
	companionKill := in.companion
	rosterForKill := func() rewardRoster {
		built := rt.killRoster(division, c, killDoor{held: []*enterworld.Character{c}, targets: []uint32{target.Gid}}, now)
		built.companionKill = companionKill
		return built
	}
	var roster rewardRoster
	haveRoster := false
	commit := func() bool {
		hit.impacts = rt.Monsters.ApplyDamageSequence(division, target.Gid, target.CurrentHP, plans)
		if len(hit.impacts) == 0 {
			return false
		}
		if hit.impacts[0].Fatal {
			if !haveRoster {
				roster, haveRoster = rosterForKill(), true
			}
			pose := monster.Pose{}
			if mover, exists := rt.Monsters.Mover(division, target.Gid); exists {
				pose = mover.LivePoseAt(now, nil)
			}
			hit.settlement = rt.settleMonsterInsideDoor(division, c, roster, hit.impacts[0], pose, now)
		}
		return true
	}
	committed := false
	if plans[0].Damage >= target.CurrentHP {
		roster, haveRoster = rosterForKill(), true
		committed = rt.deps.UpdateManyDeferred(roster.characters, reason, commit)
	} else {
		committed = commit()
	}
	if !committed {
		return hit, false
	}
	// The hit's door has closed: a sharing kill's deferred fan-out
	// runs now, before the settlement is published (#4883).
	rt.settleQuestKillShares(division, &hit.settlement)
	rt.trackAchievementKills(division, &hit.settlement)
	rt.payNasrunUniqueHonor(c, &hit.settlement, now)
	attacker := in.attacker
	if attacker == 0 {
		attacker = enterworld.ObjectIDForCharacter(c)
	}
	rt.commitSkillHostility(division, attacker, target.Gid, row, hit.impacts, now)
	return hit, true
}

/*
================
creditedHitResult

The hit's public frames after its own result frames: the monster's death,
its drops and the settlement's public frames, then the private progression
and the other recipients' frames.
================
*/
func (rt *Runtime) creditedHitResult(division string, target monster.Instance, hit creditedMonsterHit, public []wire.Frame, now int64) OpResult {
	// Every credited lane publishes the status its hit landed here, after
	// the lane's own frame: the result frames of a hawk strike, a pulse,
	// a returned hit or a linked tick carry no status answer (#3680). A
	// hit that landed none publishes nothing; a kill publishes no status.
	public = append(public, rt.monsterImpactAbnormalFrames(division, target.Gid, hit.impacts)...)
	if hit.impacts[0].Fatal {
		public = append(public, monsterLifeDeadFrame(target.Gid))
		public = append(public, rt.groundReferences(hit.settlement.drops)...)
		for _, drop := range hit.settlement.drops {
			public = append(public, wire.DropBroadcastFrames(drop.SpawnRow(true))...)
		}
		rt.announceSealDrops(division, target.Ref.Name, hit.settlement.drops, now)
		public = append(public, hit.settlement.public...)
		rt.queueMonsterDefeat(division, target.Gid, now+monsterDeathPresentationRetention.Milliseconds())
	}
	return OpResult{Broadcast: public, ActorPrivate: wire.ProgressionPrivateFrames(hit.settlement.actorFrames), Recipients: hit.settlement.others}
}

/*
================
queueMonsterLegRecipients

A kill committed on the monster leg (Temptation fight, returned hit) has
no actor session to answer; its party recipients wait for the action tick.
================
*/
func (rt *Runtime) queueMonsterLegRecipients(division string, recipients []RecipientFrames) {
	if len(recipients) == 0 {
		return
	}
	rt.monsterLegRecipientsMu.Lock()
	rt.monsterLegRecipients = append(rt.monsterLegRecipients, recipientDivisionFrames(division, recipients)...)
	rt.monsterLegRecipientsMu.Unlock()
}

/*
================
drainMonsterLegRecipients
================
*/
func (rt *Runtime) drainMonsterLegRecipients() []simulation.DivisionFrames {
	rt.monsterLegRecipientsMu.Lock()
	defer rt.monsterLegRecipientsMu.Unlock()
	out := rt.monsterLegRecipients
	rt.monsterLegRecipients = nil
	return out
}
