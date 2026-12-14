/*
===========================================================================

treasure_test.go - the Treasure Rush chests in the population

Port-only, custom (SRO_SERVER_MISSIONS). A chest stands at its exact
point; every hit takes exactly one HP whatever its damage, several hits
in one sequence one each, and no status (stun, burn) ever lands; the
final hit is fatal once and a later hit is refused; a removal is silent
and refuses a corpse, so a destruction that landed first stays one. A
reference that is not a chest is refused.

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	treasureTestDivision = "treasure"
	treasureTestModel    = 1933
	treasureTestPlayer   = 0x0010_0001
	treasureTestHP       = 5
)

/*
================
treasureTestState

A population with the three chests built over one model row.
================
*/
func treasureTestState(t *testing.T) (*MonsterState, instance.Lease) {
	t.Helper()
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		treasureTestModel: {RefObjID: treasureTestModel, Codename: "MOB_EVENT_PANDORA", TidWord: 0xc6, MaxHP: 54, BodyRadius: 6},
	}, nil)
	var specs []monster.TreasureChestSpec
	for _, rarity := range monster.TreasureRarities {
		specs = append(specs, monster.TreasureChestSpec{Rarity: rarity, Name: rarity.Label() + " Treasure Chest",
			MaxHP: treasureTestHP, Model: "MOB_EVENT_PANDORA", ModelScale: 1})
	}
	built, err := monster.AppendTreasureChests(template, specs)
	if err != nil {
		t.Fatal(err)
	}
	state := NewMonsterState(built)
	state.SetRandomSource(func() float64 { return 0.5 })
	state.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	state.SetAbnormalContext(testAbnormalContext{})
	state.StartDivision(treasureTestDivision)
	lease, ok := state.PopulationLease(treasureTestDivision, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatal("the default population is absent")
	}
	return state, lease
}

/*
================
spawnTreasureForTest
================
*/
func spawnTreasureForTest(t *testing.T, state *MonsterState, lease instance.Lease, rarity monster.TreasureRarity) uint32 {
	t.Helper()
	gid, ok := state.SpawnTreasure(TreasureSpawn{Division: treasureTestDivision, Population: lease,
		RefObjID: monster.TreasureChestRefID(rarity), At: Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}, NowMs: 10000})
	if !ok {
		t.Fatal("the chest spawn was refused")
	}
	return gid
}

/*
================
TestTreasureTakesOneDamagePerHitAndNoStatus
================
*/
func TestTreasureTakesOneDamagePerHitAndNoStatus(t *testing.T) {
	state, lease := treasureTestState(t)
	gid := spawnTreasureForTest(t, state, lease, monster.TreasureGolden)
	chest, ok := state.Get(treasureTestDivision, gid)
	if !ok || chest.CurrentHP != treasureTestHP || chest.Spawn.X != 1000 || !chest.Ref.Scripted() {
		t.Fatalf("spawned chest = %+v", chest)
	}
	stun := abnormal.Record{Status: abnormal.Stun, Grade: 3, DurationMs: 3000, SourceGID: treasureTestPlayer, SourceName: "p"}
	burn := abnormal.Record{Status: abnormal.Burn, Level: 30, DurationMs: 30 * 750, Rate24: 100, Scale20: 1,
		SourceGID: treasureTestPlayer, SourceName: "p"}
	hit := applyRecords(t, state, treasureTestDivision, gid, treasureTestPlayer, 99999, stun, burn)
	if hit.Applied != 1 || hit.CurrentHP != treasureTestHP-1 || hit.Instance.Abnormal != nil || hit.Instance.AbnormalMask() != 0 {
		t.Fatalf("a 99999 hit with a stun and a burn = applied %d, HP %d, statuses %+v", hit.Applied, hit.CurrentHP, hit.Instance.Abnormal)
	}
	if plan, planned := state.PlanAbnormalUpdate(treasureTestDivision, gid, 14000); planned && len(plan.Effects.Hits) != 0 {
		t.Fatal("a burn ticks on the chest")
	}
	multi := state.ApplyDamageSequence(treasureTestDivision, gid, hit.CurrentHP, []MonsterDamagePlan{
		{GID: gid, CreditGID: treasureTestPlayer, Damage: 500}, {GID: gid, CreditGID: treasureTestPlayer, Damage: 500},
	})
	if len(multi) != 2 || multi[1].CurrentHP != treasureTestHP-3 {
		t.Fatalf("a two-hit sequence = %+v", multi)
	}
	fatal := state.ApplyDamageSequence(treasureTestDivision, gid, treasureTestHP-3, []MonsterDamagePlan{
		{GID: gid, CreditGID: treasureTestPlayer, Damage: 7}, {GID: gid, CreditGID: treasureTestPlayer, Damage: 7},
	})
	if len(fatal) != 2 || fatal[0].Fatal || !fatal[1].Fatal {
		t.Fatalf("the last two hits = %+v", fatal)
	}
	if again := state.ApplyDamageSequence(treasureTestDivision, gid, 0, []MonsterDamagePlan{{GID: gid, Damage: 1}}); again != nil {
		t.Fatal("a hit on the destroyed chest landed")
	}
	if fate := state.TreasureFate(treasureTestDivision, gid); !fate.Destroyed || fate.Removed || fate.EndedAtMs == 0 {
		t.Fatalf("fate = %+v", fate)
	}
}

