/*
===========================================================================

monsterstate_self_effect.go - the buffs a monster carries on itself

MonsterState owns every monster's self and target effect slots: the AI's
conditional self buffs, other actors' buffs on it, and an event's
persistent stepped buff (the Roc's enrage). Installation, the step count
and retirement on expiry or death all go through here.

===========================================================================
*/

package simulation

import (
	"opensro.online/server/internal/game/world/monster"
	"sort"
)

// SelectConditionalSkill consumes a conditional entry before command
// admission, in RefObjChar default-slot registration order: the
// health arm first, then a due timer (selectConditionalSkill). The
// probe runs on the step clock nowMs. No RNG.
// No active archive scan: caller names the live actor it is deciding for.
func (s *MonsterState) SelectConditionalSkill(division string, gid uint32, nowMs int64) (uint32, bool) {
	choice := s.selectConditionalSkill(division, gid, conditionalProbe{nowMs: nowMs, consume: true})
	return choice.skill, choice.selected
}

/*
================
conditionalProbe

One conditional probe's inputs: the health bits the caller has
already spent this step (a planning step's recorded selections,
#2205), the step clock the timer arm reads, whether spends and
fires land on the stored row at once (the serial step), and the
timer fires the caller already recorded this step - they mask a
repeated probe exactly as the stored row's advanced last-fire
would.
================
*/
type conditionalProbe struct {
	extraUsed uint32
	nowMs     int64
	consume   bool
	timers    *conditionalTimerMarks
}

// The timer fires recorded this step, by timer slot (0 = none).
type conditionalTimerMarks struct {
	fired [monster.MaxConditionalTimers]int64
}

/*
================
conditionalChoice

One probe's answer. The slot indexes the health slots, or the timer
bindings when timer is set. started names the skill of every timer the
probe started, by timer slot (0 = none): a probe that does not consume
leaves it to its caller to land them.
================
*/
type conditionalChoice struct {
	skill    uint32
	slot     int
	timer    bool
	selected bool
	started  [monster.MaxConditionalTimers]uint32
}

/*
================
selectConditionalSkill

The selection itself. The timers arm first (native's first check
only starts a timer, even on a step whose health entry fires),
then the health arm in default-slot registration order, then a
due timer in binding order. With consume set, spends, armings and
fires land on the row at once (the serial step). Without it the
selection is only read: extraUsed and timers mask what the caller
has already chosen, and the spends and armings land at commit via
consumeConditionalSkill / consumeConditionalTimer.
================
*/
func (s *MonsterState) selectConditionalSkill(division string, gid uint32, probe conditionalProbe) conditionalChoice {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return conditionalChoice{}
	}
	instance := state.instances.hotValue(gid, r)
	if instance.CurrentHP == 0 {
		return conditionalChoice{}
	}
	var timers [monster.MaxConditionalTimers]monster.ConditionalSkill
	if set := monster.SkillTimers(&instance); set != nil {
		timers = *set
	}
	var health [8]monster.ConditionalSkill
	if set := monster.HealthSkills(&instance); set != nil {
		health = *set
	}
	stored := state.instances.timerLast(gid)
	last, armed := armConditionalTimers(instance.Ref.DefaultSkillIDs[:], timers, stored, probe)
	started := startedTimers(timers, stored, last)
	for _, skill := range instance.Ref.DefaultSkillIDs {
		if skill == 0 {
			continue
		}
		for slot, condition := range health {
			if condition.SkillID != skill || condition.ConditionType != 0 || instance.ConditionalUsed&(1<<slot) != 0 || probe.extraUsed&(1<<slot) != 0 {
				continue
			}
			if monster.ConditionalHealthEligible(instance.CurrentHP, instance.EffectiveMaxHP(), condition.Data) {
				if probe.consume {
					instance.ConditionalUsed |= 1 << slot
					state.instances.set(gid, instance)
					if armed {
						state.instances.setTimerLast(gid, last)
					}
				}
				return conditionalChoice{skill: skill, slot: slot, selected: true, started: started}
			}
		}
	}
	if skill, slot, due := conditionalTimerDue(instance.Ref.DefaultSkillIDs[:], timers, last, probe); due {
		if probe.consume {
			last[slot] = probe.nowMs
			state.instances.setTimerLast(gid, last)
		}
		return conditionalChoice{skill: skill, slot: slot, timer: true, selected: true, started: started}
	}
	if armed && probe.consume {
		state.instances.setTimerLast(gid, last)
	}
	return conditionalChoice{started: started}
}

