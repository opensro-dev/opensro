package simulation

import (
	"opensro.online/server/internal/game/world/monster"
	"testing"
)

func TestConditionalSelectionOrderRefusalEntropyAndArchiveIsolation(t *testing.T) {
	s := damageTestState()
	m := firstDamageTestMonster(t, s, "conditional")
	s.mu.Lock()
	pop := s.populationForObject("conditional", m.Gid)
	m.Ref.DefaultSkillIDs = [10]uint32{22, 11}
	m.Nest.ConditionalSkills[0] = monster.ConditionalSkill{SkillID: 11, Data: 100}
	m.Nest.ConditionalSkills[1] = monster.ConditionalSkill{SkillID: 22, Data: 100}
	pop.instances.set(m.Gid, m)
	// Any archive read panics immediately. Populate the realistic sleeping
	// count, but neither selection nor effect retirement may inspect it.
	pop.instances.cold = make(map[uint32]archivedMonster)
	for gid := uint32(1000000); gid < 1051672; gid++ {
		pop.instances.cold[gid] = archivedMonster{}
	}
	s.mu.Unlock()
	draws := 0
	ops := MonsterMoverOps{Monsters: s, Rand: func() float64 { draws++; return .4 }}
	calls := []uint32{}
	ops.AttackPlan = func(_ monster.Instance, id uint32, pick AttackPick) (MonsterAttackPlan, bool) {
		calls = append(calls, id)
		if id == 22 {
			if pick.Sample != 0 {
				t.Fatal("conditional choice entropy")
			}
			return MonsterAttackPlan{SkillID: 22, SelfEffect: true, CooldownMs: 2500, ActionLifecycleMs: 2000}, true
		}
		if id == 11 {
			return MonsterAttackPlan{}, false
		} // command/program refusal still consumes condition
		return MonsterAttackPlan{SkillID: 99, Reach: 10, CooldownMs: 1000, ActionLifecycleMs: 500}, true
	}
	// Existing active selection bypasses both conditions and choice entropy.
	ops.selectMonsterAttack("conditional", &m, 99, monster.Pose{}, playerPose{}, 0)
	live, _ := s.Get("conditional", m.Gid)
	if live.ConditionalUsed != 0 || draws != 0 {
		t.Fatal("retained selection consumed a condition")
	}
	p, ok := ops.selectMonsterAttack("conditional", &m, 0, monster.Pose{}, playerPose{}, 0)
	if !ok || p.SkillID != 22 || draws != 0 {
		t.Fatal("default-slot order", p, draws)
	}
	var mover monster.MoverState
	ops.adoptMonsterAttack(&mover, p)
	if draws != 1 {
		t.Fatal("adoption must draw once")
	}
	for range 3 {
		retained, _ := ops.selectMonsterAttack("conditional", &m, 22, monster.Pose{}, playerPose{}, 0)
		ops.adoptMonsterAttack(&mover, retained)
	}
	if draws != 1 {
		t.Fatal("retained skill redrew jitter")
	}
	if _, ok := ops.selectMonsterAttack("conditional", &m, 0, monster.Pose{}, playerPose{}, 0); ok {
		t.Fatal("refused condition replaced with ordinary attack")
	}
	live, _ = s.Get("conditional", m.Gid)
	if live.ConditionalUsed != 3 {
		t.Fatal("condition consumption lost", live.ConditionalUsed)
	}
	p, ok = ops.selectMonsterAttack("conditional", &m, 0, monster.Pose{}, playerPose{}, 0)
	if !ok || p.SkillID != 99 || draws != 2 {
		t.Fatal("ordinary fallback after consumed conditions", p, draws)
	}
	e := monster.SelfEffect{SkillID: 22, Token: 42, Tag: 0x6372, First: 10, StartedAtMs: 1000, UntilMs: 9000}
	if !s.InstallMonsterSelfEffect("conditional", m.Gid, e, 1000) {
		t.Fatal("install")
	}
	copy, _ := s.Get("conditional", m.Gid)
	copy.SelfEffects[1].First = 999
	live, _ = s.Get("conditional", m.Gid)
	if live.SelfEffects[1].First != 10 {
		t.Fatal("snapshot aliases owner")
	}
	if len(s.RetireMonsterSelfEffects(9000)) != 0 {
		t.Fatal("early expiry")
	}
	if rows := s.RetireMonsterSelfEffects(9001); len(rows) != 1 || rows[0].Tokens[0] != 42 {
		t.Fatal("expiry identity", rows)
	}
	// Death also retires an installed effect, without resetting once flags.
	e.SkillID, e.Token, e.UntilMs = 11, 43, 10000
	if !s.InstallMonsterSelfEffect("conditional", m.Gid, e, 9001) {
		t.Fatal("second install")
	}
	s.ApplyDamage("conditional", m.Gid, 1000)
	if rows := s.RetireMonsterSelfEffects(9002); len(rows) != 1 || rows[0].Tokens[0] != 43 {
		t.Fatal("death cleanup", rows)
	}
	if len(pop.instances.cold) != 51672 {
		t.Fatal("unrelated archive changed")
	}
	if len(pop.instances.selfEffects) != 0 {
		t.Fatal("sparse effect index leaked")
	}
	_ = calls
}