/*
================
TestTreasureRemovalIsSilentAndRefusesACorpse
================
*/
func TestTreasureRemovalIsSilentAndRefusesACorpse(t *testing.T) {
	state, lease := treasureTestState(t)
	gid := spawnTreasureForTest(t, state, lease, monster.TreasureBronze)
	if fate := state.TreasureFate(treasureTestDivision, gid); !fate.Alive {
		t.Fatalf("a standing chest's fate = %+v", fate)
	}
	if state.RemoveTreasure("other-division", gid) {
		t.Fatal("another division removed the chest")
	}
	if !state.RemoveTreasure(treasureTestDivision, gid) {
		t.Fatal("a standing chest was not removed")
	}
	if _, ok := state.Get(treasureTestDivision, gid); ok {
		t.Fatal("the removed chest is still in the population")
	}
	if fate := state.TreasureFate(treasureTestDivision, gid); !fate.Removed || fate.Destroyed {
		t.Fatalf("fate after a removal = %+v", fate)
	}
	dead := spawnTreasureForTest(t, state, lease, monster.TreasureSilver)
	if r := state.ApplyDamageSequence(treasureTestDivision, dead, treasureTestHP, []MonsterDamagePlan{
		{GID: dead, Damage: 1}, {GID: dead, Damage: 1}, {GID: dead, Damage: 1}, {GID: dead, Damage: 1}, {GID: dead, Damage: 1},
	}); len(r) != 5 || !r[4].Fatal {
		t.Fatal("five hits did not destroy the chest")
	}
	if state.RemoveTreasure(treasureTestDivision, dead) {
		t.Fatal("an expiry removed a chest whose destruction landed first")
	}
	if fate := state.TreasureFate(treasureTestDivision, dead); !fate.Destroyed || fate.Removed {
		t.Fatalf("fate after destruction then removal = %+v", fate)
	}
	state.ForgetTreasure(treasureTestDivision, dead)
	if fate := state.TreasureFate(treasureTestDivision, dead); fate.Known {
		t.Fatal("a forgotten chest still has a fate")
	}
}

/*
================
TestTreasureSpawnRefusesAnOrdinaryReference
================
*/
func TestTreasureSpawnRefusesAnOrdinaryReference(t *testing.T) {
	state, lease := treasureTestState(t)
	if _, ok := state.SpawnTreasure(TreasureSpawn{Division: treasureTestDivision, Population: lease, RefObjID: treasureTestModel,
		At: Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}, NowMs: 10000}); ok {
		t.Fatal("a native reference was placed as a chest")
	}
	look, ok := state.TreasureLook(monster.TreasureChestRefID(monster.TreasureSilver))
	if !ok || look.ModelRefObjID != treasureTestModel || look.ModelScale != 1 {
		t.Fatalf("silver look = %+v, %v", look, ok)
	}
	if _, ok := state.TreasureLook(treasureTestModel); ok {
		t.Fatal("a native reference has a chest look")
	}
}