/*
================
startedTimers

The skill of each timer an arming pass started, by timer slot.
================
*/
func startedTimers(timers [monster.MaxConditionalTimers]monster.ConditionalSkill, before, after [monster.MaxConditionalTimers]int64) [monster.MaxConditionalTimers]uint32 {
	var started [monster.MaxConditionalTimers]uint32
	for slot, condition := range timers {
		if before[slot] != after[slot] {
			started[slot] = condition.SkillID
		}
	}
	return started
}

/*
================
armConditionalTimers

Start every carried timer the row has never checked (CheckInterval
step 1: the first check stores now and fires nothing), in the
row's storage-owned last-fire record. A timer the step already
recorded, fired or started, is not armed again. A consuming probe's
armings ride whichever write the probe ends with, or their own when
nothing is selected; a planning step records its own for the commit.
================
*/
func armConditionalTimers(defaults []uint32, timers [monster.MaxConditionalTimers]monster.ConditionalSkill, last [monster.MaxConditionalTimers]int64, probe conditionalProbe) ([monster.MaxConditionalTimers]int64, bool) {
	armed := false
	for slot, condition := range timers {
		if condition.SkillID == 0 || last[slot] != 0 ||
			probe.timers != nil && probe.timers.fired[slot] != 0 ||
			!skillCarried(defaults, condition.SkillID) {
			continue
		}
		last[slot] = probe.nowMs
		armed = true
	}
	return last, armed
}

/*
================
conditionalTimerDue

The due timer, in binding order: a full interval past its last
fire (CheckInterval's firing step; a timer armed by this same
probe is a full interval away, so never due). Timers fire only
skills the monster itself carries, as the health arm only fires
its own.
================
*/
func conditionalTimerDue(defaults []uint32, timers [monster.MaxConditionalTimers]monster.ConditionalSkill, last [monster.MaxConditionalTimers]int64, probe conditionalProbe) (uint32, int, bool) {
	for slot, condition := range timers {
		if condition.SkillID == 0 {
			continue
		}
		fired := last[slot]
		if probe.timers != nil && probe.timers.fired[slot] != 0 {
			fired = probe.timers.fired[slot]
		}
		if fired == 0 || probe.nowMs-int64(condition.Data) < fired ||
			!skillCarried(defaults, condition.SkillID) {
			continue
		}
		return condition.SkillID, slot, true
	}
	return 0, 0, false
}

/*
================
skillCarried

Whether the monster itself carries a skill, in its RefObjChar
default slots - the only skills the conditional lane ever fires.
================
*/
func skillCarried(defaults []uint32, skill uint32) bool {
	for _, carried := range defaults {
		if carried == skill {
			return true
		}
	}
	return false
}

/*
================
consumeConditionalSkill

Spend one conditional entry a planning step selected (#2205), at
commit. A row that no longer names the entry, or already spent
it, keeps its bits: the spend only records a selection the step
already made, and the attack door re-admits on the real row
either way.
================
*/
func (s *MonsterState) consumeConditionalSkill(division string, gid uint32, skill uint32, slot int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return
	}
	instance := state.instances.hotValue(gid, r)
	set := monster.HealthSkills(&instance)
	if set == nil || slot < 0 || slot >= len(set) || set[slot].SkillID != skill ||
		instance.ConditionalUsed&(1<<slot) != 0 {
		return
	}
	instance.ConditionalUsed |= 1 << slot
	state.instances.set(gid, instance)
}

/*
================
consumeConditionalTimer

Land one timer fire or start a planning step recorded (#2205), at commit:
the binding's last-fire becomes the step's now, so it comes due
one interval later and keeps repeating. A row that no longer
names the entry keeps its time, as the health spend above keeps
its bits.
================
*/
func (s *MonsterState) consumeConditionalTimer(division string, gid uint32, skill uint32, slot int, nowMs int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return
	}
	instance := state.instances.hotValue(gid, r)
	set := monster.SkillTimers(&instance)
	if slot < 0 || slot >= monster.MaxConditionalTimers || set == nil || set[slot].SkillID != skill {
		return
	}
	last := state.instances.timerLast(gid)
	last[slot] = nowMs
	state.instances.setTimerLast(gid, last)
}