/*
================
TestConditionalTimerLaneArmDueRepeat

The kind-1 lane's interval walk (#5697 slice 3): a first check
only arms a carried timer, it comes due one interval later and
repeats, an uncarried or unresolved binding never arms, and a
planning step's recorded fire masks instead of firing twice.
The writer's fire-time store between probes is the selection's
one line (last[slot] = now), mirrored here.
================
*/
func TestConditionalTimerLaneArmDueRepeat(t *testing.T) {
	defaults := []uint32{66, 77}
	timers := [monster.MaxConditionalTimers]monster.ConditionalSkill{
		{SkillID: 77, ConditionType: 1, Data: 60000},
		{SkillID: 88, ConditionType: 1, Data: 1000}, // not carried
		{SkillID: 0, ConditionType: 1, Data: 1000},  // unresolved
	}
	// The first check only arms the carried timer (CheckInterval
	// step 1); the uncarried and unresolved bindings never arm.
	last, armed := armConditionalTimers(defaults, timers,
		[monster.MaxConditionalTimers]int64{}, conditionalProbe{nowMs: 1000, consume: true})
	if !armed || last != [monster.MaxConditionalTimers]int64{1000} {
		t.Fatalf("arm = %v, %v; want only slot 0 at 1000", last, armed)
	}
	// Not due before a full interval; due at it.
	if _, _, due := conditionalTimerDue(defaults, timers, last, conditionalProbe{nowMs: 60999}); due {
		t.Fatal("timer due before its interval")
	}
	skill, slot, due := conditionalTimerDue(defaults, timers, last, conditionalProbe{nowMs: 61000})
	if !due || skill != 77 || slot != 0 {
		t.Fatalf("due at 61000 = %d, %d, %v; want 77, 0, true", skill, slot, due)
	}
	// Firing stores the fire time (the selection's writer does),
	// so the timer is quiet until one interval later and repeats.
	last[slot] = 61000
	if _, _, due := conditionalTimerDue(defaults, timers, last, conditionalProbe{nowMs: 61000}); due {
		t.Fatal("timer fired twice at one time")
	}
	if skill, _, due := conditionalTimerDue(defaults, timers, last, conditionalProbe{nowMs: 121000}); !due || skill != 77 {
		t.Fatalf("repeat at 121000 = %d, %v; want 77 again", skill, due)
	}
	// A step's recorded fire masks instead of firing again: the
	// arm pass leaves its slot, the due pass reads from it.
	marks := &conditionalTimerMarks{fired: [monster.MaxConditionalTimers]int64{121000}}
	stored := [monster.MaxConditionalTimers]int64{}
	if _, armedAgain := armConditionalTimers(defaults, timers, stored, conditionalProbe{nowMs: 121000, timers: marks}); armedAgain {
		t.Fatal("recorded fire re-armed inside its step")
	}
	if _, _, due := conditionalTimerDue(defaults, timers, stored, conditionalProbe{nowMs: 121000, timers: marks}); due {
		t.Fatal("recorded fire fired again inside its step")
	}
	if skill, slot, due := conditionalTimerDue(defaults, timers, stored, conditionalProbe{nowMs: 181000, timers: marks}); !due || skill != 77 || slot != 0 {
		t.Fatalf("due from the mark = %d, %d, %v; want 77, 0, true", skill, slot, due)
	}
}

