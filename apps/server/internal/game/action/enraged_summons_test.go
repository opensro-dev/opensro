/*
===========================================================================

enraged_summons_test.go - an Enraged unique's raised summons in combat

Port-only, custom (SRO_SERVER_MISSIONS, F40.1). A raised summon is an
ordinary monster at the cap: every build may hit it (no STR/INT lock),
it still cannot be used against its build-locked parent (the tempted
monster's admission reads the target, temptation_test), and its native
gold heap follows the cap's level with the native grade multiplier.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// raisedTestNativeLevel and raisedTestCap are the child's native level
	// and the cap it stands at.
	raisedTestNativeLevel = 18
	raisedTestCap         = 90
	// raisedTestGrade is a giant wave's grade.
	raisedTestGrade = 6
	// raisedTestRollMax is the native roll's top (Roll32767).
	raisedTestRollMax = 32767
)

/*
================
raisedSummonPair

The native White Tiger child and its raised row, both of the wave's grade.
================
*/
func raisedSummonPair() (monster.Instance, monster.Instance) {
	native := monster.Instance{Ref: monster.MonsterRef{RefObjID: 1, Codename: "MOB_CH_WHITETIGER", Level: raisedTestNativeLevel, MaxHP: 809},
		Nest: monster.NestRow{HasRarityOverride: true, RarityOverride: raisedTestGrade}}
	raised := native
	raised.Ref.RefObjID, raised.Ref.Codename, raised.Ref.VariantOf = 5003000, "MOB_CH_WHITETIGER_ENRAGED_SUMMON", "MOB_CH_WHITETIGER"
	raised.Ref.Level, raised.Ref.MaxHP = raisedTestCap, 17659
	return native, raised
}

/*
================
TestRaisedSummonAdmitsEveryBuild
================
*/
func TestRaisedSummonAdmitsEveryBuild(t *testing.T) {
	_, raised := raisedSummonPair()
	for _, c := range []*enterworld.Character{
		{Strength: int64Pointer(300), Intellect: int64Pointer(100)},
		{Strength: int64Pointer(100), Intellect: int64Pointer(300)},
	} {
		if uniqueVariantRefused(c, raised) {
			t.Fatalf("a raised summon refused STR %d INT %d", *c.Strength, *c.Intellect)
		}
	}
}

/*
================
TestRaisedSummonGoldFollowsTheCap

The same top roll pays the cap level's heap times the giant multiplier
for the raised child, and the native level's for the native one.
================
*/
func TestRaisedSummonGoldFollowsTheCap(t *testing.T) {
	rt, _, _, _ := newCombatTestRuntime(t, 100)
	rt.DropRoll = func() (uint32, error) { return raisedTestRollMax, nil }
	native, raised := raisedSummonPair()
	nativeGold, okNative := rt.rollMonsterGoldAmount(native)
	raisedGold, okRaised := rt.rollMonsterGoldAmount(raised)
	_, nativeMax, _ := monsterGoldRange(raisedTestNativeLevel)
	_, capMax, _ := monsterGoldRange(raisedTestCap)
	multiplier := monsterGoldMultiplier(raisedTestGrade)
	if !okNative || !okRaised || uint64(nativeGold) != uint64(nativeMax)*multiplier || uint64(raisedGold) != uint64(capMax)*multiplier {
		t.Fatalf("gold native %d raised %d, want %d and %d", nativeGold, raisedGold, uint64(nativeMax)*multiplier, uint64(capMax)*multiplier)
	}
}
