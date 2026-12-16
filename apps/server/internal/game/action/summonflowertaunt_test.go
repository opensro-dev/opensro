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

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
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
TestTauntFlowerDrawsMonstersOntoItself

The flower stands, no taunt lands before its first puls, and from the puls
on the monster beside it holds the flower as its target. The monster may
then strike it and the damage door takes the hit.
================
*/
func TestTauntFlowerDrawsMonstersOntoItself(t *testing.T) {
	rt, clock, c, ref := summonFlowerFixtureOf(t, tauntFlowerSkillRow(), summonFlowerTestTaunt, nil)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 1, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	flower := summonFlowerActor(t, rt, summonFlowerTestTaunt)
	if !flower.TauntScenery() {
		t.Fatalf("the taunt flower is not taunt scenery: %+v", flower)
	}
	victim := summonFlowerVictim(t, rt)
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
TestOtherFlowersStayUntouchable

A flower that taunts nothing is still scenery: no monster fight reaches it
and the damage door refuses it.
================
*/
func TestOtherFlowersStayUntouchable(t *testing.T) {
	rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectMonster, tauntTestPulseMs))
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 1, 0))); !summonFlowerSuccess(result, 23) {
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
	const scan, created = 300, 1000
	for _, tc := range []struct {
		now, pulse int64
		want       bool
	}{
		{created + 300, tauntTestPulseMs, false},
		{created + 1800, tauntTestPulseMs, false},
		{created + 2100, tauntTestPulseMs, true},
		{created + 2400, tauntTestPulseMs, false},
		{created + 4200, tauntTestPulseMs, true},
		{created + 2100, 0, false},
		{created - 1, tauntTestPulseMs, false},
	} {
		if got := tauntPulseDue(created, tc.now, scan, tc.pulse); got != tc.want {
			t.Errorf("now %d puls %d: due %v, want %v", tc.now, tc.pulse, got, tc.want)
		}
	}
}

/*
================
TestTauntedMonsterStrikesTheFlower

Through the real monster leg: a monster the flower taunted chases it
across 10 m and strikes it, and the hit lands on the flower's HP.
================
*/
func TestTauntedMonsterStrikesTheFlower(t *testing.T) {
	flowerRef := monster.MonsterRef{RefObjID: 900, Codename: monster.SummonFlowerTauntKind, Name: monster.SummonFlowerTauntKind,
		TidWord: regularMonsterTID, TypeID4: tauntTestStructureTID4, Level: 1, MaxHP: tauntTestFlowerHP}
	f := newTemptationFightOf(t, 0, nil, flowerRef)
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
	struck := f.run(func() bool {
		flower, _ := f.rt.Monsters.Get(testDivision, flowerGID)
		return flower.CurrentHP < tauntTestFlowerHP
	})
	if !struck {
		mover, _ := f.rt.Monsters.Mover(testDivision, f.b.Gid)
		t.Fatalf("the taunted monster never struck the flower (its target %d, mode %v)", mover.TargetGID(), mover.Mode())
	}
}
