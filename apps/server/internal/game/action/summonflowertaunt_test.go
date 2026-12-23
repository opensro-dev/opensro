/*
===========================================================================

summonflowertaunt_test.go - the Magic POP taunt flower draws monsters

A planted Evil Scented Flower turns the monsters around it onto itself on
its field's puls, and is then a target only those monster fights reach.
The other flowers stay untouchable scenery.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// tauntTestTickMs delays a field scan by one world tick.
	tauntTestTickMs     = 100
	tauntTestSlot       = 23
	tauntTestPlacedAtMs = 1000
	// tauntTestAggression is the shipped row's tant flat amount.
	tauntTestAggression = 1000
	// tauntTestPulseMs is the shipped row's puls.
	tauntTestPulseMs = 2000
	// tauntTestHit is one monster hit's damage on the flower.
	tauntTestHit = 500
	// tauntTestFlowerHP is the kind's characterdata HP.
	tauntTestFlowerHP = 100000
	// tauntTestFlowerOffset places the flower 10 m from monster b, so the
	// strike needs a chase.
	tauntTestFlowerOffset = 100
	// tauntTestStructureTID4 is a structure's TypeID4 (1/2/1/8).
	tauntTestStructureTID4 = 8
	// tauntTestLifetimeMs is the flower's ten minutes.
	tauntTestLifetimeMs = 600000
	// tauntTestFlowerDefense and tauntTestFlowerRadius are the kind's
	// characterdata defence (both kinds) and body radius.
	tauntTestFlowerDefense = 999999
	tauntTestFlowerRadius  = 4
)

/*
================
tauntFlowerSkillRow

SKILL_SUMMON_FLOWER_01 as the loader projects it: a monster field with a
2 s puls and a tant of 1000.
================
*/
func tauntFlowerSkillRow() enterworld.SkillRow {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, tauntTestPulseMs)
	skill.TimedEffect.FieldTaunt = tauntTestAggression
	return skill
}

/*
================
plantTestTauntFlower

Place the taunt structure beside a monster through the item-use path.
================
*/
func plantTestTauntFlower(t *testing.T) (*Runtime, *fakeClock, monster.Instance, monster.Instance) {
	t.Helper()
	rt, clock, c, ref := summonFlowerFixtureOf(t, tauntFlowerSkillRow(), summonFlowerTestTaunt, nil)
	body := summonFlowerBody(tauntTestSlot, ref.TypeFlags(), flowerClickPoint(rt, c, 1, 0))
	if result := rt.HandleItemUse(testDivision, c, body); !summonFlowerSuccess(result, tauntTestSlot) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	flower := summonFlowerActor(t, rt, summonFlowerTestTaunt)
	if !flower.TauntScenery() {
		t.Fatalf("the taunt flower is not taunt scenery: %+v", flower)
	}
	return rt, clock, flower, summonFlowerVictim(t, rt)
}

