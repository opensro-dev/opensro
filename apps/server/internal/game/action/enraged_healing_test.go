/*
===========================================================================

enraged_healing_test.go - a party's healing reaches the Enraged ledger

The strike door tells the ledger what an Enraged unique took, the skill
heal lanes what they gave back. The rules are simulation's
(enraged_healing_test.go); this proves the wiring between the two.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// healingTestParty is the key the fighter and its healer share.
	healingTestParty = 7
	// healingTestWound is the part of the fighter's HP one strike takes.
	healingTestWound = 4
)

/*
================
healingFight

A fighter that has struck an Enraged unique, its healer, and an ordinary
monster beside them.
================
*/
type healingFight struct {
	rt               *Runtime
	clock            *fakeClock
	fighter, healer  *enterworld.Character
	unique, ordinary monster.Instance
	maximum          int64
}

/*
================
newHealingFight
================
*/
func newHealingFight(t *testing.T) *healingFight {
	t.Helper()
	rt, clock, fighter, _ := newCombatTestRuntime(t, 100)
	f := &healingFight{rt: rt, clock: clock, fighter: fighter, healer: nearbyCharacter(rt, fighter, 12, "healer", 10)}
	rt.Monsters = coexistMonsters(clock)
	rt.Monsters.SetEnragedEntryResolver(func(string, uint32) uint64 { return healingTestParty })
	lease, ok := rt.Monsters.PopulationLease(testDivision, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatal("no main population")
	}
	gid, ok := rt.Monsters.SpawnEnraged(simulation.EnragedSpawn{Division: testDivision, Population: lease, RefObjID: coexistVariantID,
		At: simulation.Spawn{RegionID: coexistRegion, X: 900, Y: 20, Z: 458}, LeashUnits: 1000, ReturnMs: 1000, ReturnAttempts: 2, NowMs: clock.NowMs()})
	if !ok {
		t.Fatal("the Enraged unique was refused")
	}
	for _, actor := range rt.Monsters.MaterializedInstances(testDivision) {
		if actor.Ref.EnragedOf == 0 {
			f.ordinary = actor
		}
	}
	f.unique, _ = rt.Monsters.Get(testDivision, gid)
	if f.ordinary.Gid == 0 || f.unique.Gid == 0 {
		t.Fatal("a monster is missing")
	}
	f.maximum, _, _, _ = rt.playerKeeperVitals(testDivision, fighter)
	f.fill()
	f.hurt(t, 1)
	return f
}

/*
================
healingFight.fill

The fighter's HP full again by no skill, as potions leave it.
================
*/
func (f *healingFight) fill() { f.fighter.CurrentHP = testInt64(f.maximum) }

/*
================
healingFight.hurt

The fighter's hit on the unique.
================
*/
func (f *healingFight) hurt(t *testing.T, damage uint32) simulation.MonsterDamageResult {
	t.Helper()
	unique, _ := f.rt.Monsters.Get(testDivision, f.unique.Gid)
	results := f.rt.Monsters.ApplyDamageSequence(testDivision, unique.Gid, unique.CurrentHP, []simulation.MonsterDamagePlan{
		{GID: unique.Gid, ExpectedHP: unique.CurrentHP, Damage: damage, CreditGID: enterworld.ObjectIDForCharacter(f.fighter)}})
	if len(results) != 1 {
		t.Fatal("the fighter's hit was refused")
	}
	return results[0]
}

/*
================
healingFight.struckBy

One strike of the monster on the fighter; returns the HP it took.
================
*/
func (f *healingFight) struckBy(t *testing.T, by monster.Instance) int64 {
	t.Helper()
	before := *f.fighter.CurrentHP
	strike := playerStrike{division: testDivision, victim: f.fighter, killer: deathKiller{monster: &by}, now: f.clock.NowMs(), impacts: 1}
	resolve := func(*enterworld.SkillWall) (combat.WallOutcome, error) {
		return combat.WallOutcome{Defender: combat.Result{Damage: uint32(f.maximum / healingTestWound)}}, nil
	}
	roll := func(*enterworld.SkillWall, combat.Result) ([]abnormal.Record, error) { return nil, nil }
	if !f.rt.planPlayerStrike(&strike, resolve, roll) {
		t.Fatal("the strike was refused")
	}
	f.rt.deps.UpdateDeferred(f.fighter, "healing-test-strike", func() bool { f.rt.strikePlayerInDoor(strike); return true })
	return before - *f.fighter.CurrentHP
}

/*
================
healingFight.heal

The healer's skill heal of the whole gauge, through the shared recovery
door and its publication.
================
*/
func (f *healingFight) heal() {
	heal := makeSkillHealingThreat(testDivision, f.healer, f.fighter, enterworld.SkillRow{})
	f.rt.deps.UpdateDeferred(f.fighter, "healing-test-heal", func() bool {
		_, ok := f.rt.applyMeasuredRecovery(testDivision, f.fighter, f.maximum, 0, &heal)
		return ok
	})
	f.rt.publishSkillHealingThreat(heal, f.clock.NowMs())
}

/*
================
TestEnragedHealingReachesTheLedger

A heal of the unique's strike is credited what it restored. After
potions closed the wound, a heal of an ordinary monster's strike is
credited nothing.
================
*/
func TestEnragedHealingReachesTheLedger(t *testing.T) {
	for _, reopened := range []bool{false, true} {
		f := newHealingFight(t)
		took := f.struckBy(t, f.unique)
		want := uint64(took)
		if reopened {
			f.fill()
			f.struckBy(t, f.ordinary)
			want = 0
		}
		f.heal()
		if took <= 0 || *f.fighter.CurrentHP != f.maximum {
			t.Fatalf("the unique took %d, HP %d of %d: the test proves nothing", took, *f.fighter.CurrentHP, f.maximum)
		}
		fatal := f.hurt(t, coexistVariantHP)
		if len(fatal.EnragedLedger) != 1 {
			t.Fatalf("ledger = %+v, want one party", fatal.EnragedLedger)
		}
		tally := fatal.EnragedLedger[0]
		healed := tally.HealedBy[enterworld.ObjectIDForCharacter(f.healer)]
		if tally.Taken != uint64(took) || healed != want {
			t.Fatalf("reopened %v: credited %d of %d taken, want %d of %d", reopened, healed, tally.Taken, want, took)
		}
	}
}
