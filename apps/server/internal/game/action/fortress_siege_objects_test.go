/*
===========================================================================

fortress_siege_objects_test.go - a summoned siege object's stored row

A tablet summon stores its object's row; the object's death releases
it (the tick drains the exit), its guild's dismissal releases it in
place, and after a restart the stored guards stand back up while the
stored tablet monsters stay stored (#5094).

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
storedSiegeRows

The fake store's siege-object rows for the test division.
================
*/
func storedSiegeRows(t *testing.T, rt *Runtime) []domain.FortressSiegeObjectRecord {
	t.Helper()
	rows, err := rt.FortressStore.FortressSiegeObjects(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

/*
================
TestSiegeTabletSummonStoresItsRow

The summon writes the object's row (its fortress, gid, monster and
guild); the monster's death releases it once the tick drains the exit.
================
*/
func TestSiegeTabletSummonStoresItsRow(t *testing.T) {
	rt, c, jangan := siegeTabletFixture(t)
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseRefused(out) {
		t.Fatalf("the tablet was refused: %+v", out.Frames)
	}
	summoned := tabletMonsters(rt, c)
	if len(summoned) != 1 {
		t.Fatalf("%d tablet monsters stand, want 1", len(summoned))
	}
	rows := storedSiegeRows(t, rt)
	if len(rows) != 1 {
		t.Fatalf("%d stored rows, want 1", len(rows))
	}
	row := rows[0]
	if row.FortressID != jangan || row.GID != summoned[0].Gid || row.GuildID != 77 || row.Codename != testTabletGroup {
		t.Fatalf("stored row %+v for monster gid %d in fortress %d", row, summoned[0].Gid, jangan)
	}
	if !rt.Monsters.Defeat(testDivision, summoned[0].Gid, rt.Now()) {
		t.Fatal("the monster's death was refused")
	}
	rt.advanceSiegeObjects(rt.Now().UnixMilli())
	if rows := storedSiegeRows(t, rt); len(rows) != 0 {
		t.Fatalf("the death left stored rows %+v", rows)
	}
}

/*
================
TestSiegeDismissalReleasesTheSummonedObject

The native dismissal (0x16) against a standing tablet monster, in its
refusal order: an unknown fortress answers 3, another guild's object
0x282C, a sub-commander 0x282E; the commander of the object's guild
releases it, and the monster and its stored row are gone.
================
*/
func TestSiegeDismissalReleasesTheSummonedObject(t *testing.T) {
	rt, c, jangan := siegeTabletFixture(t)
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseRefused(out) {
		t.Fatalf("the tablet was refused: %+v", out.Frames)
	}
	actor := tabletMonsters(rt, c)[0]
	refused := func(code uint8) []byte { return []byte{siege.ActionDismiss, 2, code} }
	if got := dismantle(rt, c, siege.ActionDismiss, actor.Gid, jangan+100); !bytes.Equal(got, refused(fortressErrInvalid)) {
		t.Fatalf("unknown fortress: % x", got)
	}
	joinSiegeGuild(rt, c, 78, fortressRoleCommander)
	if got := dismantle(rt, c, siege.ActionDismiss, actor.Gid, jangan); !bytes.Equal(got, refused(fortressErrNotOwnGuild)) {
		t.Fatalf("another guild's object: % x", got)
	}
	joinSiegeGuild(rt, c, 77, fortressRoleSubCommander)
	if got := dismantle(rt, c, siege.ActionDismiss, actor.Gid, jangan); !bytes.Equal(got, refused(fortressErrDismissRole)) {
		t.Fatalf("a sub-commander: % x", got)
	}
	if _, stands := rt.Monsters.Get(testDivision, actor.Gid); !stands {
		t.Fatal("a refused dismissal removed the monster")
	}
	joinSiegeGuild(rt, c, 77, fortressRoleCommander)
	if got := dismantle(rt, c, siege.ActionDismiss, actor.Gid, jangan); !bytes.Equal(got, []byte{siege.ActionDismiss, 1}) {
		t.Fatalf("the commander's dismissal answered % x", got)
	}
	if _, stands := rt.Monsters.Get(testDivision, actor.Gid); stands {
		t.Fatal("the dismissed monster still stands")
	}
	if rows := storedSiegeRows(t, rt); len(rows) != 0 {
		t.Fatalf("the dismissal left stored rows %+v", rows)
	}
}

/*
================
TestStoredGuardStandsBackUpAfterARestart

The store holds a guard's row and a tablet monster's row across the
restart: the rebuild stands the guard at its stored point in the
fortress world under its stored guild and re-keys its row to the new
gid; the tablet monster is not rebuilt and its row stays. The rebuilt
guard answers to its guild's dismissal.
================
*/
func TestStoredGuardStandsBackUpAfterARestart(t *testing.T) {
	guard := monster.MonsterRef{RefObjID: 19554, Codename: "COS_GUARD_JA_TEST", MaxHP: 5000, ScaleDenom: 100, TypeID4: 1}
	refs := map[uint32]monster.MonsterRef{
		guard.RefObjID:    guard,
		testTabletMonster: {RefObjID: testTabletMonster, Codename: testTabletGroup, OriginalCodename: testTabletGroup, Level: 1, MaxHP: 5000, ScaleDenom: 100, TypeID4: 3},
	}
	rt, c, store, jangan, clock := constructionFixtureWith(t, refs, nil)
	store.objects = map[siegeObjectKey]domain.FortressSiegeObjectRecord{
		{testDivision, 4242}: {FortressID: jangan, GID: 4242, Codename: guard.Codename, GuildID: 99, RegionID: 0x62aa, X: 130, Y: 20, Z: 100},
		{testDivision, 4243}: {FortressID: jangan, GID: 4243, Codename: testTabletGroup, GuildID: 99, RegionID: 0x62aa, X: 130, Y: 20, Z: 100},
	}
	rt.advanceFortressStructures(clock.NowMs())

	lease, admitted := rt.Monsters.PopulationLease(testDivision, instance.Pack(2, 1))
	if !admitted {
		t.Fatal("the fortress world has no population")
	}
	var rebuilt *monster.Instance
	tablets := 0
	for _, actor := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{0x62aa}) {
		actor := actor
		switch actor.Ref.Codename {
		case guard.Codename:
			rebuilt = &actor
		case testTabletGroup:
			tablets++
		}
	}
	if rebuilt == nil {
		t.Fatal("the stored guard does not stand after the restart")
	}
	if rebuilt.SiegeGuildID != 99 || rebuilt.Spawn.X != 130 || rebuilt.Spawn.Z != 100 {
		t.Fatalf("the guard stands as %+v, want guild 99 at the stored point", rebuilt)
	}
	if tablets != 0 {
		t.Fatal("the stored tablet monster was rebuilt")
	}
	rows := storedSiegeRows(t, rt)
	if len(rows) != 2 {
		t.Fatalf("%d stored rows after the rebuild, want the tablet's and the guard's", len(rows))
	}
	for _, row := range rows {
		if row.GID == 4242 {
			t.Fatalf("the guard's pre-restart row survived: %+v", row)
		}
		if row.Codename == guard.Codename && (row.GID != rebuilt.Gid || row.GuildID != 99) {
			t.Fatalf("the guard's row was not re-keyed: %+v for gid %d", row, rebuilt.Gid)
		}
	}

	joinSiegeGuild(rt, c, 99, fortressRoleCommander)
	if got := dismantle(rt, c, siege.ActionDismiss, rebuilt.Gid, jangan); !bytes.Equal(got, []byte{siege.ActionDismiss, 1}) {
		t.Fatalf("the rebuilt guard's dismissal answered % x", got)
	}
	if rows := storedSiegeRows(t, rt); len(rows) != 1 || rows[0].Codename != testTabletGroup {
		t.Fatalf("stored rows after the dismissal: %+v", rows)
	}
}