/*
================
InstallMonsterSelfEffect

A self buff the monster's AI chose. One at a share of health owns its
entry's slot, once; one on a timer or drawn by weight takes a free slot each
time it comes. A group the monster already carries refuses it.
================
*/
func (s *MonsterState) InstallMonsterSelfEffect(division string, gid uint32, effect monster.SelfEffect, now int64) bool {
	if effect.Token == 0 || effect.SkillID == 0 || effect.UntilMs <= now {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return false
	}
	i := state.instances.hotValue(gid, r)
	if i.CurrentHP == 0 || i.Motion.StateAt(now) != 0 || i.OverlapHeld(effect.Overlap) {
		return false
	}
	slot := conditionalEffectSlot(&i, effect.SkillID)
	if slot < 0 && !waitsForHealth(&i, effect.SkillID) && skillCarried(i.Ref.DefaultSkillIDs[:], effect.SkillID) {
		slot = freeEffectSlot(&i, effect.SkillID, effect.Overlap == 0)
	}
	if slot < 0 {
		return false
	}
	i.SelfEffects[slot] = effect
	state.instances.set(gid, i)
	return true
}

/*
================
conditionalEffectSlot

The slot of the spent health entry that names the skill, or -1. A consumed
conditional can install only its own default skill, once.
================
*/
func conditionalEffectSlot(i *monster.Instance, skill uint32) int {
	for n, c := range i.Nest.ConditionalSkills {
		if c.SkillID == skill && i.ConditionalUsed&(1<<n) != 0 && i.SelfEffects[n].Token == 0 {
			return n
		}
	}
	return -1
}

/*
================
waitsForHealth

Whether a health entry names the skill: it installs through that entry only.
================
*/
func waitsForHealth(i *monster.Instance, skill uint32) bool {
	for _, c := range i.Nest.ConditionalSkills {
		if c.SkillID == skill {
			return true
		}
	}
	return false
}

/*
================
freeEffectSlot

A self-effect slot no conditional entry owns, or -1: none is free, the
monster already carries the skill and it does not stack, or its create row
is full.
================
*/
func freeEffectSlot(i *monster.Instance, skill uint32, stacks bool) int {
	if spawnEffectCount(*i) >= maxMonsterSpawnSkills {
		return -1
	}
	slot := -1
	for n, e := range i.SelfEffects {
		if !stacks && e.Token != 0 && e.SkillID == skill {
			return -1
		}
		if slot < 0 && e.Token == 0 && i.Nest.ConditionalSkills[n].SkillID == 0 {
			slot = n
		}
	}
	return slot
}

/*
================
InstallMonsterStackingEffect

An event's persistent self buff on a living monster (the Roc's hour-mark
enrage). It takes a self-effect slot no conditional entry owns, so the
AI's own buffs keep theirs; a monster already carrying the skill, or one
with no free slot, refuses. It lasts until the monster dies.
================
*/
func (s *MonsterState) InstallMonsterStackingEffect(division string, gid uint32, effect monster.SelfEffect, now int64) bool {
	if effect.Token == 0 || effect.SkillID == 0 || effect.UntilMs != 0 || effect.First == 0 {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return false
	}
	i := state.instances.hotValue(gid, r)
	if i.CurrentHP == 0 {
		return false
	}
	slot := freeEffectSlot(&i, effect.SkillID, false)
	if slot < 0 {
		return false
	}
	effect.Steps = effect.StepsAt(now)
	i.SelfEffects[slot] = effect
	state.instances.set(gid, i)
	return true
}

/*
================
AdvanceMonsterStackingEffects

Counts each persistent stepped effect's steps on the tick clock, so the
stat projection (which reads no clock) writes the current growth. Only
monsters indexed as carrying self effects are read.
================
*/
func (s *MonsterState) AdvanceMonsterStackingEffects(now int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range s.populationKeys() {
		state := s.populationForLease(key.division, key.lease)
		for gid := range state.instances.selfEffects {
			r, ok := state.instances.hotRow(gid)
			if !ok {
				panic("monster effect lost resident owner")
			}
			i := state.instances.hotValue(gid, r)
			changed := false
			for n, e := range i.SelfEffects {
				if steps := e.StepsAt(now); e.Persistent() && steps != e.Steps {
					i.SelfEffects[n].Steps = steps
					changed = true
				}
			}
			if changed {
				state.instances.set(gid, i)
			}
		}
	}
}

