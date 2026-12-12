/*
===========================================================================

enraged_summons_test.go - an Enraged unique's summons (F40, F40.1)

Port-only, custom (SRO_SERVER_MISSIONS). An Enraged parent summons the
raised child in place of the native one, with the native skill's counts
and grade; a native unique of the same species still summons the native
child. The children leave with their parent at its removal (expiry or
cancellation), silently and only its own; after a kill they stay, as
natively.

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// summonTestRaised is the ordinary child's raised reference.
	summonTestRaised = 5003000
	// summonTestRaisedHP and summonTestCap are the raised row's numbers.
	summonTestRaisedHP = 5000
	summonTestCap      = 90
	// summonTestGrade is the wave's grade (6: the native giant... any
	// non-zero grade the child must keep).
	summonTestGrade = 6
	// summonTestDamage is a tenth of the variant's 3000 HP plus one: the
	// native summon trigger.
	summonTestDamage = 301
	// summonTestOtherDivision is the second division.
	summonTestOtherDivision = "enraged-b"
)

/*
================
enragedSummonState

enragedTestState's species with a native Tiger Girl nest, the ordinary
child's raised row and the native -> raised table, in two divisions.
================
*/
func enragedSummonState(t *testing.T) (*MonsterState, instance.Lease) {
	t.Helper()
	base := monster.MonsterRef{RefObjID: enragedTestBase, Codename: "MOB_CH_TIGERWOMAN", TidWord: 0xc6, MonsterType: 3,
		MaxHP: 1000, WalkSpeed: 8, RunSpeed: 22, BodyRadius: 6}
	variant := base
	variant.RefObjID, variant.Codename, variant.Name = enragedTestVariant, "MOB_CH_TIGERWOMAN_ENRAGED_STR", "[STR] Enraged Tiger Girl"
	variant.VariantOf, variant.EnragedOf, variant.UniqueBuild, variant.MaxHP = base.Codename, base.RefObjID, monster.UniqueBuildSTR, 3000
	child := monster.MonsterRef{RefObjID: enragedTestOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, MaxHP: 54,
		Level: 1, WalkSpeed: 8, RunSpeed: 22, BodyRadius: 2}
	raised := child
	raised.RefObjID, raised.Codename, raised.VariantOf = summonTestRaised, child.Codename+"_ENRAGED_SUMMON", child.Codename
	raised.Level, raised.MaxHP = summonTestCap, summonTestRaisedHP
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		enragedTestBase: base, enragedTestVariant: variant, enragedTestOrdinary: child, summonTestRaised: raised,
	}, []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: enragedTestBase, RegionID: monsterTestRegion, X: 2000, Y: 20, Z: 2000}, MaxCount: 1}})
	template.EnragedSummons = map[uint32]uint32{enragedTestOrdinary: summonTestRaised}
	state := NewMonsterState(template)
	state.SetRandomSource(func() float64 { return 0.5 })
	state.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	for _, division := range []string{enragedTestDivision, summonTestOtherDivision} {
		state.StartDivision(division)
	}
	state.AdvancePopulation(10000)
	lease, ok := state.PopulationLease(enragedTestDivision, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatal("the default population is absent")
	}
	return state, lease
}

/*
================
summonWave

The native wave: two children of the ordinary species at the grade.
================
*/
func summonWave() monster.SummonSkill {
	return monster.SummonSkill{Present: true, HPPercent: 80,
		Entries: [9]monster.SummonEntry{{RefObjID: enragedTestOrdinary, Grade: summonTestGrade, Minimum: 2, Maximum: 2}}}
}

/*
================
summonFrom

Hurts gid past the native trigger and commits the wave; returns the
children it made.
================
*/
func summonFrom(t *testing.T, state *MonsterState, division string, gid uint32) []monster.Instance {
	t.Helper()
	hit, ok := state.ApplyDamage(division, gid, summonTestDamage)
	if !ok {
		t.Fatalf("%d could not be hurt", gid)
	}
	ranges := map[uint32]float64{enragedTestVariant: 100, enragedTestBase: 100}
	children, ok := state.CommitSummon(division, hit.Instance, summonWave(), 10000, 10000, ranges)
	if !ok || len(children) != 2 {
		t.Fatalf("%d summoned %d children (%v)", gid, len(children), ok)
	}
	return children
}

/*
================
enragedInDivision

The STR variant placed at (x, 1000) of division.
================
*/
func enragedInDivision(t *testing.T, state *MonsterState, division string, x float64) uint32 {
	t.Helper()
	lease, ok := state.PopulationLease(division, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatalf("no population in %s", division)
	}
	gid, ok := state.SpawnEnraged(EnragedSpawn{Division: division, Population: lease, RefObjID: enragedTestVariant,
		At: Spawn{RegionID: monsterTestRegion, X: x, Y: 20, Z: 1000}, LeashUnits: enragedTestLeash, ReturnMs: 1000,
		ReturnAttempts: 2, NowMs: 10000})
	if !ok {
		t.Fatalf("no Enraged spawn in %s", division)
	}
	return gid
}

