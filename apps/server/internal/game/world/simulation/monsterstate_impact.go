/*
===========================================================================

monsterstate_impact.go - knockdown plans against monsters

===========================================================================
*/

package simulation

import (
	"math"
	"opensro.online/server/internal/game/internal/vitals"
	"opensro.online/server/internal/game/world/monster"
)

// MonsterKnockdownPlan is the displacement and motion-timer consequence of
// one successful KO roll. HP, pose and timer commit under the same owner lock.
/*
================
MonsterKnockdownPlan
================
*/
type MonsterKnockdownPlan struct {
	Pose    monster.Pose
	UntilMs int64
}

/*
================
validKnockdownPlan
================
*/
func validKnockdownPlan(plan *MonsterKnockdownPlan) bool {
	if plan == nil {
		return true
	}
	finite := func(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }
	return plan.UntilMs > 0 && finite(plan.Pose.X) && finite(plan.Pose.Y) && finite(plan.Pose.Z)
}

// ApplyDamageSequence validates the original victim once, then commits every
// authored impact atomically. The first fatal impact ends the sequence.
/*
================
ApplyDamageSequence
================
*/
func (s *MonsterState) ApplyDamageSequence(division string, gid, expectedHP uint32, plans []MonsterDamagePlan) []MonsterDamageResult {
	if len(plans) == 0 || len(plans) > 255 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	instance, ok := state.instances.lookup(gid)
	// The taunt flower is the one scenery a sequence may strike: only the
	// monsters it drew reach it (action.monsterFightAdmitted).
	if !ok || instance.InertScenery && !instance.TauntScenery() || instance.CurrentHP == 0 || instance.CurrentHP != expectedHP {
		return nil
	}
	for _, p := range plans {
		if p.GID != gid || !validImpactDisplacement(p.Knockdown, p.Knockback) || !validAbnormalSources(p) {
			return nil
		}
	}
	out := make([]MonsterDamageResult, 0, len(plans))
	for _, p := range plans {
		result := s.applyDamageLocked(division, state, p)
		out = append(out, result)
		if result.Fatal {
			break
		}
	}
	return out
}

/*
================
applyDamageLocked
================
*/
func (s *MonsterState) applyDamageLocked(division string, state *divisionMonsterState, plan MonsterDamagePlan) MonsterDamageResult {
	gid, damage, creditGID := plan.GID, plan.Damage, plan.CreditGID
	knockdown, knockback := plan.Knockdown, plan.Knockback
	nowMs := s.nowMillis()
	instance := finishSummonAction(state.instances.get(gid), nowMs)
	if instance.Ref.Scripted() {
		knockdown, knockback = nil, nil
	}
	untouchable := s.enragedUntouchableLocked(gid)
	if untouchable {
		// An Enraged unique walking home takes nothing (enraged_leash.go):
		// the plan-time refusal already kept it out; this is the backstop.
		damage, knockdown, knockback = 0, nil, nil
	}
	if instance.Ref.TreasureChest != monster.TreasureNone && damage > treasureHitDamage {
		// Port-only, custom (Treasure Rush, treasure.go): every hit on a
		// chest lands for exactly one, whatever was added after the
		// formula's cap (imbue, pet tricks, arena boosts).
		damage = treasureHitDamage
	}
	before := instance.CurrentHP
	if before > 0 && !untouchable {
		state.recordContribution(gid, creditGID, damage)
	}
	// Native packs the full hit record; the retail server's hit processing
	// separately clamps the HP debit.
	// A corpse accepts no new hit even if a caller still holds its identity.
	if before == 0 {
		damage = 0
	}
	applied := vitals.HitDebit(before, damage)
	if instance.Ref.EventActor {
		applied = s.jobWar.debit(jobWarDebit{kind: "hit", gid: gid, credit: creditGID, hp: before, maxHP: instance.EffectiveMaxHP(), damage: damage, nowMs: nowMs}) // job war: jobwar_actor.go
	}
	instance.CurrentHP -= applied
	instance.DamageSinceSummon += applied
	if !untouchable {
		s.recordEnragedHitLocked(division, gid, creditGID, applied, nowMs)
	}
	var committed *MonsterKnockdownPlan
	displacement := knockdown
	motion := uint8(8)
	if knockback != nil {
		displacement = knockback
		motion = 16
	}
	if instance.CurrentHP == 0 {
		if before > 0 {
			state.settleCorpseLocked(&instance, nowMs, s.ground)
			s.noteEnragedDeathLocked(gid, nowMs)
			s.noteTreasureDeathLocked(gid, nowMs)
		}
	} else if displacement != nil {
		delete(state.pendingSummons, gid)
		if instance.SummonActionUntilMs != 0 {
			instance.SummonActionUntilMs = 0
			// Command completion already cleared the selected skill. The
			// effect consumer's null-active branch does not consume subsequent damage
			// when a later impact cancels the pending summon execution.
		}
		mover, ok := state.movers.lookup(gid)
		if !ok {
			mover = monster.NewSpawnMover(instance, s.nowMillis())
		}
		live := mover.LivePoseAt(nowMs, nil)
		hadSegment := mover.ArriveMs > mover.DepartMs
		if err := mover.Transition(monster.MoverEventDisplaced, mover.TargetGID()); err != nil {
			panic(err)
		}
		// The displaced XZ carries the pre-impact height; the victim lands on
		// the surface under its new position (a push up a slope must not bury
		// it, and a later death would freeze it there).
		if s.ground != nil {
			pose := displacement.Pose
			if y, ok := s.ground(pose.RegionID, pose.X, pose.Y, pose.Z); ok {
				grounded := *displacement
				grounded.Pose.Y = y
				displacement = &grounded
			}
		}
		displacement = s.clipDisplacementLocked(&instance, live, displacement)
		if hadSegment {
			mover.NoteMoveStopped(displacement.Pose)
		}
		mover.Pose = displacement.Pose
		mover.From, mover.To = displacement.Pose, displacement.Pose
		if state.movers == nil {
			state.movers = newMoverStorage(nil)
		}
		state.movers.set(gid, mover)
		state.behavior.set(gid, 0)
		instance.Motion = monster.MotionHold{State: motion, UntilMs: displacement.UntilMs}
		value := *displacement
		committed = &value
	}
	// Preserve the formula's magical lane and execution selector through
	// commit; neither can be recovered from the final HP debit.
	effects := s.applyAbnormalLocked(monsterAbnormalInput{division: division, jobWar: &s.jobWar, ctx: s.abnormalContext, state: state, ground: s.ground, instance: &instance, now: nowMs, sources: plan.AbnormalSources}, plan.StatusHit, plan.Abnormal)
	state.instances.set(gid, instance)
	// A client may still hold a predicted zero after a blocked caravan hit.
	// Reconcile observers on contact even when immunity absorbs the entire hit.
	// noteVitalsLocked coalesces all strikes on this actor in the tick.
	if instance.CurrentHP != before || (instance.Ref.EventActor && damage != 0) {
		s.noteVitalsLocked(division, gid, VitalsSourceCombatDamage)
	}
	if effects.MaskChanged {
		s.noteVitalsLocked(division, gid, VitalsSourceStatus)
	}
	result := MonsterDamageResult{Population: state.lease, Instance: instance, BeforeHP: before, CurrentHP: instance.CurrentHP, Damage: damage, Applied: applied, Fatal: before > 0 && instance.CurrentHP == 0, Knockdown: committed, Abnormal: effects}
	if knockback != nil {
		result.Knockback = committed
		result.Knockdown = nil
	}
	if result.Fatal {
		result.Contributions = state.contributionSnapshot(gid)
		result.EnragedLedger = s.enragedLedgerLocked(gid)
		result.LinkedFatal = s.linkedFatalLocked(division, state, gid, creditGID, nowMs)
	}
	return result
}