/*
================
InstallMonsterTargetEffect

Another actor's buff instance on a living monster (Vital Spot's bbuf). An
instance with the same program tag is replaced: INFERENCE, the recast
refreshes the same skill line, as a player's same-group buff does. The
replaced token is returned so the caller can retire it on the wire. A
monster already holding eight such instances refuses the ninth.
================
*/
func (s *MonsterState) InstallMonsterTargetEffect(division string, gid uint32, effect monster.SelfEffect, now int64) (uint32, bool) {
	if effect.Token == 0 || effect.SkillID == 0 || effect.UntilMs <= now {
		return 0, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return 0, false
	}
	i := state.instances.hotValue(gid, r)
	if i.CurrentHP == 0 {
		return 0, false
	}
	slot, replaced := -1, uint32(0)
	for n, e := range i.TargetEffects {
		if e.Token != 0 && e.Tag == effect.Tag {
			slot, replaced = n, e.Token
			break
		}
		if e.Token == 0 && slot < 0 {
			slot = n
		}
	}
	if slot < 0 || replaced == 0 && spawnEffectCount(i) >= maxMonsterSpawnSkills {
		return 0, false
	}
	i.TargetEffects[slot] = effect
	state.instances.set(gid, i)
	return replaced, true
}

/*
================
InstallMonsterComradeEffect

A comrade's group effect on a living monster. It never replaces another: a
monster that carries an effect of its groups keeps that one, and one with
all eight slots taken refuses.
================
*/
func (s *MonsterState) InstallMonsterComradeEffect(division string, gid uint32, effect monster.SelfEffect, now int64) bool {
	if effect.Token == 0 || effect.SkillID == 0 || effect.UntilMs <= now {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	r, ok := state.instances.hotRow(gid)
	if !ok {
		return false
	}
	i := state.instances.hotValue(gid, r)
	if i.CurrentHP == 0 || i.OverlapHeld(effect.Overlap) || spawnEffectCount(i) >= maxMonsterSpawnSkills {
		return false
	}
	for n := range i.TargetEffects {
		if i.TargetEffects[n].Token == 0 {
			i.TargetEffects[n] = effect
			state.instances.set(gid, i)
			return true
		}
	}
	return false
}

/*
================
spawnEffectCount

The effect records the create row carries (BuildMonsterCreateRow): every
self, target and linked instance. The row's count is one byte.
================
*/
func spawnEffectCount(i monster.Instance) int {
	count := i.LinkedEffects.Len()
	for _, e := range i.SelfEffects {
		if e.Token != 0 {
			count++
		}
	}
	for _, e := range i.TargetEffects {
		if e.Token != 0 {
			count++
		}
	}
	return count
}

type MonsterSelfEffectRetirement struct {
	DivisionID string
	GID        uint32
	Tokens     []uint32
}

// Expiry/death retires only indexed effects. Unrelated sleeping actors are
// never read or deserialized; removed actors lose their sparse record too.
func (s *MonsterState) RetireMonsterSelfEffects(now int64) []MonsterSelfEffectRetirement {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []MonsterSelfEffectRetirement
	for _, key := range s.populationKeys() {
		state := s.populationForLease(key.division, key.lease)
		owners := make(map[uint32]bool, len(state.instances.selfEffects)+len(state.instances.targetEffects))
		for gid := range state.instances.selfEffects {
			owners[gid] = true
		}
		for gid := range state.instances.targetEffects {
			owners[gid] = true
		}
		for gid := range owners {
			r, ok := state.instances.hotRow(gid)
			if !ok {
				panic("monster effect lost resident owner")
			}
			i := state.instances.hotValue(gid, r)
			row := MonsterSelfEffectRetirement{DivisionID: key.division, GID: gid}
			for n, e := range i.SelfEffects {
				if e.Token != 0 && (i.CurrentHP == 0 || !e.Active(now)) {
					row.Tokens = append(row.Tokens, e.Token)
					i.SelfEffects[n] = monster.SelfEffect{}
				}
			}
			for n, e := range i.TargetEffects {
				if e.Token != 0 && (i.CurrentHP == 0 || !e.Active(now)) {
					row.Tokens = append(row.Tokens, e.Token)
					i.TargetEffects[n] = monster.SelfEffect{}
				}
			}
			if len(row.Tokens) > 0 {
				state.instances.set(gid, i)
				out = append(out, row)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].DivisionID != out[j].DivisionID {
			return out[i].DivisionID < out[j].DivisionID
		}
		return out[i].GID < out[j].GID
	})
	return out
}