/*
================
TestEnragedParentSummonsTheRaisedChild

The Enraged parent's children are the raised row at the cap, with the
native wave's count and grade and the parent as their summoner; the
native Tiger Girl's children are the native row. A raised child carries
no build lock.
================
*/
func TestEnragedParentSummonsTheRaisedChild(t *testing.T) {
	state, _ := enragedSummonState(t)
	parent := enragedInDivision(t, state, enragedTestDivision, 1000)
	for _, child := range summonFrom(t, state, enragedTestDivision, parent) {
		if child.Ref.RefObjID != summonTestRaised || child.Ref.Level != summonTestCap || child.SummonerGID != parent ||
			child.Rarity() != summonTestGrade || child.Ref.UniqueBuild != monster.UniqueBuildAny || child.Ref.EnragedOf != 0 {
			t.Fatalf("Enraged child = ref %d level %d summoner %d grade %d build %d", child.Ref.RefObjID, child.Ref.Level,
				child.SummonerGID, child.Rarity(), child.Ref.UniqueBuild)
		}
		if child.CurrentHP != child.EffectiveMaxHP() || child.EffectiveMaxHP() <= summonTestRaisedHP {
			t.Fatalf("the grade's multiplier does not apply on the raised row: HP %d of %d", child.CurrentHP, child.EffectiveMaxHP())
		}
	}
	var native monster.Instance
	for _, actor := range state.MaterializedInstances(enragedTestDivision) {
		if actor.Ref.RefObjID == enragedTestBase {
			native = actor
		}
	}
	if native.Gid == 0 {
		t.Fatal("the native Tiger Girl is absent")
	}
	for _, child := range summonFrom(t, state, enragedTestDivision, native.Gid) {
		if child.Ref.RefObjID != enragedTestOrdinary || child.SummonerGID != native.Gid || child.Rarity() != summonTestGrade {
			t.Fatalf("the native unique summoned ref %d grade %d", child.Ref.RefObjID, child.Rarity())
		}
	}
}

/*
================
TestEnragedSummonsLeaveWithTheirParentOnly

Two Enraged parents in one division and one in another, each with its
wave. Removing the first (its expiry or its cancellation) takes its own
children, silently: no corpse, no notice. The second parent's children
and the other division's stay. A removal in the wrong division takes
nothing.
================
*/
func TestEnragedSummonsLeaveWithTheirParentOnly(t *testing.T) {
	state, _ := enragedSummonState(t)
	first := enragedInDivision(t, state, enragedTestDivision, 1000)
	second := enragedInDivision(t, state, enragedTestDivision, 1500)
	other := enragedInDivision(t, state, summonTestOtherDivision, 1000)
	firstChildren := summonFrom(t, state, enragedTestDivision, first)
	secondChildren := summonFrom(t, state, enragedTestDivision, second)
	otherChildren := summonFrom(t, state, summonTestOtherDivision, other)
	if state.RemoveEnraged(summonTestOtherDivision, first) {
		t.Fatal("a removal in the wrong division took the parent")
	}
	state.mu.Lock()
	notices := len(state.division(enragedTestDivision).uniqueNotices)
	state.mu.Unlock()
	if !state.RemoveEnraged(enragedTestDivision, first) {
		t.Fatal("the first parent was not removed")
	}
	for _, child := range firstChildren {
		if _, alive := state.Get(enragedTestDivision, child.Gid); alive {
			t.Fatalf("child %d outlived its parent's removal", child.Gid)
		}
	}
	for _, child := range secondChildren {
		if actor, alive := state.Get(enragedTestDivision, child.Gid); !alive || actor.CurrentHP == 0 {
			t.Fatalf("the other parent's child %d left too", child.Gid)
		}
	}
	for _, child := range otherChildren {
		if _, alive := state.Get(summonTestOtherDivision, child.Gid); !alive {
			t.Fatalf("the other division's child %d left too", child.Gid)
		}
	}
	state.mu.Lock()
	after := len(state.division(enragedTestDivision).uniqueNotices)
	state.mu.Unlock()
	if after != notices {
		t.Fatalf("the silent removal sent %d notices", after-notices)
	}
	if fate := state.EnragedFate(enragedTestDivision, first); !fate.Removed || fate.Killed {
		t.Fatalf("the removed parent's fate %+v", fate)
	}
}

/*
================
TestEnragedSummonsStayAfterTheKill

A parent killed normally keeps the native rule: its children stand on.
================
*/
func TestEnragedSummonsStayAfterTheKill(t *testing.T) {
	state, _ := enragedSummonState(t)
	parent := enragedInDivision(t, state, enragedTestDivision, 1000)
	children := summonFrom(t, state, enragedTestDivision, parent)
	actor, _ := state.Get(enragedTestDivision, parent)
	results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: parent, ExpectedHP: actor.CurrentHP,
		Damage: actor.CurrentHP, CreditGID: enragedTestPlayer}})
	if !ok || len(results) != 1 || !results[0].Fatal {
		t.Fatalf("the parent did not die: %+v", results)
	}
	if state.RemoveEnraged(enragedTestDivision, parent) {
		t.Fatal("a dead parent was removed as if alive")
	}
	for _, child := range children {
		if _, alive := state.Get(enragedTestDivision, child.Gid); !alive {
			t.Fatalf("child %d left with its killed parent", child.Gid)
		}
	}
}
