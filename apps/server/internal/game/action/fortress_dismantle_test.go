/*
===========================================================================

fortress_dismantle_test.go - dismissing summoned objects and demolishing
structures (0x71E1 actions 0x16 and 0x17)

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
dismantleFixture

Jangan held by guild 77, whose member c holds role; the fixture's stone
stands on zone 84 and its guard tower on zone 85.
================
*/
func dismantleFixture(t *testing.T, role uint8) (*Runtime, *enterworld.Character, *structureRowStore, uint32, *fakeClock) {
	t.Helper()
	rt, c, clock, _ := captureFixture(t)
	jangan := uint32(0)
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			jangan = record.ID
		}
	}
	rt.Fortresses.Capture(testDivision, jangan, 77, 0)
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: 77}, members: []domain.GuildMemberRecord{{CharID: c.ID, FortressRole: role}}}
	store := &structureRowStore{rows: map[uint32]domain.FortressStructureRecord{}}
	rt.FortressStore = store
	return rt, c, store, jangan, clock
}

/*
================
dismantle

One 0x71E1 request through the dispatcher: target, action, fortress.
================
*/
func dismantle(rt *Runtime, c *enterworld.Character, action uint8, target, fortressID uint32) []byte {
	out := rt.HandleFortressInteraction(testDivision, c, wire.NewWriter(9).U32(target).U8(action).U32(fortressID).Payload())
	if len(out.Frames) == 0 {
		return nil
	}
	return out.Frames[len(out.Frames)-1].Payload
}

/*
================
TestFortressDismissRefusesWithoutASummonedObject

The native dismissal: the target is a structure, not a summoned siege
object, so it answers 0x282A. A standing object's dismissal lives in
fortress_siege_objects_test.go.
================
*/
func TestFortressDismissRefusesWithoutASummonedObject(t *testing.T) {
	rt, c, _, jangan, _ := dismantleFixture(t, fortressRoleCommander)
	tower := structureByRef(t, rt, 19536)
	if got := dismantle(rt, c, siege.ActionDismiss, tower.Gid, jangan); !bytes.Equal(got, []byte{siege.ActionDismiss, 2, fortressErrNotSiegeObject}) {
		t.Fatalf("dismissal answered % x", got)
	}
}

/*
================
TestFortressDemolitionVacatesTheZone

The native demolition in order: not a structure 0x282B, another guild 0x282C, a role
that is none of 1, 2, 4 0x282F, another fortress 3, a destroyed barricade
3. A sub-commander's demolition empties the barricade's zone, stores
RefObjID 0 for it and answers {0x17, 1, zone}; the reinstall after a war
and a restart both leave the zone empty.
================
*/
func TestFortressDemolitionVacatesTheZone(t *testing.T) {
	rt, c, store, jangan, clock := constructionFixtureWith(t, nil, nil)
	if got := construct(rt, c, jangan, testBarricadeZone); len(got) < 2 || got[1] != 1 {
		t.Fatalf("construction answered % x", got)
	}
	world := rt.fortressWorlds()[jangan]
	barricade, _ := rt.structureOnZone(testDivision, world, testBarricadeZone)
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: 77}, members: []domain.GuildMemberRecord{{CharID: c.ID, FortressRole: 8}}}
	refused := func(code uint8) []byte { return []byte{siege.ActionDemolish, 2, code} }
	if got := dismantle(rt, c, siege.ActionDemolish, 999999, jangan); !bytes.Equal(got, refused(fortressErrNotStructure)) {
		t.Fatalf("not a structure: % x", got)
	}
	other := int64(78)
	c.GuildID = &other
	if got := dismantle(rt, c, siege.ActionDemolish, barricade.Gid, jangan); !bytes.Equal(got, refused(fortressErrNotOwnGuild)) {
		t.Fatalf("other guild: % x", got)
	}
	own := int64(77)
	c.GuildID = &own
	if got := dismantle(rt, c, siege.ActionDemolish, barricade.Gid, jangan); !bytes.Equal(got, refused(fortressErrDemolishRole)) {
		t.Fatalf("production role: % x", got)
	}
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: 77}, members: []domain.GuildMemberRecord{{CharID: c.ID, FortressRole: fortressRoleSubCommander}}}
	if got := dismantle(rt, c, siege.ActionDemolish, barricade.Gid, jangan+1); !bytes.Equal(got, refused(fortressErrInvalid)) {
		t.Fatalf("other fortress: % x", got)
	}
	rt.Monsters.RestoreStructure(testDivision, barricade.Gid, 0, structureDestroyedMask)
	if got := dismantle(rt, c, siege.ActionDemolish, barricade.Gid, jangan); !bytes.Equal(got, refused(fortressErrInvalid)) {
		t.Fatalf("destroyed barricade: % x", got)
	}
	rt.Monsters.RestoreStructure(testDivision, barricade.Gid, barricade.CurrentHP, 0)

	want := wire.NewWriter(6).U8(siege.ActionDemolish).U8(1).U32(testBarricadeZone).Payload()
	if got := dismantle(rt, c, siege.ActionDemolish, barricade.Gid, jangan); !bytes.Equal(got, want) {
		t.Fatalf("demolition answered % x, want % x", got, want)
	}
	if _, stands := rt.structureOnZone(testDivision, world, testBarricadeZone); stands {
		t.Fatal("the demolished barricade still stands")
	}
	if row, ok := store.rows[testBarricadeZone]; !ok || row.RefObjID != 0 || row.FortressID != jangan {
		t.Fatalf("vacancy not stored: %+v", store.rows)
	}
	rt.Monsters.ReinstallStructures(testDivision, world, clock.NowMs())
	rt.Monsters.AdvancePopulation(clock.NowMs() + 10*60*1000)
	if _, stands := rt.structureOnZone(testDivision, world, testBarricadeZone); stands {
		t.Fatal("the reinstall or the hive rebuilt a demolished zone")
	}
	if _, stands := rt.structureOnZone(testDivision, world, 84); !stands {
		t.Fatal("the reinstall lost the standing heart")
	}

	// A restart: fresh populations, then the stored rows.
	restarted, _, _, _, restartClock := constructionFixtureWith(t, nil, nil)
	restarted.FortressStore = store
	restarted.advanceFortressStructures(restartClock.NowMs())
	if _, stands := restarted.structureOnZone(testDivision, world, testBarricadeZone); stands {
		t.Fatal("a restart rebuilt a demolished zone")
	}
}

