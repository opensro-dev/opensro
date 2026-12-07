/*
===========================================================================

siegeobject_home_test.go - a summoned siege object's home radius

A fortress spawn binds its guard or tablet monster to a home radius: a
defense guard holds its post, a patrol guard chases within 50 m and a
tablet monster within 100 m. Past it the chaser drops its target and
walks home (TestMonsterChaseLeashReturnsHome owns that walk).

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestSiegeObjectsLeashOnTheirHomeRadius

Each siege object summoned for guild 7 leashes on the radius its row
names in world units: a defense guard (TID4 4) on the fortress tower's
5 whatever its Except_1 says, a patrol guard on its 500, a tablet
monster on its 1000, and a row that names none on the default 200.
================
*/
func TestSiegeObjectsLeashOnTheirHomeRadius(t *testing.T) {
	const t0 = int64(1_784_000_000_000)
	refs := map[uint32]monster.MonsterRef{
		41001: {RefObjID: 41001, Codename: "COS_GUARD_TEST_DEFENSE", TidWord: 0x246, TypeID4: siegeGuard2TypeID4, HomeRadius: 8, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		41002: {RefObjID: 41002, Codename: "COS_GUARD_TEST_PATROL", TidWord: 0x246, TypeID4: siegeGuardTypeID4, HomeRadius: 500, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		41003: {RefObjID: 41003, Codename: "MOB_FW_TEST", TidWord: 0x246, TypeID4: siegeTabletTypeID4, HomeRadius: 1000, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		41004: {RefObjID: 41004, Codename: "COS_GUARD_TEST_UNNAMED", TidWord: 0x246, TypeID4: siegeGuardTypeID4, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}
	want := map[uint32]float64{41001: 5, 41002: 500, 41003: 1000, 41004: 200}
	state := NewMonsterState(monster.TemplateFromParts(refs, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("quest")
	lease, exists := state.PopulationLease("quest", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	at := Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}
	for refID, ref := range refs {
		gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: "quest", Population: lease,
			Codename: ref.Codename, Position: at, FixedPosition: true, SiegeGuildID: 7, NowMs: t0})
		if !ok {
			t.Fatalf("%s did not land", ref.Codename)
		}
		summoned, _ := state.Get("quest", gid)
		if leash := monster.ResolveTactics(&summoned).ChaseLeash; leash != want[refID] {
			t.Errorf("%s leashes at %v, want %v", ref.Codename, leash, want[refID])
		}
	}
}
