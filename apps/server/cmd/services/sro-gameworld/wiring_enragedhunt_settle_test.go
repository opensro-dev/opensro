/*
===========================================================================

wiring_enragedhunt_settle_test.go - an Enraged death waits for its settlement

The HP commit marks the unique killed before the settlement asks the
adapter for its rules, and the mission engine may step in between. The
adapter reads such a death as placed until the settlement answered (or
the grace passed), so the engine never ends the slot and drops the
record the settlement still needs; a slot cancelled in that window
keeps the record for the settlement too.

===========================================================================
*/
package main

import (
	"math/rand/v2"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/rewarddraw"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// settleTestBase and settleTestVariant are the base unique and its
	// STR Enraged variant.
	settleTestBase    = 1954
	settleTestVariant = 5002000
	// settleTestHP is the variant's HP, struck in one fatal hit.
	settleTestHP = 3000
	// settleTestRegion is the region the unique stands in.
	settleTestRegion = 0x60a8
	// settleTestKey is the event's key for the unique.
	settleTestKey = "73/0"
)

/*
================
enragedSettleFixture

A real MonsterState holding one placed Enraged unique with rewards,
behind the adapter; returns the adapter and the unique's gid.
================
*/
func enragedSettleFixture(t *testing.T, now *int64) (*enragedWorld, uint32) {
	t.Helper()
	base := monster.MonsterRef{RefObjID: settleTestBase, Codename: "MOB_CH_TIGERWOMAN", TidWord: 0xc6, MonsterType: 3,
		MaxHP: 1000, BodyRadius: 6}
	variant := base
	variant.RefObjID, variant.Codename = settleTestVariant, "MOB_CH_TIGERWOMAN_ENRAGED_STR"
	variant.VariantOf, variant.EnragedOf, variant.UniqueBuild, variant.MaxHP = base.Codename, base.RefObjID, monster.UniqueBuildSTR, settleTestHP
	monsters := simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		settleTestBase: base, settleTestVariant: variant,
	}, nil))
	monsters.SetTimeSource(func() time.Time { return time.UnixMilli(*now) })
	monsters.StartDivision(testMissionDivision)
	lease, ok := monsters.PopulationLease(testMissionDivision, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatal("no open world population")
	}
	gid, ok := monsters.SpawnEnraged(simulation.EnragedSpawn{Division: testMissionDivision, Population: lease,
		RefObjID: settleTestVariant, At: simulation.Spawn{RegionID: settleTestRegion, X: 1000, Y: 20, Z: 1000}, NowMs: *now})
	if !ok {
		t.Fatal("the unique was not placed")
	}
	world := &enragedWorld{monsters: monsters, placed: map[enragedKey]uint32{{testMissionDivision, settleTestKey}: gid},
		random: rand.New(rand.NewPCG(1, 2)).IntN}
	world.remember(testMissionDivision, gid, &enragedhunt.Rewards{ReservationMs: 120000, BonusDraws: []int{1},
		BonusLoot: []rewarddraw.Entry{{Codename: "ITEM_STONE", Quantity: 1, Weight: 1}}})
	return world, gid
}

/*
================
killSettleUnique

Strikes the unique's whole HP in one committed hit.
================
*/
func killSettleUnique(t *testing.T, world *enragedWorld, gid uint32) {
	t.Helper()
	plans := []simulation.MonsterDamagePlan{{GID: gid, CreditGID: 1, Damage: settleTestHP}}
	if results := world.monsters.ApplyDamageSequence(testMissionDivision, gid, settleTestHP, plans); len(results) != 1 || !results[0].Fatal {
		t.Fatalf("the fatal hit = %+v", results)
	}
}

/*
================
TestEnragedDeathReadsPlacedUntilSettled

Kill committed, an engine step, then the settlement: the step reads the
unique as placed, the settlement is still answered, and the unique
reads killed, with its ranking, once the settlement ranked it.
================
*/
func TestEnragedDeathReadsPlacedUntilSettled(t *testing.T) {
	now := int64(100_000)
	world, gid := enragedSettleFixture(t, &now)
	killSettleUnique(t, world, gid)
	if fate := world.Fate(testMissionDivision, settleTestKey); fate.State != enragedhunt.FatePlaced {
		t.Fatalf("an unsettled death reads %+v", fate)
	}
	if answer := world.killed(action.EnragedKill{Division: testMissionDivision, Gid: gid, NowMs: now}); !answer.Known {
		t.Fatal("the settlement after the engine step was not answered")
	}
	if fate := world.Fate(testMissionDivision, settleTestKey); fate.State != enragedhunt.FatePlaced {
		t.Fatalf("an answered death not yet ranked reads %+v", fate)
	}
	lines := []string{"1. Rebrax's Party — 42.6%"}
	world.ranked(action.EnragedRanking{Division: testMissionDivision, Gid: gid, Lines: lines})
	fate := world.Fate(testMissionDivision, settleTestKey)
	if fate.State != enragedhunt.FateKilled || len(fate.Ranking) != 1 || fate.Ranking[0] != lines[0] {
		t.Fatalf("a ranked death reads %+v", fate)
	}
}

/*
================
TestEnragedGraceEndsAnUnsettledDeath

A death no settlement answered (no player landed it) still ends the
unique once the grace passes.
================
*/
func TestEnragedGraceEndsAnUnsettledDeath(t *testing.T) {
	now := int64(100_000)
	world, gid := enragedSettleFixture(t, &now)
	killSettleUnique(t, world, gid)
	now += enragedSettleGrace.Milliseconds() - 1
	if fate := world.Fate(testMissionDivision, settleTestKey); fate.State != enragedhunt.FatePlaced {
		t.Fatalf("before the grace: %+v", fate)
	}
	now++
	if fate := world.Fate(testMissionDivision, settleTestKey); fate.State != enragedhunt.FateKilled {
		t.Fatalf("after the grace: %+v", fate)
	}
}

/*
================
TestEnragedCancelKeepsAnUnsettledDeathsRules

A slot cancelled between the kill and the settlement (Remove, then
Forget) leaves the record: the settlement is still answered, once.
================
*/
func TestEnragedCancelKeepsAnUnsettledDeathsRules(t *testing.T) {
	now := int64(100_000)
	world, gid := enragedSettleFixture(t, &now)
	killSettleUnique(t, world, gid)
	world.Remove(testMissionDivision, settleTestKey)
	world.Forget(testMissionDivision, settleTestKey)
	kill := action.EnragedKill{Division: testMissionDivision, Gid: gid, NowMs: now}
	if answer := world.killed(kill); !answer.Known {
		t.Fatal("the settlement after a cancel was not answered")
	}
	world.ranked(action.EnragedRanking{Division: testMissionDivision, Gid: gid})
	if again := world.killed(kill); again.Known {
		t.Fatal("a second question was answered")
	}
	if len(world.rewards) != 0 {
		t.Fatalf("records left after the answer: %d", len(world.rewards))
	}
}
