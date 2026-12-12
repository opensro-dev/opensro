/*
===========================================================================

styria_deck_test.go - deck landings, sector seams and seat ownership

===========================================================================
*/
package action

import (
	"math"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestStyriaGateCoordinates

v1.696 teleportdata rows 236 and 237. Checking the region identifier
alone misses the fold into 31729 that prevented loading on live.
================
*/
func TestStyriaGateCoordinates(t *testing.T) {
	for side, want := range []simulation.Spawn{
		{RegionID: 32242, X: 1243, Y: -1832, Z: 7},
		{RegionID: 31985, X: 507, Y: -1832, Z: 1902},
	} {
		got := styriaGateSpawn(side)
		pos := world.RegionXZ{RegionID: got.RegionID, X: got.X, Z: got.Z}
		if got != want || world.NormalizeOutdoor(pos) != pos {
			t.Fatalf("gate %d: %+v normalizes to %+v, want %+v", side, got, world.NormalizeOutdoor(pos), want)
		}
	}
}

/*
================
TestStyriaShipDeck
================
*/
func TestStyriaShipDeck(t *testing.T) {
	clientdata.RequireGameDataImport(t, "styria")
	v := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	points := []simulation.Spawn{styriaGateSpawn(styriaSideHunters), styriaGateSpawn(styriaSideThieves)}
	for _, spot := range styria.BoxSpots {
		points = append(points, simulation.Spawn{RegionID: spot.RegionID, X: spot.X, Y: spot.Y, Z: spot.Z})
	}
	for _, p := range points {
		h, ok := v.WalkableSpawnHeightAt(p.RegionID, p.X, p.Y, p.Z)
		// The sea floor at -1853 is walkable terrain in the raw sector.
		if !ok || math.Abs(h-p.Y) > 6 {
			t.Errorf("no ship deck at %+v (height %.2f, walkable %v)", p, h, ok)
		}
	}
}

/*
================
TestStyriaBoxAcrossSectorSeam
================
*/
func TestStyriaBoxAcrossSectorSeam(t *testing.T) {
	h := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	th := styriaTestCharacter(2, "Thief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, h, th)
	match := styriaStartApplied(t, rt, clock, h, th)
	spot := styria.BoxSpots[3]
	pos := simulation.Spawn{RegionID: 31986, X: spot.X, Y: spot.Y, Z: spot.Z}
	styriaStandAt(rt, h, pos)
	if out, _ := rt.styriaSelect(testDivision, h, 242003); out.Refusal == "" {
		t.Fatal("matching locals a sector away opened a box")
	}
	pos.Z = world.OutdoorRegionSize - 1
	styriaStandAt(rt, h, pos)
	if out, _ := rt.styriaSelect(testDivision, h, 242003); out.Selected == 0 || styriaScoreOf(match) != [2]int{1, 0} {
		t.Fatal("nearby box across the seam refused")
	}
}

/*
================
TestStyriaSessionReturn
================
*/
func TestStyriaSessionReturn(t *testing.T) {
	h := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	th := styriaTestCharacter(2, "Thief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, h, th)
	match := styriaStartApplied(t, rt, clock, h, th)
	styriaOpenBox(t, rt, th, 0)
	saved := th.Snapshot()
	rt.ForgetCharacterSession(testDivision, th.Name, 2)
	if match.participants[th.ID].entered || styriaWorldOf(th) == match.lease.ID || th.World.InstanceReturn != nil {
		t.Fatal("logout kept the seat or failed to restore home")
	}
	// Restore a pre-fix save while the same layer is still open.
	th.World = saved.World
	*th.World.Spawn.Z = -1832
	if err := rt.AdmitCharacterSession(testDivision, th.Name, 3); err != nil {
		t.Fatal(err)
	}
	pose := rt.liveSpawn(simulation.WorldKey(testDivision, th.Name), th, clock.NowMs())
	if pose != instanceWorldTestStart || th.World.InstanceReturn != nil || domain.CharacterWorldInstance(th) != domain.DefaultWorldInstance {
		t.Fatalf("reopened stale arena pose: %+v", pose)
	}
}

/*
================
TestStyriaNoUnopposedStart
================
*/
func TestStyriaNoUnopposedStart(t *testing.T) {
	h := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	th := styriaTestCharacter(2, "Thief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, h, th)
	rt.styriaApply(testDivision, th)
	rt.ForgetCharacterSession(testDivision, th.Name, 2)
	if rt.styriaRegistered(testDivision, th.Name) {
		t.Fatal("logout left a ghost application")
	}
	rt.styriaStartMatch(testDivision, []StyriaRegistrant{
		{CharacterID: h.ID, Name: h.Name, Side: styriaSideHunters},
		{CharacterID: th.ID, Name: th.Name, Side: styriaSideThieves},
	}, clock.NowMs())
	if rt.styriaMatchFor(testDivision) != nil || domain.CharacterWorldInstance(h) != domain.DefaultWorldInstance || h.World.InstanceReturn != nil {
		t.Fatal("failed transfer stranded an unopposed fighter")
	}
}

/*
================
TestStyriaCombatAdmission
================
*/
func TestStyriaCombatAdmission(t *testing.T) {
	h := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	tr := styriaTestCharacter(2, "Trader", domain.JobTrader)
	th := styriaTestCharacter(3, "Thief", domain.JobThief)
	th2 := styriaTestCharacter(4, "ThiefTwo", domain.JobThief)
	rt, clock := newStyriaRuntime(t, h, tr, th, th2)
	match := styriaStartApplied(t, rt, clock, h, tr, th, th2)
	for _, pair := range [][2]*enterworld.Character{{h, th}, {th, h}, {tr, th}, {th, tr}} {
		if code := rt.playerAttackRefusal(testDivision, pair[0], pair[1], clock.NowMs(), 0); code != 0 {
			t.Errorf("%s to %s: %x", pair[0].Name, pair[1].Name, code)
		}
		if !rt.playerSkillRelationAllowed(testDivision, pair[0], pair[1], true) || rt.playerSkillRelationAllowed(testDivision, pair[0], pair[1], false) {
			t.Errorf("wrong skill relation for %s to %s", pair[0].Name, pair[1].Name)
		}
	}
	if rt.playerAttackRefusal(testDivision, h, tr, clock.NowMs(), 0) == 0 || !rt.playerSkillRelationAllowed(testDivision, h, tr, false) {
		t.Error("friendly attack or refused allied support")
	}
	if rt.playerAttackRefusal(testDivision, h, th, match.endsMs, 0) == 0 {
		t.Error("accepted a strike after time")
	}
}