/*
================
TestTauntFlowerDrawsMonstersOntoItself

The flower stands, no taunt lands before its first puls, and from the puls
on the monster beside it holds the flower as its target. The monster may
then strike it and the damage door takes the hit.
================
*/
func TestTauntFlowerDrawsMonstersOntoItself(t *testing.T) {
	rt, clock, flower, victim := plantTestTauntFlower(t)
	fieldPass(rt, clock)
	if mover, _ := rt.Monsters.Mover(testDivision, victim.Gid); mover.TargetGID() == flower.Gid {
		t.Fatal("the taunt landed before the field's first puls")
	}
	for elapsed := int64(enterworld.SkillFieldScanMs); elapsed <= tauntTestPulseMs; elapsed += int64(enterworld.SkillFieldScanMs) {
		fieldPass(rt, clock)
	}
	mover, _ := rt.Monsters.Mover(testDivision, victim.Gid)
	if mover.TargetGID() != flower.Gid {
		t.Fatalf("the monster targets %d, want the flower %d", mover.TargetGID(), flower.Gid)
	}
	victim, _ = rt.Monsters.Get(testDivision, victim.Gid)
	if _, admitted := rt.monsterFightAdmitted(testDivision, victim, flower.Gid); !admitted {
		t.Fatal("the drawn monster may not strike the flower")
	}
	// A monster already fighting someone switches only to an eligible
	// opponent (target policy 2), so the flower must resolve as one.
	if candidate, ok := rt.tauntFlowerOpponentCandidate(testDivision, victim, flower.Gid, simulation.Spawn{RegionID: flower.Spawn.RegionID, X: flower.Spawn.X, Y: flower.Spawn.Y, Z: flower.Spawn.Z}, clock.NowMs()); !ok || !candidate.Eligible {
		t.Fatalf("the flower is no eligible opponent: %+v", candidate)
	}
	plan := []simulation.MonsterDamagePlan{{GID: flower.Gid, ExpectedHP: flower.CurrentHP, Damage: tauntTestHit}}
	hit := rt.Monsters.ApplyDamageSequence(testDivision, flower.Gid, flower.CurrentHP, plan)
	after, _ := rt.Monsters.Get(testDivision, flower.Gid)
	if len(hit) != 1 || after.CurrentHP != flower.CurrentHP-tauntTestHit {
		t.Fatalf("the hit on the flower: %+v, HP %d -> %d", hit, flower.CurrentHP, after.CurrentHP)
	}
}

/*
================
TestLateScanDoesNotSkipTaunt

A scan just before the pulse and the next scan one tick late must
still turn the monster on the flower.
================
*/
func TestLateScanDoesNotSkipTaunt(t *testing.T) {
	rt, clock, flower, victim := plantTestTauntFlower(t)
	clock.Advance((tauntTestPulseMs - tauntTestTickMs) * time.Millisecond)
	rt.AdvanceSkillObjects(clock.NowMs(), nil)
	if mover, _ := rt.Monsters.Mover(testDivision, victim.Gid); mover.TargetGID() == flower.Gid {
		t.Fatal("taunt fired early")
	}
	clock.Advance(tauntTestTickMs * time.Millisecond)
	fieldPass(rt, clock)
	if mover, _ := rt.Monsters.Mover(testDivision, victim.Gid); mover.TargetGID() != flower.Gid {
		t.Fatal("the delayed field scan skipped a taunt pulse")
	}
}

/*
================
TestOtherFlowersStayUntouchable

A flower that taunts nothing is still scenery: no monster fight reaches it
and the damage door refuses it.
================
*/
func TestOtherFlowersStayUntouchable(t *testing.T) {
	rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectMonster, tauntTestPulseMs))
	body := summonFlowerBody(tauntTestSlot, ref.TypeFlags(), flowerClickPoint(rt, c, 1, 0))
	if result := rt.HandleItemUse(testDivision, c, body); !summonFlowerSuccess(result, tauntTestSlot) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	flower := summonFlowerActor(t, rt, summonFlowerTestKind)
	if flower.TauntScenery() {
		t.Fatal("the slow flower counts as taunt scenery")
	}
	victim := summonFlowerVictim(t, rt)
	if _, admitted := rt.monsterFightAdmitted(testDivision, victim, flower.Gid); admitted {
		t.Fatal("a monster may strike the slow flower")
	}
	if _, ok := rt.tauntFlowerOpponentCandidate(testDivision, victim, flower.Gid, simulation.Spawn{RegionID: flower.Spawn.RegionID, X: flower.Spawn.X, Y: flower.Spawn.Y, Z: flower.Spawn.Z}, 0); ok {
		t.Fatal("the slow flower resolves as an opponent")
	}
	plan := []simulation.MonsterDamagePlan{{GID: flower.Gid, ExpectedHP: flower.CurrentHP, Damage: tauntTestHit}}
	if hit := rt.Monsters.ApplyDamageSequence(testDivision, flower.Gid, flower.CurrentHP, plan); len(hit) != 0 {
		t.Fatalf("the damage door struck the slow flower: %+v", hit)
	}
}