/*
================
TestConditionalTimerNestNeverFiresUnresolved

The lane on a real tactics' bindings (#5697 slice 3): Seth's
three timers are all unresolved in v1.150 (SkillID 0), so the
nest keeps its health lane and gains no timer fire and no timer
state. The commit lands a recorded fire only when the binding
still names the skill.
================
*/
func TestConditionalTimerNestNeverFiresUnresolved(t *testing.T) {
	s := damageTestState()
	m := firstDamageTestMonster(t, s, "timerlane")
	s.mu.Lock()
	pop := s.populationForObject("timerlane", m.Gid)
	m.Ref.DefaultSkillIDs = [10]uint32{66}
	m.Nest = monster.NestRow{
		Controls:       monster.TacticsControls{ID: 38690},
		HasControls:    true,
		RetailEvidence: true,
	}
	m.Nest.ConditionalSkills[0] = monster.ConditionalSkill{SkillID: 66, ConditionType: 0, Data: 100}
	pop.instances.set(m.Gid, m)
	s.mu.Unlock()
	// The health entry fires; the unresolved timers arm nothing.
	if skill, ok := s.SelectConditionalSkill("timerlane", m.Gid, 1000); !ok || skill != 66 {
		t.Fatalf("probe 1 = %d, %v; want the health entry", skill, ok)
	}
	if got := timerLastFor(s, "timerlane", m.Gid); got != [monster.MaxConditionalTimers]int64{} {
		t.Fatalf("timer state = %v, want none", got)
	}
	// Far past every published interval, the lane stays silent.
	if _, ok := s.SelectConditionalSkill("timerlane", m.Gid, 1000000000); ok {
		t.Fatal("an unresolved timer binding fired")
	}
	// The commit refuses a skill the binding does not name, and
	// lands against the binding's own published row.
	s.consumeConditionalTimer("timerlane", m.Gid, 77, 0, 5000)
	if got := timerLastFor(s, "timerlane", m.Gid); got != [monster.MaxConditionalTimers]int64{} {
		t.Fatalf("refused commit changed the timer state: %v", got)
	}
	s.consumeConditionalTimer("timerlane", m.Gid, 0, 0, 5000)
	if got := timerLastFor(s, "timerlane", m.Gid); got != [monster.MaxConditionalTimers]int64{5000} {
		t.Fatalf("committed fire = %v, want slot 0 at 5000", got)
	}
}

// timerLastFor reads one actor's stored timer record (the lane's
// state is storage-owned, so it never rides the detached row).
func timerLastFor(s *MonsterState, division string, gid uint32) [monster.MaxConditionalTimers]int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.populationForObject(division, gid).instances.timerLast(gid)
}

func TestSelfEffectAndConsumedConditionCannotBeArchived(t *testing.T) {
	owner := NewMonsterState(monster.Template{})
	if err := owner.EnableDormantStorage(); err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	storage := newMonsterStorage(nil)
	storage.archive = owner.archive
	for _, row := range []monster.Instance{
		{Gid: 1, ConditionalUsed: 1},
		{Gid: 2, SelfEffects: monster.SelfEffects{{Token: 1}}},
	} {
		storage.set(row.Gid, row)
		storage.freeze(row.Gid)
		if _, ok := storage.hotRow(row.Gid); !ok {
			t.Fatal("mutable lifetime lost to archive")
		}
		storage.remove(row.Gid)
	}
	storage.set(3, monster.Instance{Gid: 3})
	storage.setTimerLast(3, [monster.MaxConditionalTimers]int64{5000})
	storage.freeze(3)
	if _, ok := storage.hotRow(3); !ok {
		t.Fatal("armed timer lost to archive")
	}
	storage.remove(3)
	if len(storage.selfEffects) != 0 {
		t.Fatal("removed actor effect retained")
	}
	if len(storage.conditionalTimers) != 0 {
		t.Fatal("removed actor timer retained")
	}
}

