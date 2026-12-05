/*
===========================================================================

playerdeferred_test.go - the player's deferred vital latch, end to end

A mask-transformed player casts the one shipped deferred-vital carrier;
the swing's end takes the queued self-hit and the HP recovery latch
stays down for the instruction's duration, which the natural recovery
pulse honours per gauge (playerdeferred.go, naturalrecovery.go). The
monster twin's evidence is monsterdeferred_recovery_test.go.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
==================
stampMaskDeferred

Hang a deferred-vital block on the mask monster's installed strike
skill, the way maskFixture installs the row itself.
==================
*/
func stampMaskDeferred(t *testing.T, rt *Runtime, vital enterworld.SkillDeferredVital) {
	t.Helper()
	source, ok := rt.deps.(*enterworld.Deps).Skills.(codenameSkills)
	if !ok {
		t.Fatalf("skill source %T", rt.deps.(*enterworld.Deps).Skills)
	}
	row, ok := source.staticSkillSource[maskMonsterSkill]
	if !ok {
		t.Fatalf("mask skill %d missing", maskMonsterSkill)
	}
	row.DeferredVital = vital
	source.staticSkillSource[maskMonsterSkill] = row
}

/*
==================
stampBasicDeferred

Hang a deferred-vital block on the combat fixture's basic skill.
==================
*/
func stampBasicDeferred(t *testing.T, rt *Runtime, vital enterworld.SkillDeferredVital) {
	t.Helper()
	skills, ok := rt.deps.SkillData().(staticSkillSource)
	if !ok {
		t.Fatalf("skill source %T", rt.deps.SkillData())
	}
	row, ok := skills[2]
	if !ok {
		t.Fatal("basic skill missing")
	}
	row.DeferredVital = vital
	skills[2] = row
	rt.deps.(*enterworld.Deps).Skills = skills
}

/*
==================
TestPlayerDeferredLatchBlocksRecovery

The production three beats directly: a 50% self-hit lands at the swing,
the HP latch takes HP recovery down for the duration while MP recovers
untouched, and HP recovery resumes once the duration has run.
==================
*/
func TestPlayerDeferredLatchBlocksRecovery(t *testing.T) {
	c := testCharacter()
	rt, clock := newTestRuntime(c, testItems())
	maxHP, maxMP := enterworld.DerivedMaxHP(c), enterworld.DerivedMaxMP(c)
	c.CurrentHP = testInt64(maxHP / 2)
	c.CurrentMP = testInt64(maxMP / 2)
	rt.BindRecoverySession(testDivision, c, 1)
	start := clock.NowMs()

	rt.advanceNaturalRecovery(start + 4000)
	hpPulse, mpPulse := enterworld.CurrentHP(c), enterworld.CurrentMP(c)
	if hpPulse <= maxHP/2 || mpPulse <= maxMP/2 {
		t.Fatalf("baseline pulse did not recover: HP %d MP %d", hpPulse, mpPulse)
	}

	skill := enterworld.SkillRow{ID: 3032}
	skill.DeferredVital = enterworld.SkillDeferredVital{Present: true, DurationMs: 60000, Percent: 50}
	application := rt.beginPlayerDeferred(testDivision, c, skill, start+4000)
	if application == nil {
		t.Fatal("the carrier skill began no deferred application")
	}
	committed := rt.deps.UpdateDeferred(c, "test-player-deferred", func() bool {
		application.applyInDoor(c)
		return true
	})
	if !committed {
		t.Fatal("the deferred application door refused")
	}
	application.commitLatch()
	hpHit := hpPulse - hpPulse*50/100
	if got := enterworld.CurrentHP(c); got != hpHit {
		t.Fatalf("the self-hit left HP %d, want %d", got, hpHit)
	}

	rt.advanceNaturalRecovery(start + 8000)
	if got := enterworld.CurrentHP(c); got != hpHit {
		t.Fatalf("recovery ran under the HP latch: HP %d", got)
	}
	if got := enterworld.CurrentMP(c); got <= mpPulse {
		t.Fatalf("the HP latch touched MP recovery: MP %d", got)
	}

	rt.advanceNaturalRecovery(start + 68000)
	if got := enterworld.CurrentHP(c); got <= hpHit {
		t.Fatalf("recovery did not resume after the latch: HP %d", got)
	}
}