/*
================
TestTauntPulseDue

The taunt lands on the first scan to reach each puls boundary, never twice
for one boundary and never before the first.
================
*/
func TestTauntPulseDue(t *testing.T) {
	for _, tc := range []struct {
		previous, now, pulse int64
		want                 bool
	}{
		{0, 300, tauntTestPulseMs, false},
		{1500, 1800, tauntTestPulseMs, false},
		{1800, 2100, tauntTestPulseMs, true},
		{2100, 2400, tauntTestPulseMs, false},
		{3900, 4200, tauntTestPulseMs, true},
		{1900, 2300, tauntTestPulseMs, true},
		{1900, 6100, tauntTestPulseMs, true},
		{6100, 6400, tauntTestPulseMs, false},
		{1800, 2100, 0, false},
		{0, -1, tauntTestPulseMs, false},
	} {
		previous, now := tauntTestPlacedAtMs+tc.previous, tauntTestPlacedAtMs+tc.now
		if got := tauntPulseDue(tauntTestPlacedAtMs, previous, now, tc.pulse); got != tc.want {
			t.Errorf("scan %d to %d puls %d: due %v, want %v", tc.previous, tc.now, tc.pulse, got, tc.want)
		}
	}
}

/*
================
TestTauntedMonsterStrikesTheFlower

Through the real monster leg: a monster the flower taunted once chases it
across 10 m, strikes it, and is still fighting it when the phase ends,
instead of taking it for a lost target and walking home. The flower must
still stand: a missing flower also reads as less HP.
================
*/
func TestTauntedMonsterStrikesTheFlower(t *testing.T) {
	flowerRef := monster.MonsterRef{RefObjID: 900, Codename: monster.SummonFlowerTauntKind, Name: monster.SummonFlowerTauntKind,
		TidWord: regularMonsterTID, TypeID4: tauntTestStructureTID4, Level: 1, MaxHP: tauntTestFlowerHP,
		CombatPinned: true, PhysicalDefense: tauntTestFlowerDefense, MagicalDefense: tauntTestFlowerDefense,
		ScaleDenom: 100, BodyRadius: tauntTestFlowerRadius}
	f := newTemptationFightIn(t, summonFlowerTestRegion, 0, nil, flowerRef)
	lease, _ := f.rt.Monsters.ObjectPopulation(testDivision, f.b.Gid)
	at := simulation.Spawn{RegionID: f.b.Spawn.RegionID, X: f.b.Spawn.X + tauntTestFlowerOffset, Y: f.b.Spawn.Y, Z: f.b.Spawn.Z}
	flowerGID, spawned := f.rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
		Division: testDivision, Population: lease, Codename: monster.SummonFlowerTauntKind, Position: at,
		FixedPosition: true, NowMs: f.clock.NowMs(), LifetimeMs: tauntTestLifetimeMs,
		BodyStatus: summonFlowerBodyStatus, Inert: true,
	})
	if !spawned {
		t.Fatal("the flower did not spawn")
	}
	f.rt.commitAggression(testDivision, f.b.Gid,
		simulation.HostilityEvent{Attacker: flowerGID, Aggression: tauntTestAggression}, f.clock.NowMs())
	f.run(func() bool { return false })
	flower, standing := f.rt.Monsters.Get(testDivision, flowerGID)
	if !standing || flower.CurrentHP == 0 {
		t.Fatal("the flower left the world during the fight")
	}
	mover, _ := f.rt.Monsters.Mover(testDivision, f.b.Gid)
	if flower.CurrentHP == tauntTestFlowerHP {
		t.Fatalf("the taunted monster never struck the flower (its target %d, mode %v)", mover.TargetGID(), mover.Mode())
	}
	if mover.TargetGID() != flowerGID {
		t.Fatalf("the monster dropped the flower for %d, mode %v", mover.TargetGID(), mover.Mode())
	}
}
