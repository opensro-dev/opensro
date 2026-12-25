/*
===========================================================================

temple_sanctum_place_test.go - a sanctum saves no point, starts no reverse
return or guild recall, and takes no one back once it closed

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
standCharacterAt

Moves a character's live and saved place to a spawn.
================
*/
func standCharacterAt(rt *Runtime, c *enterworld.Character, at simulation.Spawn) {
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) { w.Spawn, w.SpawnSet, w.MoveSegment = at, true, nil })
	c.World.Spawn, c.World.SpawnSet, c.World.MoveSegment = worldSpawnFromMission(at), true, nil
}

/*
================
TestSanctumRecordsNoReturnPoint

Every sanctum leaves the earlier recall and death point standing; the
Temple itself, a type-0 world natively, records.
================
*/
func TestSanctumRecordsNoReturnPoint(t *testing.T) {
	c := &enterworld.Character{}
	for _, sanctum := range pharaohtemple.Sanctums() {
		if point, ok := recordedPoint(c, sanctumSpawn(sanctum.EnterTarget)); ok {
			t.Fatalf("%s recorded %+v", sanctum.Group, point)
		}
	}
	if _, ok := recordedPoint(c, simulation.Spawn{RegionID: pharaohtemple.TempleRegionID}); !ok {
		t.Fatal("the Temple records no point")
	}
}

/*
================
TestDeathInASanctumKeepsTheEarlierPoint
================
*/
func TestDeathInASanctumKeepsTheEarlierPoint(t *testing.T) {
	rt, c, clock := reverseReturnFixture(t)
	earlier := &domain.WorldPoint{WorldSpawn: *worldSpawnFromMission(simulation.Spawn{RegionID: 25000, X: 812, Y: 30, Z: 1204})}
	c.World.LastDeathPoint = earlier
	standCharacterAt(rt, c, sanctumSpawn(sanctumOf(t, "GROUP_TEMPLE_ANUB").EnterTarget))
	rt.settlePlayerDeathInDoor(testDivision, c, deathKiller{}, clock.NowMs())
	if c.World.LastDeathPoint != earlier {
		t.Fatalf("a death in a sanctum recorded %+v", c.World.LastDeathPoint)
	}
}

/*
================
TestReverseScrollRefusedInASanctum

The current world's refusal 0x18F5 for both points, and the port's own
enroll; nothing is spent.
================
*/
func TestReverseScrollRefusedInASanctum(t *testing.T) {
	for choice, code := range map[uint8]uint8{
		reverseReturnLastRecall: errCodeReverseWorld, reverseReturnLastDeath: errCodeReverseWorld,
		reverseReturnEnrollChoice: errCodeReverseUserSetBarred,
	} {
		rt, c, _ := reverseReturnFixture(t)
		point := &domain.WorldPoint{WorldSpawn: *worldSpawnFromMission(simulation.Spawn{RegionID: 25000, X: 812, Y: 30, Z: 1204})}
		c.World.LastRecallPoint, c.World.LastDeathPoint = point, point
		standCharacterAt(rt, c, sanctumSpawn(sanctumOf(t, "GROUP_TEMPLE_ISIS").EnterTarget))
		out := useReverseScroll(rt, c, choice)
		if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(code)) {
			t.Fatalf("choice %d answered %+v, want %#x", choice, out.Frames, code)
		}
		if reverseScrollStack(c) != 2 || c.NativeTeleportMode != 0 || c.ReverseUserPoint != nil {
			t.Fatalf("choice %d: the refused use spent the scroll, cast or enrolled", choice)
		}
	}
}

/*
================
TestReversePartyMoveRefusesAMemberInASanctum
================
*/
func TestReversePartyMoveRefusesAMemberInASanctum(t *testing.T) {
	rt, c, _ := reverseReturnFixture(t)
	rt.ReverseReturnParty = true
	mate := reverseUserMate(t, rt, c, sanctumSpawn(sanctumOf(t, "GROUP_TEMPLE_HARO").EnterTarget))
	out := useReverseScroll(rt, c, reversePartyTail(enterworld.ObjectIDForCharacter(mate))...)
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(errCodeReversePartyUnreachable)) {
		t.Fatalf("the move to a member in a sanctum answered %+v", out.Frames)
	}
	if reverseScrollStack(c) != 2 || c.NativeTeleportMode != 0 {
		t.Fatal("the refused party move spent the scroll or started a cast")
	}
}

/*
================
TestGuildRecallRefusedInASanctum
================
*/
func TestGuildRecallRefusedInASanctum(t *testing.T) {
	f := newGuildRecallFixture(t)
	standCharacterAt(f.d.rt, f.master, sanctumSpawn(sanctumOf(t, "GROUP_TEMPLE_SELK").EnterTarget))
	out := f.useRecall(t, f.master)
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(wire.ErrCodeGuildRecallRefused)) {
		t.Fatalf("a recall from a sanctum answered %+v", out.Frames)
	}
	if scrollStack(f.master) != 2 || len(f.pushes[f.member.Name]) != 0 {
		t.Fatal("the refused recall spent the scroll or asked a member")
	}
}