/*
================
TestStackingEffectStepsAndRetiresOnlyWithItsMonster

An event's persistent stepped buff (the Roc's enrage): it takes a slot no
conditional entry owns, counts one step when it lands and one more each
full period, never expires on the clock, refuses a second copy, and
retires when its monster dies.
================
*/
func TestStackingEffectStepsAndRetiresOnlyWithItsMonster(t *testing.T) {
	s := damageTestState()
	m := firstDamageTestMonster(t, s, "stacking")
	s.mu.Lock()
	pop := s.populationForObject("stacking", m.Gid)
	m.Nest.ConditionalSkills[0] = monster.ConditionalSkill{SkillID: 11, Data: 100}
	pop.instances.set(m.Gid, m)
	s.mu.Unlock()
	const period = 600000
	enrage := monster.SelfEffect{SkillID: 31102, Token: 70, Tag: 0x6d6f6d, First: period, Second: 10, StartedAtMs: 1000}
	if !s.InstallMonsterStackingEffect("stacking", m.Gid, enrage, 1000) {
		t.Fatal("install")
	}
	live, _ := s.Get("stacking", m.Gid)
	if live.SelfEffects[0].Token != 0 || live.SelfEffects[1].Token != 70 || live.SelfEffects[1].Steps != 1 {
		t.Fatalf("slot or first step: %+v", live.SelfEffects)
	}
	again := enrage
	again.Token = 71
	if s.InstallMonsterStackingEffect("stacking", m.Gid, again, 2000) {
		t.Fatal("a second copy installed")
	}
	for _, tc := range []struct {
		at    int64
		steps uint32
	}{{1000 + period - 1, 1}, {1000 + period, 2}, {1000 + 5*period, 6}} {
		s.AdvanceMonsterStackingEffects(tc.at)
		if live, _ = s.Get("stacking", m.Gid); live.SelfEffects[1].Steps != tc.steps {
			t.Fatalf("at %d: %d steps, want %d", tc.at, live.SelfEffects[1].Steps, tc.steps)
		}
		if rows := s.RetireMonsterSelfEffects(tc.at); len(rows) != 0 {
			t.Fatalf("at %d: retired on the clock %v", tc.at, rows)
		}
	}
	s.ApplyDamage("stacking", m.Gid, 1000000)
	if rows := s.RetireMonsterSelfEffects(1000 + 5*period); len(rows) != 1 || rows[0].Tokens[0] != 70 {
		t.Fatalf("death cleanup %v", rows)
	}
}

/*
================
TestTimedSelfEffectTakesAFreeSlotEachTime

A boss's timed self effect needs no spent health entry: it installs, is
refused while its group is carried, and comes again once it has ended. A
skill that waits for health, or one the monster does not carry, is refused.
An effect of no group stands beside itself.
================
*/
func TestTimedSelfEffectTakesAFreeSlotEachTime(t *testing.T) {
	const timed, foreign, untimed, ungrouped = 34681, 35437, 22, 10461
	const group = 202
	s := damageTestState()
	m := firstDamageTestMonster(t, s, "timed-self")
	s.mu.Lock()
	m.Ref.DefaultSkillIDs = [10]uint32{untimed, timed, ungrouped}
	m.Nest.ConditionalSkills[0] = monster.ConditionalSkill{SkillID: untimed, Data: 50}
	s.populationForObject("timed-self", m.Gid).instances.set(m.Gid, m)
	s.mu.Unlock()
	install := func(skill, token uint32, now int64) bool {
		e := monster.SelfEffect{SkillID: skill, Token: token, Tag: 0x647275, First: 30, StartedAtMs: now, UntilMs: now + 30000, Overlap: group}
		if skill == ungrouped {
			e.Overlap = 0
		}
		return s.InstallMonsterSelfEffect("timed-self", m.Gid, e, now)
	}
	if install(foreign, 1, 1000) || install(untimed, 2, 1000) {
		t.Fatal("a skill not carried, or one that waits for health, installed")
	}
	if !install(timed, 3, 1000) || install(timed, 4, 2000) {
		t.Fatal("the timed effect must install once while it lasts")
	}
	live, _ := s.Get("timed-self", m.Gid)
	if live.SelfEffects[0].Token != 0 || live.SelfEffects[1].Token != 3 {
		t.Fatalf("slots = %+v, want the one no health entry owns", live.SelfEffects)
	}
	if rows := s.RetireMonsterSelfEffects(31001); len(rows) != 1 || rows[0].Tokens[0] != 3 {
		t.Fatalf("expiry = %+v", rows)
	}
	if !install(timed, 5, 61000) {
		t.Fatal("the effect did not come a second time")
	}
	if !install(ungrouped, 6, 61000) || !install(ungrouped, 7, 62000) {
		t.Fatal("an effect of no group did not stand beside itself")
	}
}