/*
================
TestFortressDemolitionTakesOnlyItsBuildersBarricade

The native demolition's kind test admits a barricade (TypeID4 6) alone:
the heart, a gate, a tower and a camp are refused 0x282B and stand. The
guild test compares the barricade's own stored owner, not the fortress
holder: after the fortress changes hands the guild that built it still
demolishes it, the new holder is refused 0x282C, and the owner outlives
a restart through its stored row.
================
*/
func TestFortressDemolitionTakesOnlyItsBuildersBarricade(t *testing.T) {
	const gateRef, gateZone = 19540, 86
	rt, c, store, jangan, _ := siegeManualFixtureWith(t, map[uint32]monster.MonsterRef{
		gateRef: {RefObjID: gateRef, MaxHP: 700, ScaleDenom: 100, Structure: true, TypeID4: structureKindGate},
	}, []monster.NestRow{
		{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: gateRef, RegionID: 0x62aa, X: 160, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: gateZone},
	})
	world := rt.fortressWorlds()[jangan]
	// The holder builds at the aide before its commander walks to the camp site.
	joinSiegeGuild(rt, c, 77, fortressRoleCommander)
	if got := construct(rt, c, jangan, testBarricadeZone); len(got) < 2 || got[1] != 1 {
		t.Fatalf("construction answered % x", got)
	}
	barricade, _ := rt.structureOnZone(testDivision, world, testBarricadeZone)
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 300)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseRefused(out) {
		t.Fatalf("the camp manual was refused: %+v", out.Frames)
	}
	notBarricade := []byte{siege.ActionDemolish, 2, fortressErrNotStructure}
	for _, zone := range []uint32{84, 85, gateZone, testCampZone} {
		target, stands := rt.structureOnZone(testDivision, world, zone)
		if !stands {
			t.Fatalf("zone %d stands empty", zone)
		}
		for _, guild := range []int64{testAttackerGuild, 77} {
			joinSiegeGuild(rt, c, guild, fortressRoleCommander)
			if got := dismantle(rt, c, siege.ActionDemolish, target.Gid, jangan); !bytes.Equal(got, notBarricade) {
				t.Fatalf("guild %d demolishing zone %d answered % x", guild, zone, got)
			}
		}
		if _, stands = rt.structureOnZone(testDivision, world, zone); !stands {
			t.Fatalf("a refused demolition took zone %d", zone)
		}
	}

	rt.Fortresses.Capture(testDivision, jangan, 79, 0)
	rt.saveFortressStructures(testDivision)
	if owner := store.rows[testBarricadeZone].OwnerGuildID; owner != 77 {
		t.Fatalf("the barricade's row is stored under guild %d, want its builder 77", owner)
	}
	restarted, rc, _, _, restartClock := siegeManualFixtureWith(t, nil, nil)
	restarted.Fortresses.Capture(testDivision, jangan, 79, 0)
	restarted.FortressStore = store
	restarted.advanceFortressStructures(restartClock.NowMs())
	barricade, _ = restarted.structureOnZone(testDivision, world, testBarricadeZone)
	joinSiegeGuild(restarted, rc, 79, fortressRoleCommander)
	if got := dismantle(restarted, rc, siege.ActionDemolish, barricade.Gid, jangan); !bytes.Equal(got, []byte{siege.ActionDemolish, 2, fortressErrNotOwnGuild}) {
		t.Fatalf("the holder demolishing another guild's barricade answered % x", got)
	}
	joinSiegeGuild(restarted, rc, 77, fortressRoleBattleCommander)
	want := wire.NewWriter(6).U8(siege.ActionDemolish).U8(1).U32(testBarricadeZone).Payload()
	if got := dismantle(restarted, rc, siege.ActionDemolish, barricade.Gid, jangan); !bytes.Equal(got, want) {
		t.Fatalf("the builder's demolition answered % x, want % x", got, want)
	}
}

/*
================
TestStoredOccupantReplacesTheNestDefault

A row whose RefObjID differs from the nest's authored structure stands
that structure on the zone (construction, upgrade) with the stored hit
points, rather than being skipped as a mismatch.
================
*/
func TestStoredOccupantReplacesTheNestDefault(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	rt, _, store, jangan, clock := dismantleFixture(t, fortressRoleCommander)
	store.rows[85] = domain.FortressStructureRecord{FortressID: jangan, EventStructID: 85, RefObjID: 19553, HP: 400}
	rt.advanceFortressStructures(clock.NowMs())
	row, stands := rt.structureOnZone(testDivision, instance.Pack(2, 1), 85)
	if !stands || row.Ref.RefObjID != 19553 || row.CurrentHP != 400 {
		t.Fatalf("zone 85 holds %+v", row)
	}
}