/*
================
linkedFatalLocked

The linked pair rule for a fatal hit (monster.LinkedSummonBody;
the native behaviour is recorded on #5718, audit U15-03): a mode-0
god's death strikes its body for the
body's whole remaining HP in the killer's name, and the strike's own
fatal result rides the god's impact so the reward lane settles the
body as the killer's kill; a mode-1 body's own death only clears the
bond, and a partner already dead leaves nothing to strike. The
strike is a commit, not a second impact: the body stands untouchable,
so no caller can race this debit.
================
*/
func (s *MonsterState) linkedFatalLocked(division string, state *divisionMonsterState, gid uint32, killerGID uint32, nowMs int64) *MonsterDamageResult {
	pair, linked := state.linkedSummons[gid]
	if !linked {
		return nil
	}
	state.unlinkSummonedPair(gid)
	if pair.body {
		return nil
	}
	partner, found := state.instances.lookup(pair.partner)
	if !found || partner.CurrentHP == 0 {
		return nil
	}
	before := partner.CurrentHP
	state.recordContribution(pair.partner, killerGID, before)
	partner.CurrentHP = 0
	partner.DamageSinceSummon += before
	state.settleCorpseLocked(&partner, nowMs, s.ground)
	s.noteEnragedDeathLocked(partner.Gid, nowMs)
	state.instances.set(pair.partner, partner)
	s.noteVitalsLocked(division, pair.partner, VitalsSourceCombatDamage)
	return &MonsterDamageResult{Population: state.lease, Instance: partner, BeforeHP: before, CurrentHP: 0, Damage: before, Applied: before, Fatal: true, Contributions: state.contributionSnapshot(pair.partner)}
}

/*
================
validImpactDisplacement
================
*/
func validImpactDisplacement(ko, kb *MonsterKnockdownPlan) bool {
	return !(ko != nil && kb != nil) && validKnockdownPlan(ko) && validKnockdownPlan(kb)
}

/*
================
clipDisplacementLocked

The displacement walks as a move in the retail server (its combat result
applies the character step move, then the mobile and object movers): the
region manager's
move query runs from the live position, a blocked result (0x10000000)
leaves the victim where it stood, and any other result moves it to the
point the query wrote, short of a blocked edge. A knockback therefore never
lands a monster on a tile it could not have walked onto. An arena monster
that keeps its floor also stays where it stood (LeavesFloor). Without an
installed move test (geometry-free fixtures) the push is kept as computed.
================
*/
func (s *MonsterState) clipDisplacementLocked(instance *monster.Instance, live monster.Pose, displacement *MonsterKnockdownPlan) *MonsterKnockdownPlan {
	if s.collide == nil {
		return displacement
	}
	clipped := *displacement
	move := s.collide(poseToSpawn(live), poseToSpawn(displacement.Pose))
	rest := move.Rest
	if move.Result&monster.NavResultBlocked != 0 || instance.LeavesFloor(live.Y, rest.Y) {
		rest = poseToSpawn(live)
	}
	clipped.Pose = monster.Pose{RegionID: rest.RegionID, X: rest.X, Y: rest.Y, Z: rest.Z, Heading: displacement.Pose.Heading}
	return &clipped
}