/*
==================
TestPlayerDeferredIgnoresPlainSkill

A skill without the block queues nothing, and a nil application is
safe through every beat the settle functions call.
==================
*/
func TestPlayerDeferredIgnoresPlainSkill(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	if got := rt.beginPlayerDeferred(testDivision, c, enterworld.SkillRow{ID: 2}, 0); got != nil {
		t.Fatalf("a plain skill queued an instruction: %+v", got)
	}
	var none *playerDeferredApplication
	none.applyInDoor(c)
	none.commitLatch()
	if pub, pri := none.frames(); len(pub) != 0 || len(pri) != 0 {
		t.Fatal("a nil application published frames")
	}
}

/*
==================
TestMaskBombTakesItsSelfHit

The transformed caster's strike lands on the monster, and the queued
instruction then takes half the caster's current HP from it.
==================
*/
func TestMaskBombTakesItsSelfHit(t *testing.T) {
	rt, _, c, target := maskFixture(t, 1, maskMonsterRef)
	stampMaskDeferred(t, rt, enterworld.SkillDeferredVital{Present: true, DurationMs: 60000, Percent: 50})
	if r := useMask(rt, c); r.Frames[0].Payload[0] != 1 {
		t.Fatalf("mask use refused: %+v", r)
	}
	hp0 := enterworld.CurrentHP(c)
	if hp0 <= 0 {
		t.Fatalf("transformed caster at HP %d", hp0)
	}
	rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: target.Gid}.Encode())
	want := hp0 - hp0*50/100
	if got := enterworld.CurrentHP(c); got != want {
		t.Fatalf("caster HP %d, want %d after the bomb's self-hit", got, want)
	}
}

/*
==================
TestMaskBombFullSelfHitKillsCaster

At full percent the queued hit spends the caster's last HP: the death
settles with nobody credited.
==================
*/
func TestMaskBombFullSelfHitKillsCaster(t *testing.T) {
	rt, _, c, target := maskFixture(t, 1, maskMonsterRef)
	stampMaskDeferred(t, rt, enterworld.SkillDeferredVital{Present: true, DurationMs: 1000, Percent: 100})
	if r := useMask(rt, c); r.Frames[0].Payload[0] != 1 {
		t.Fatalf("mask use refused: %+v", r)
	}
	rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: target.Gid}.Encode())
	if got := enterworld.CurrentHP(c); got != 0 {
		t.Fatalf("the bomb's full self-hit left the caster at HP %d", got)
	}
}

/*
==================
TestPlayerStrikeDeferredSelfHit

The player-target settle runs the same queued instruction: the victim
takes the strike, the attacker takes its queued half.
==================
*/
func TestPlayerStrikeDeferredSelfHit(t *testing.T) {
	rt, _, attacker, victim := newPvpPair(t)
	stampBasicDeferred(t, rt, enterworld.SkillDeferredVital{Present: true, DurationMs: 60000, Percent: 50})
	hp0 := enterworld.CurrentHP(attacker)
	out := rt.HandleTargetInteract(testDivision, attacker,
		wire.BasicAttackEngage{TargetGid: enterworld.ObjectIDForCharacter(victim)}.Encode())
	if _, ok := findFrame(out.Frames, wire.OpSkillCastResult); !ok {
		t.Fatalf("no cast result: %+v (%s)", out.Frames, out.DiagnosticRefusal)
	}
	if got := *victim.CurrentHP; got >= 100 {
		t.Fatalf("victim untouched: HP %d", got)
	}
	want := hp0 - hp0*50/100
	if got := enterworld.CurrentHP(attacker); got != want {
		t.Fatalf("attacker HP %d, want %d after its queued self-hit", got, want)
	}
}
