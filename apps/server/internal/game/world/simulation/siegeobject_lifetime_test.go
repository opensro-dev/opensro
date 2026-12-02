/*
===========================================================================

siegeobject_lifetime_test.go - a summoned siege object's countdown

The siege spawn base arms its own countdown by kind: a flag stands
120 s, a tablet monster 20 minutes, and the guards stand without one
until killed or dismissed. Every leaving (the countdown, a death)
releases the object's stored row through TakeSiegeObjectExits.

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestSiegeObjectLifetimes

A flag, a tablet monster and both guard kinds are summoned for
guild 7 at t0: the flag leaves at 120000 ms, the tablet monster at
1200000 ms, the guards never leave on a timer, and each timed leaving
reports its exit for the stored row.
================
*/
func TestSiegeObjectLifetimes(t *testing.T) {
	const t0 = int64(1_784_000_000_000)
	refs := map[uint32]monster.MonsterRef{
		41001: {RefObjID: 41001, Codename: "STRUCTURE_TEST_FLAG", TidWord: 0x246, TypeID4: siegeFlagTypeID4, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		41002: {RefObjID: 41002, Codename: "MOB_FW_TEST", TidWord: 0x246, TypeID4: siegeTabletTypeID4, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		41003: {RefObjID: 41003, Codename: "COS_GUARD_TEST_A", TidWord: 0x246, TypeID4: siegeGuardTypeID4, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		41004: {RefObjID: 41004, Codename: "COS_GUARD_TEST_B", TidWord: 0x246, TypeID4: siegeGuard2TypeID4, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}
	state := NewMonsterState(monster.TemplateFromParts(refs, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("quest")
	lease, exists := state.PopulationLease("quest", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	at := Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}
	gid := map[uint32]uint32{}
	for refID, ref := range refs {
		landed, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: "quest", Population: lease,
			Codename: ref.Codename, Position: at, FixedPosition: true, SiegeGuildID: 7, NowMs: t0})
		if !ok {
			t.Fatalf("%s did not land", ref.Codename)
		}
		gid[refID] = landed
	}
	stands := func(refID uint32) bool {
		_, ok := state.Get("quest", gid[refID])
		return ok
	}
	if left := state.ExpireMonsterLifetimes(t0 + siegeFlagLifetimeMs - 1); left != 0 {
		t.Fatalf("%d siege objects left before the flag's countdown", left)
	}
	if left := state.ExpireMonsterLifetimes(t0 + siegeFlagLifetimeMs); left != 1 || stands(41001) {
		t.Fatalf("the flag's countdown removed %d objects (flag stands: %v)", left, stands(41001))
	}
	if !stands(41002) || !stands(41003) || !stands(41004) {
		t.Fatal("the tablet monster or a guard left with the flag")
	}
	if left := state.ExpireMonsterLifetimes(t0 + siegeTabletLifetimeMs - 1); left != 0 {
		t.Fatalf("%d siege objects left before the tablet monster's countdown", left)
	}
	if left := state.ExpireMonsterLifetimes(t0 + siegeTabletLifetimeMs); left != 1 || stands(41002) {
		t.Fatalf("the tablet monster's countdown removed %d objects (tablet stands: %v)", left, stands(41002))
	}
	if left := state.ExpireMonsterLifetimes(t0 + 100*siegeTabletLifetimeMs); left != 0 || !stands(41003) || !stands(41004) {
		t.Fatalf("a guard left on a timer (%d left)", left)
	}
	exits := state.TakeSiegeObjectExits()
	if len(exits) != 2 {
		t.Fatalf("%d exits reported, want the flag's and the tablet monster's", len(exits))
	}
	reported := map[uint32]bool{}
	for _, exit := range exits {
		if exit.Division != "quest" {
			t.Fatalf("exit for division %q", exit.Division)
		}
		reported[exit.GID] = true
	}
	if !reported[gid[41001]] || !reported[gid[41002]] {
		t.Fatalf("exits name %v, want the flag %d and the tablet monster %d", reported, gid[41001], gid[41002])
	}

	// A guard's death leaves the same way, and reports its exit too;
	// an ordinary monster's death reports nothing.
	if !state.Defeat("quest", gid[41003], time.UnixMilli(t0)) {
		t.Fatal("the guard's death was refused")
	}
	if exits := state.TakeSiegeObjectExits(); len(exits) != 1 || exits[0].GID != gid[41003] {
		t.Fatalf("the guard's death reported %+v", exits)
	}
	plain, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: "quest", Population: lease,
		Codename: "COS_GUARD_TEST_B", Position: at, FixedPosition: true, NowMs: t0})
	if !ok {
		t.Fatal("the ownerless monster did not land")
	}
	if !state.Defeat("quest", plain, time.UnixMilli(t0)) {
		t.Fatal("the ownerless monster's death was refused")
	}
	if exits := state.TakeSiegeObjectExits(); len(exits) != 0 {
		t.Fatalf("an ownerless monster's death reported %+v", exits)
	}
}