/*
================
TestSanctumLoginAfterItsClose

A character who left the game inside Haroeris's sanctum: the winning
union enters there again while the pair is open; the other union, and
anyone once it closed, enters at the leave target in the Temple.
================
*/
func TestSanctumLoginAfterItsClose(t *testing.T) {
	const reentrySession = 2
	haroeris := sanctumOf(t, "GROUP_TEMPLE_HARO")
	for _, tc := range []struct {
		name string
		job  uint8
		at   time.Duration
		want pharaohtemple.Point
	}{
		{"winner while open", domain.JobHunter, 0, haroeris.EnterTarget},
		{"other union while open", domain.JobThief, 0, haroeris.LeaveTarget},
		{"winner after the close", domain.JobHunter, 12 * time.Hour, haroeris.LeaveTarget},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := openSanctumsWith(t, pharaohtemple.AreaHaroeris, sanctumTestOpen, 200, 100)
			c.Job.Type = tc.job
			standCharacterAt(rt, c, sanctumSpawn(haroeris.EnterTarget))
			rt.ForgetCharacterSession(testDivision, c.Name, 1)
			if tc.at > 0 {
				later := sanctumTestOpen.Add(tc.at)
				rt.Now = func() time.Time { return later }
				rt.advanceTempleSanctums(later.UnixMilli())
			}
			if err := rt.AdmitCharacterSession(testDivision, c.Name, reentrySession); err != nil {
				t.Fatal(err)
			}
			if got := rt.standingPoint(testDivision, c).spawn; got.RegionID != tc.want.Region || got.X != float64(tc.want.X) {
				t.Fatalf("entered at %+v, want %+v", got, tc.want)
			}
		})
	}
}

/*
================
TestSanctumPointsOfAnOlderBuildAreMissing

A recall, death or saved point an older build recorded inside a sanctum
answers as a missing one and spends nothing, and the saved location is
not shown.
================
*/
func TestSanctumPointsOfAnOlderBuildAreMissing(t *testing.T) {
	for choice, code := range map[uint8]uint8{
		reverseReturnLastRecall: errCodeNoRecallPoint, reverseReturnLastDeath: errCodeNoDeathPoint,
		reverseReturnUserChoice: errCodeReverseUserMoveFail,
	} {
		rt, c, _ := reverseReturnFixture(t)
		point := &domain.WorldPoint{WorldSpawn: *worldSpawnFromMission(sanctumSpawn(sanctumOf(t, "GROUP_TEMPLE_ANUB").EnterTarget))}
		c.World.LastRecallPoint, c.World.LastDeathPoint, c.ReverseUserPoint = point, point, point
		out := useReverseScroll(rt, c, choice)
		if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(code)) {
			t.Fatalf("choice %d answered %+v, want %#x", choice, out.Frames, code)
		}
		if reverseScrollStack(c) != 2 || c.NativeTeleportMode != 0 {
			t.Fatalf("choice %d: the refused use spent the scroll or cast", choice)
		}
		if frame := ReverseUserPointFrame(c); !bytes.Equal(frame.Payload, []byte{0}) || rt.reverseUserPointEntryFrames(c) != nil {
			t.Fatalf("the location inside a sanctum is shown: %x", frame.Payload)
		}
	}
}

/*
================
TestSanctumLoginRefusedWhenTheMoveIsNotSaved

A login out of a closed sanctum whose move the store refuses admits no
one: the character would stand in the sanctum.
================
*/
func TestSanctumLoginRefusedWhenTheMoveIsNotSaved(t *testing.T) {
	const reentrySession = 2
	rt, c := openSanctumsWith(t, pharaohtemple.AreaHaroeris, sanctumTestOpen, 200, 100)
	c.Job.Type = domain.JobThief
	standCharacterAt(rt, c, sanctumSpawn(sanctumOf(t, "GROUP_TEMPLE_HARO").EnterTarget))
	rt.ForgetCharacterSession(testDivision, c.Name, 1)
	rt.deps.(*enterworld.Deps).UpdateCharacter = func(_ *enterworld.Character, label string, update func() bool) bool {
		return label != sanctumRecoveryLabel && update()
	}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, reentrySession); err == nil {
		t.Fatal("the login was admitted inside the sanctum")
	}
	if _, admitted := rt.characterAdmissions.Load(simulation.WorldKey(testDivision, c.Name)); admitted {
		t.Fatal("the refused login left an admission")
	}
}
