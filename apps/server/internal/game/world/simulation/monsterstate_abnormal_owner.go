/*
===========================================================================

monsterstate_abnormal_owner.go - the abnormal.Owner adapter for one monster

monsterAbnormalOwner is what the abnormal block calls back into while a
monster's statuses apply, tick or break: HP, motion holds, movement
speed, cancelled casts, hits and detonations. It mutates a detached copy
of the instance under the population lock; monsterstate_abnormal.go
commits it. Moved out of monsterstate_abnormal.go unchanged.

===========================================================================
*/

package simulation

import (
	"math"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

// monsterAbnormalOwner adapts one monster under the population lock. It
// mutates a private copy of the instance; the caller commits the copy.
/*
================
monsterAbnormalInput
================
*/
type monsterAbnormalInput struct {
	division string
	// jobWar debits the job war's Behemoth (jobwar_actor.go).
	jobWar *jobWarSwitches
	ctx    MonsterAbnormalContext
	state  *divisionMonsterState
	// ground re-grounds a halted pose (see groundedLivePose).
	ground   MonsterSpawnGroundResolver
	instance *monster.Instance
	now      int64
	sources  map[uint32]MonsterAbnormalSource
	// scripted marks a status the job war places on its own caravan
	// (StunJobWar): the one status an event actor takes.
	scripted bool
}

/*
================
monsterAbnormalOwner

Mutates one detached instance while the population door is held. Source
lookups are already resolved; callbacks cannot re-enter character authority.
================
*/
type monsterAbnormalOwner struct {
	monsterAbnormalInput
	block                 *abnormal.Block
	fx                    MonsterAbnormalEffects
	ai                    []monsterAIEvent
	names                 map[uint32]string
	walkBefore, runBefore float64
}

/*
================
newMonsterAbnormalOwner
================
*/
func newMonsterAbnormalOwner(input monsterAbnormalInput) *monsterAbnormalOwner {
	instance := input.instance
	var block abnormal.Block
	if instance.Abnormal != nil {
		block = *instance.Abnormal
	}
	o := &monsterAbnormalOwner{monsterAbnormalInput: input, block: &block, names: map[uint32]string{},
		walkBefore: instance.WalkSpeed(), runBefore: instance.RunSpeed()}
	instance.Abnormal = o.block
	for i := range block.Slots {
		if slot := block.Slots[i]; slot.Active {
			o.names[slot.SourceGID] = slot.SourceName
		}
	}
	return o
}

// finish stores the mutated block, or nil once nothing remains.
/*
================
finish
================
*/
func (o *monsterAbnormalOwner) finish() {
	if o.fx.SpeedChanged {
		o.refreshMovementSpeed()
	}
	if !o.block.Active() && o.block.Mask == 0 {
		o.instance.Abnormal = nil
	}
}

/*
================
refreshMovementSpeed

Retiming the full segment preserves its admitted surface path and cell spans.
Changing From would invalidate that ownership and could place the slowed actor
on a different floor. The live fraction stays continuous to millisecond precision.
================
*/
func (o *monsterAbnormalOwner) refreshMovementSpeed() {
	mover, exists := o.state.movers.lookup(o.instance.Gid)
	if !exists {
		return
	}
	before, after := o.walkBefore, o.instance.WalkSpeed()
	if mover.Channel == wire.MoveStateRun {
		before, after = o.runBefore, o.instance.RunSpeed()
	}
	if before <= 0 || after <= 0 || before == after {
		return
	}
	if mover.InFlight(o.now) {
		duration := max(int64(float64(mover.ArriveMs-mover.DepartMs)*before/after), 1)
		elapsed := int64(float64(o.now-mover.DepartMs) * before / after)
		mover.DepartMs = o.now - elapsed
		mover.ArriveMs = mover.DepartMs + duration
		o.wakeWalker()
	}
	_, channel := mover.NavigationMotion()
	mover.SetNavigationMotion(after, channel)
	o.state.movers.set(o.instance.Gid, mover)
}

/*
================
monsterAbnormalOwner.wakeWalker

A walk this status stops or retimes no longer ends when the scheduler
was told it would (wanderBehaviorDue): step its monster next tick,
which arms it again from the new row. Call it only for a mover in
flight. A monster asleep for want of players holds no segment, so
none of those is woken here.
================
*/
func (o *monsterAbnormalOwner) wakeWalker() {
	o.state.behavior.set(o.instance.Gid, 0)
}

/*
================
Alive
================
*/
func (o *monsterAbnormalOwner) Alive() bool { return o.instance.CurrentHP > 0 }

/*
================
IsPlayer
================
*/
func (o *monsterAbnormalOwner) IsPlayer() bool { return false }

/*
================
IsMonster
================
*/
func (o *monsterAbnormalOwner) IsMonster() bool { return true }

/*
================
CurrentHP
================
*/
func (o *monsterAbnormalOwner) CurrentHP() uint32 { return o.instance.CurrentHP }

/*
================
MaxHP
================
*/
func (o *monsterAbnormalOwner) MaxHP() uint32 { return o.instance.EffectiveMaxHP() }

/*
================
MaxMP
================
*/
// The retail spawn initializes keeper 4 from RefObjChar MP. All 5,986 enabled monster
// rows in the v1.150 projection have zero MP; do not invent a mana pool.
func (o *monsterAbnormalOwner) MaxMP() uint32 { return 0 }

/*
================
Now
================
*/
func (o *monsterAbnormalOwner) Now() int64 { return o.now }

/*
================
Param
================
*/
func (o *monsterAbnormalOwner) Param(id uint16) float32 {
	if o.ctx == nil {
		return 0
	}
	return o.ctx.Param(*o.instance, id)
}

/*
================
SourceExists
================
*/
func (o *monsterAbnormalOwner) SourceExists(gid uint32) bool {
	source, ok := o.sources[gid]
	return ok && source.Name == o.names[gid] && source.Exists
}

/*
================
SourceDead
================
*/
func (o *monsterAbnormalOwner) SourceDead(gid uint32) bool {
	source, ok := o.sources[gid]
	return ok && source.Name == o.names[gid] && source.Dead
}

/*
================
Roll
================
*/
func (o *monsterAbnormalOwner) Roll(key uint32, chance int32) bool {
	return chance > 0 && o.ctx != nil && o.ctx.Roll(o.division, o.instance.Gid, key, chance)
}

/*
================
ParamsChanged
================
*/
func (o *monsterAbnormalOwner) ParamsChanged(speed bool) {
	o.fx.SpeedChanged = o.fx.SpeedChanged || speed
}

// SetMotion ports vfunc 55C for the monster's motion hold. State zero falls
// back to any still-active freeze/stun/sleep.
/*
================
SetMotion
================
*/
func (o *monsterAbnormalOwner) SetMotion(state, next uint8, delay float32) {
	if state == 0 {
		switch {
		case o.block.Has(abnormal.Freeze):
			state = 0xa
		case o.block.Has(abnormal.Stun):
			state = 9
		case o.block.Has(abnormal.Sleep):
			state = 0x13
		}
	}
	if next == 0xff {
		if state == 0 {
			o.instance.Motion = monster.MotionHold{}
		} else {
			o.instance.Motion = monster.MotionHold{State: state, UntilMs: math.MaxInt64}
		}
		return
	}
	o.instance.Motion = monster.MotionHold{State: state, UntilMs: o.now + int64(float64(delay)*1000)}
}

/*
================
CancelActions

The retail server first stops an in-flight mover, then retires pending commands. The
mask also gates later movement, but cannot settle a segment already issued.
================
*/
func (o *monsterAbnormalOwner) CancelActions(all bool) {
	o.StopMove()
	o.fx.CancelActions = true
	if o.ctx == nil {
		return
	}
	for index, effect := range o.instance.SelfEffects {
		if effect.Token != 0 && o.ctx.RetiresSkill(effect.SkillID, all) {
			o.fx.EndedSkills = append(o.fx.EndedSkills, effect.Token)
			o.instance.SelfEffects[index] = monster.SelfEffect{}
		}
	}
}

// StopMove ports the retail server's stop: only a moving actor stops, at its live pose.
/*
================
StopMove
================
*/
func (o *monsterAbnormalOwner) StopMove() {
	mover, ok := o.state.movers.lookup(o.instance.Gid)
	if !ok || !mover.InFlight(o.now) {
		return
	}
	o.wakeWalker()
	mover.Pose = groundedLivePose(mover, o.now, o.ground)
	mover.NoteMoveStopped(mover.Pose)
	if err := mover.Transition(monster.MoverEventDisplaced, mover.TargetGID()); err != nil {
		panic(err)
	}
	o.state.movers.set(o.instance.Gid, mover)
	pose := mover.Pose
	o.fx.Halted = &pose
}

/*
================
AIEvent
================
*/
func (o *monsterAbnormalOwner) AIEvent(event, kind uint8, source uint32) {
	o.ai = append(o.ai, monsterAIEvent{event, kind, source})
}

/*
================
Hit
================
*/
func (o *monsterAbnormalOwner) Hit(source uint32, credited bool, damage uint32, reason uint8, status abnormal.Status) {
	// The retail server's hit processing ignores hits after LIFE becomes dead. A later periodic slot in
	// the same update must not add credit after an earlier slot killed it.
	if !o.Alive() || damage == 0 || credited && source == o.instance.Gid {
		return
	}
	hit := MonsterAbnormalHit{Status: status, SourceGID: source, SourceName: o.names[source], CreditGID: o.sources[source].CreditGID, Credited: credited, Damage: damage, Reason: reason}
	hit.SavageRend = status == abnormal.Bleeding && o.block.Slots[status].SavageRend
	hit.Applied = min(o.instance.CurrentHP, damage)
	if o.instance.Ref.EventActor {
		hit.Applied = o.jobWar.debit(jobWarDebit{kind: "status", gid: o.instance.Gid, credit: o.sources[source].CreditGID, hp: o.instance.CurrentHP, maxHP: o.instance.EffectiveMaxHP(), damage: damage, nowMs: o.now}) // job war: jobwar_actor.go
	}
	o.fx.Hits = append(o.fx.Hits, hit)
	o.instance.CurrentHP -= hit.Applied
}

/*
================
ConsumeResources
================
*/
func (o *monsterAbnormalOwner) ConsumeResources(int32, int32, uint8) {} // monsters carry no MP pool
// Detonate ports the retail server's detonation: a victim with more HP than the bomb takes the bomb
// damage (reason 1); otherwise it takes its remaining HP and dies (flag 80).
/*
================
Detonate
================
*/
func (o *monsterAbnormalOwner) Detonate(slot abnormal.Slot) {
	damage := slot.Damage1C
	if o.instance.CurrentHP <= damage {
		damage = o.instance.CurrentHP
	}
	// The detonation debits remaining HP on a fatal hit, but its B0BC payload still
	// takes the authored damage word from the original slot.
	o.fx.Detonations = append(o.fx.Detonations, slot)
	o.Hit(slot.SourceGID, true, damage, 1, slot.Status)
}
