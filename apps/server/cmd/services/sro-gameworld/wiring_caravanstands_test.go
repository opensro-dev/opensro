package main

import (
	"testing"

	"opensro.online/server/internal/game/caravanai"
)

func checkTownStands(t *testing.T, game *gameplayPlane, cfg caravanai.Config) {
	t.Helper()
	for _, town := range []caravanai.TownID{caravanai.TownHotan, caravanai.TownJangan, caravanai.TownDonwhang} {
		home := cfg.Terminals[town]
		spots := cfg.TownStands[town]
		if len(spots) != standCount {
			t.Fatalf("%s has %d waiting positions, need %d", home.Name, len(spots), standCount)
		}
		for i, spot := range spots {
			checkTownStand(t, game, home, spot, spots[:i])
		}
	}
	rt := caravanai.NewRuntime(cfg, nil, nil, caravanai.WorldHooks{Move: game.caravanMoveStep})
	defer rt.Close()
	for _, u := range rt.EnsureDivisionRoster(game.divisionID) {
		if u.Name != "[AI]Trader_Yun" {
			continue
		}
		start := caravanai.Waypoint{RegionID: u.RegionID, X: u.X, Y: u.Y, Z: u.Z}
		if u.OriginTown != caravanai.TownHotan || caravanai.WaypointDistance(start, cfg.Terminals[u.OriginTown]) < standInner-standTolerance {
			t.Fatalf("Yun crowds the counter: %+v", start)
		}
		t.Logf("Yun at %d %.1f %.1f, %.1fm from Sanmok", start.RegionID, start.X, start.Z, caravanai.WaypointDistance(start, cfg.Terminals[u.OriginTown])/caravanai.UnitsPerMeter)
		return
	}
	t.Fatal("missing Hotan trader")
}

func checkTownStand(t *testing.T, game *gameplayPlane, home, spot caravanai.Waypoint, others []caravanai.Waypoint) {
	t.Helper()
	for _, other := range others {
		if caravanai.WaypointDistance(spot, other) < standSeparation-standTolerance {
			t.Fatal("overlapping waiting positions")
		}
	}
	for _, pair := range [][2]caravanai.Waypoint{{home, spot}, {spot, home}} {
		at, arrived := game.planRoamChord("probe", pair[0], pair[1], standOuter)
		if !arrived || caravanai.WaypointDistance(at, pair[1]) > standTolerance {
			t.Fatalf("%s blocked path to/from %v", home.Name, spot)
		}
	}
}
