/*
===========================================================================

wiring_caravanroutes.go - caravan terminals and crossings from shipped data

Town shops and ferry managers come from the live NPC roster; crossing
arrivals come from the validated teleport catalogue, including return legs.

===========================================================================
*/
package main

import (
	"fmt"
	"math"
	"opensro.online/server/internal/game/caravanai"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
caravanFerry
================
*/
func (game *gameplayPlane) caravanFerry(division, name string, source, target uint32) (caravanai.Waypoint, bool) {
	at, ok := game.items.CrossServerActorFerry(division, name, source, target)
	return caravanai.Waypoint{RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z)}, ok
}

/*
================
configureCaravanHighway
================
*/
func (game *gameplayPlane) configureCaravanHighway(cfg *caravanai.Config) error {
	cfg.Terminals = make(map[caravanai.TownID]caravanai.Waypoint)
	for _, npc := range game.items.NpcRoster {
		var town caravanai.TownID
		switch npc.Codename {
		case "NPC_CH_SPECIAL":
			town = caravanai.TownJangan
		case "NPC_WC_SPECIAL":
			town = caravanai.TownDonwhang
		case "NPC_KT_SPECIAL":
			town = caravanai.TownHotan
		default:
			continue
		}
		cfg.Terminals[town] = caravanai.Waypoint{Town: town, Name: npc.Name, SpecialtyShop: npc.Codename, RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z), SafeZone: true}
	}
	cfg.TownStands = make(map[caravanai.TownID][]caravanai.Waypoint)
	for town, home := range cfg.Terminals {
		cfg.TownStands[town] = game.caravanStands(home)
	}
	if len(cfg.Terminals) != 3 {
		return fmt.Errorf("three shipped specialty shops are required")
	}
	// The Thieves' home: an open walkable courtyard spot in front of the
	// Thief Den's stolen-goods buyer (the NPC itself stands against the stairs).
	denRegion := caravanai.TownWaypoint(caravanai.TownThiefDen).RegionID
	for _, npc := range game.items.NpcRoster {
		if npc.Codename == caravanThiefDenNPC {
			raw := caravanai.Waypoint{Town: caravanai.TownThiefDen, Name: npc.Name, SpecialtyShop: npc.Codename, RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z)}
			cfg.Terminals[caravanai.TownThiefDen] = game.caravanWalkableNear(raw)
			denRegion = cfg.Terminals[caravanai.TownThiefDen].RegionID
			break
		}
	}
	var desertPost, tigerPost caravanai.Waypoint
	for _, npc := range game.items.NpcRoster {
		switch npc.Codename {
		case "NPC_WC_SPECIAL2":
			desertPost = caravanai.Waypoint{Name: npc.Name, RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z)}
		case "NPC_CH_SPECIAL2":
			tigerPost = caravanai.Waypoint{Name: npc.Name, RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z), Scenic: true}
		}
	}
	if desertPost.RegionID == 0 {
		return fmt.Errorf("desert trade road post unavailable")
	}
	// Route through open ground beside the post, clear of the NPC's scenery.
	desertPost = game.caravanWalkableNear(desertPost)
	cfg.Highway = make(map[[2]caravanai.TownID][]caravanai.Waypoint)
	cfg.Detours = make(map[[2]caravanai.TownID][]caravanai.Waypoint)
	cfg.Routes = make(map[[2]caravanai.TownID][][]caravanai.Waypoint)
	gates := make(map[[2]caravanai.TownID][]caravanai.Waypoint)
	for _, entry := range []struct {
		from, to   caravanai.TownID
		codes      [2]string
		outsideX   float64
		ferryProbe [2]string
		towardPost bool
	}{
		{caravanai.TownJangan, caravanai.TownDonwhang, [2]string{"NPC_CH_SOLDIER_WE1", "NPC_CH_SOLDIER_WE2"}, -128, [2]string{"GATE_NPC_CH_FERRY", "GATE_NPC_WC_FERRY"}, false},
		{caravanai.TownDonwhang, caravanai.TownJangan, [2]string{"NPC_WC_SOLDIER_EA1", "NPC_WC_SOLDIER_EA2"}, 128, [2]string{"GATE_NPC_WC_FERRY", "GATE_NPC_CH_FERRY"}, false},
		{caravanai.TownDonwhang, caravanai.TownHotan, [2]string{"NPC_WC_SOLDIER_WE1", "NPC_WC_SOLDIER_WE2"}, -128, [2]string{}, true},
		{caravanai.TownHotan, caravanai.TownDonwhang, [2]string{"NPC_KT_SOLDIER_EA1", "NPC_KT_SOLDIER_EA2"}, 128, [2]string{"GATE_NPC_KT_FERRY2", "GATE_NPC_WC_FERRY3"}, false},
	} {
		positions := []caravanai.Waypoint{}
		for _, code := range entry.codes {
			for _, npc := range game.items.NpcRoster {
				if npc.Codename == code {
					positions = append(positions, caravanai.Waypoint{RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z)})
					break
				}
			}
		}
		if len(positions) != 2 {
			return fmt.Errorf("caravan gate guards %v unavailable", entry.codes)
		}
		base := worldgeom.RegionXZ{RegionID: positions[0].RegionID, X: float64(positions[0].X), Z: float64(positions[0].Z)}
		dx, dz := worldgeom.Delta(base, worldgeom.RegionXZ{RegionID: positions[1].RegionID, X: float64(positions[1].X), Z: float64(positions[1].Z)})
		middle := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: base.RegionID, X: base.X + dx/2, Z: base.Z + dz/2})
		gate := caravanai.Waypoint{Name: string(entry.from) + " road gate", RegionID: middle.RegionID, X: float32(middle.X), Y: (positions[0].Y + positions[1].Y) / 2, Z: float32(middle.Z), SafeZone: true}
		stepX, stepZ := entry.outsideX, 0.0
		var aimXZ worldgeom.RegionXZ
		if entry.towardPost {
			aimXZ = worldgeom.RegionXZ{RegionID: desertPost.RegionID, X: float64(desertPost.X), Z: float64(desertPost.Z)}
		} else if npc, _, _, ok := game.items.ServerActorFerryRoute(entry.ferryProbe[0], entry.ferryProbe[1]); ok {
			aimXZ = worldgeom.RegionXZ{RegionID: npc.Spawn.RegionID, X: npc.Spawn.X, Z: npc.Spawn.Z}
		}
		// Hotan's east gate follows a raised bridge; aiming at the ferry leaves its deck.
		if aimXZ.RegionID != 0 && entry.from != caravanai.TownHotan {
			ax, az := worldgeom.Delta(middle, aimXZ)
			if norm := math.Hypot(ax, az); norm > 1 {
				stepX, stepZ = 128*ax/norm, 128*az/norm
			}
		}
		outside := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: middle.RegionID, X: middle.X + stepX, Z: middle.Z + stepZ})
		for mult := 2.0; mult <= 32.0 && game.items.CitySafeZoneAt(outside, denRegion); mult++ {
			outside = worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: middle.RegionID, X: middle.X + stepX*mult, Z: middle.Z + stepZ*mult})
		}
		outsideWp := game.caravanWalkableNear(caravanai.Waypoint{Name: string(entry.from) + " road", RegionID: outside.RegionID, X: float32(outside.X), Y: gate.Y, Z: float32(outside.Z)})
		if game.items.CitySafeZoneAt(worldgeom.RegionXZ{RegionID: outsideWp.RegionID, X: float64(outsideWp.X), Z: float64(outsideWp.Z)}, denRegion) {
			outside = worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: outside.RegionID, X: outside.X + stepX*2, Z: outside.Z + stepZ*2})
			outsideWp = game.caravanWalkableNear(caravanai.Waypoint{Name: string(entry.from) + " road", RegionID: outside.RegionID, X: float32(outside.X), Y: gate.Y, Z: float32(outside.Z)})
		}
		approach := []caravanai.Waypoint{gate}
		if entry.towardPost {
			// Leave Donwhang straight through its west gate before turning
			// south. Keep thief patrols outside the entire gate approach.
			approach = append(approach,
				caravanai.Waypoint{RoadBend: true, RegionID: 26264, X: 1828, Y: -105.67, Z: 1852, SafeZone: true},
				caravanai.Waypoint{RoadBend: true, RegionID: 26264, X: 1810.85, Y: -106.37, Z: 1834.85, SafeZone: true},
				caravanai.Waypoint{RoadBend: true, RegionID: 26264, X: 1753.42, Y: -74.19, Z: 487.08, SafeZone: true})
		}
		gates[[2]caravanai.TownID{entry.from, entry.to}] = append(approach, outsideWp)
	}
	// Bends sampled from the 1.150 walkable path between the west road
	// and Hounah. Direct travel sends each trader into a long terrain
	// search. Both crossings share this approach in either direction.
	desertRoad := []caravanai.Waypoint{
		{RegionID: 26008, X: 407.00, Y: -25.44, Z: 971.80},
		{RegionID: 25752, X: 1047.00, Y: 29.78, Z: 1817.40},
		{RegionID: 25752, X: 1559.00, Y: 3.27, Z: 464.00},
		{RegionID: 25752, X: 1815.00, Y: 1.62, Z: 149.20},
		{RegionID: 25497, X: 23.00, Y: 0.42, Z: 1523.60},
		{RegionID: 25240, X: 487.48, Y: 0.00, Z: 1824.48},
		{RegionID: 25240, X: 288.21, Y: 0.00, Z: 729.21},
		{RegionID: 25239, X: 1775.00, Y: 57.41, Z: 464.00},
		{RegionID: 25239, X: 70.81, Y: -0.02, Z: 544.19},
		{RegionID: 25238, X: 1237.66, Y: 10.84, Z: 526.66},
		{RegionID: 25238, X: 1047.00, Y: 75.89, Z: 384.20},
		{RegionID: 24981, X: 1687.00, Y: -2.30, Z: 1276.00},
		{RegionID: 24981, X: 1559.00, Y: -10.85, Z: 252.00},
		{RegionID: 24726, X: 535.00, Y: 30.68, Z: 1087.20},
		{RegionID: 24470, X: 635.97, Y: 47.55, Z: 1515.03},
		{RegionID: 24470, X: 1094.52, Y: 39.16, Z: 160.48},
		{RegionID: 23959, X: 1811.73, Y: 45.30, Z: 1363.27},
		{RegionID: 23960, X: 535.00, Y: 74.26, Z: 470.20},
		{RegionID: 23704, X: 55.96, Y: 245.13, Z: 1520.96},
		{RegionID: 23447, X: 407.00, Y: 349.72, Z: 1872.00},
		{RegionID: 23444, X: 1469.90, Y: 632.20, Z: 1782.90},
		{RegionID: 23444, X: 1559.00, Y: 509.34, Z: 1380.80},
		{RegionID: 23444, X: 1561.97, Y: 474.54, Z: 1357.03},
		{RegionID: 23445, X: 627.92, Y: 172.34, Z: 923.81},
	}
	for i := range desertRoad {
		desertRoad[i].RoadBend = true
	}
	// Walkable bends sampled from the 1.150 terrain from Jangan's west
	// road to each ticket seller. Only the subsequent ferry leg crosses
	// the river. Keep the two paths keyed by the departure NPC. A bend
	// stands clear of every object's outline: a tree on a slope walls
	// the road on its uphill side too (movement outlineBuried).
	janganApproach := map[string][]caravanai.Waypoint{
		"GATE_NPC_CH_FERRY": {
			{RoadBend: true, RegionID: 24997, X: 1740.00, Y: 77.81, Z: 1092.00},
			{RoadBend: true, RegionID: 24997, X: 1647.60, Y: 83.36, Z: 1090.00},
			{RoadBend: true, RegionID: 24995, X: 76.00, Y: 656.00, Z: 66.00},
			{RoadBend: true, RegionID: 24738, X: 384.40, Y: 767.72, Z: 450.00},
			{RoadBend: true, RegionID: 24481, X: 21.40, Y: 588.85, Z: 194.00},
			{RoadBend: true, RegionID: 24224, X: 1603.60, Y: 590.55, Z: 1858.00},
			{RoadBend: true, RegionID: 24224, X: 999.03, Y: 681.49, Z: 1629.03},
			{RoadBend: true, RegionID: 24224, X: 818.80, Y: 707.37, Z: 1474.00},
			{RoadBend: true, RegionID: 24223, X: 1853.15, Y: 974.80, Z: 1232.85},
			{RoadBend: true, RegionID: 24223, X: 1356.00, Y: 894.22, Z: 1793.00},
			{RoadBend: true, RegionID: 24479, X: 1549.34, Y: 897.55, Z: 515.34},
			{RoadBend: true, RegionID: 24479, X: 1687.29, Y: 792.31, Z: 1221.12},
		},
		"GATE_NPC_CH_FERRY2": {
			{RoadBend: true, RegionID: 25253, X: 1724.00, Y: 75.38, Z: 305.60},
			{RoadBend: true, RegionID: 25253, X: 1667.57, Y: 66.77, Z: 1161.43},
			{RoadBend: true, RegionID: 25253, X: 1203.09, Y: 71.97, Z: 1224.09},
			{RoadBend: true, RegionID: 25252, X: 1625.20, Y: 353.14, Z: 465.00},
			{RoadBend: true, RegionID: 25251, X: 1402.66, Y: 674.19, Z: 15.66},
			{RoadBend: true, RegionID: 24481, X: 1033.00, Y: 801.50, Z: 1793.00},
			{RoadBend: true, RegionID: 24481, X: 685.15, Y: 842.51, Z: 1090.15},
			{RoadBend: true, RegionID: 24481, X: 6.54, Y: 582.92, Z: 155.54},
			{RoadBend: true, RegionID: 24224, X: 1614.80, Y: 589.32, Z: 1873.00},
			{RoadBend: true, RegionID: 24224, X: 754.40, Y: 755.45, Z: 1489.00},
			{RoadBend: true, RegionID: 24223, X: 1881.20, Y: 978.79, Z: 1233.00},
			{RoadBend: true, RegionID: 24222, X: 1155.57, Y: 679.46, Z: 1801.43},
			{RoadBend: true, RegionID: 24478, X: 1022.45, Y: 782.23, Z: 244.78},
		},
	}
	links := []struct {
		from, to                                         caravanai.TownID
		source, target, alternateSource, alternateTarget string
	}{
		{caravanai.TownJangan, caravanai.TownDonwhang, "GATE_NPC_CH_FERRY", "GATE_NPC_WC_FERRY", "GATE_NPC_CH_FERRY2", "GATE_NPC_WC_FERRY2"},
		{caravanai.TownDonwhang, caravanai.TownJangan, "GATE_NPC_WC_FERRY", "GATE_NPC_CH_FERRY", "GATE_NPC_WC_FERRY2", "GATE_NPC_CH_FERRY2"},
		{caravanai.TownDonwhang, caravanai.TownHotan, "GATE_NPC_WC_FERRY3", "GATE_NPC_KT_FERRY2", "GATE_NPC_WC_FERRY4", "GATE_NPC_KT_FERRY3"},
		{caravanai.TownHotan, caravanai.TownDonwhang, "GATE_NPC_KT_FERRY2", "GATE_NPC_WC_FERRY3", "GATE_NPC_KT_FERRY3", "GATE_NPC_WC_FERRY4"},
	}
	for _, link := range links {
		for variant, pair := range [][2]string{{link.source, link.target}, {link.alternateSource, link.alternateTarget}} {
			npc, target, arrival, ok := game.items.ServerActorFerryRoute(pair[0], pair[1])
			if !ok {
				return fmt.Errorf("caravan ferry %s -> %s unavailable", pair[0], pair[1])
			}
			points := []caravanai.Waypoint{cfg.Terminals[link.from]}
			points = append(points, gates[[2]caravanai.TownID{link.from, link.to}]...)
			points = append(points, janganApproach[pair[0]]...)
			if link.from == caravanai.TownDonwhang && link.to == caravanai.TownHotan {
				points = append(points, desertRoad...)
				points = append(points, desertPost)
			}
			points = append(points,
				caravanai.Waypoint{Name: npc.Name, RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z), Chokepoint: true},
				caravanai.Waypoint{Name: pair[1], FerrySourceRef: npc.RefObjID, FerryTargetID: target, RegionID: arrival.RegionID, X: float32(arrival.X), Y: float32(arrival.Y), Z: float32(arrival.Z)})
			if link.from == caravanai.TownHotan && link.to == caravanai.TownDonwhang {
				points = append(points, desertPost)
				for i := len(desertRoad) - 1; i >= 0; i-- {
					points = append(points, desertRoad[i])
				}
			}
			entry := gates[[2]caravanai.TownID{link.to, link.from}]
			for i := len(entry) - 1; i >= 0; i-- {
				points = append(points, entry[i])
			}
			points = append(points, cfg.Terminals[link.to])
			key := [2]caravanai.TownID{link.from, link.to}
			if variant == 0 {
				cfg.Highway[key] = points
			} else {
				cfg.Detours[key] = points
			}
			cfg.Routes[key] = append(cfg.Routes[key], points)
		}
	}
	// Additional named trade routes so caravans spread across Dead Ravine,
	// Central-Tarim, Highland Oasis, and Tiger Mountain instead of all taking
	// one highway line.
	buildRoute := func(from, to caravanai.TownID, midBeforeFerry []caravanai.Waypoint, ferryFrom, ferryTo string, midAfterFerry []caravanai.Waypoint) ([]caravanai.Waypoint, bool) {
		npc, target, arrival, ok := game.items.ServerActorFerryRoute(ferryFrom, ferryTo)
		if !ok {
			return nil, false
		}
		points := []caravanai.Waypoint{cfg.Terminals[from]}
		points = append(points, gates[[2]caravanai.TownID{from, to}]...)
		if road := janganApproach[ferryFrom]; len(road) > 0 && len(midBeforeFerry) == 1 {
			// Visit the optional Tiger Mountain stop from the closest
			// road bend, then rejoin the same approach even if skipped.
			stop := midBeforeFerry[0]
			nearest := 0
			for i := range road {
				if caravanai.WaypointDistance(road[i], stop) < caravanai.WaypointDistance(road[nearest], stop) {
					nearest = i
				}
			}
			points = append(points, road[:nearest+1]...)
			points = append(points, stop)
			points = append(points, road[nearest:]...)
		} else {
			points = append(points, midBeforeFerry...)
		}
		points = append(points,
			caravanai.Waypoint{Name: npc.Name, RegionID: npc.Spawn.RegionID, X: float32(npc.Spawn.X), Y: float32(npc.Spawn.Y), Z: float32(npc.Spawn.Z), Chokepoint: true},
			caravanai.Waypoint{Name: ferryTo, FerrySourceRef: npc.RefObjID, FerryTargetID: target, RegionID: arrival.RegionID, X: float32(arrival.X), Y: float32(arrival.Y), Z: float32(arrival.Z)})
		points = append(points, midAfterFerry...)
		entry := gates[[2]caravanai.TownID{to, from}]
		for i := len(entry) - 1; i >= 0; i-- {
			points = append(points, entry[i])
		}
		points = append(points, cfg.Terminals[to])
		return points, true
	}
	deadRavineNorth := game.caravanWalkableWaypoint("Dead Ravine North", 24466)
	deadRavineMid := game.caravanWalkableWaypoint("Dead Ravine", 24209)
	deadRavineSouth := game.caravanWalkableWaypoint("Dead Ravine South", 23952)
	highlandOasis := game.caravanWalkableWaypoint("Highland Oasis", 24470)
	centralTarim := game.caravanWalkableWaypoint("Central-Tarim", 24211)
	northTigerMt := game.caravanWalkableWaypoint("North-Tiger Mt.", 24480)

	// Donwhang <-> Hotan: Dead Ravine pass (both ferries) + Central-Tarim.
	if deadRavineMid.RegionID != 0 && deadRavineSouth.RegionID != 0 {
		ravineDWToHT := []caravanai.Waypoint{}
		if highlandOasis.RegionID != 0 {
			ravineDWToHT = append(ravineDWToHT, highlandOasis)
		}
		if deadRavineNorth.RegionID != 0 {
			ravineDWToHT = append(ravineDWToHT, deadRavineNorth)
		}
		ravineDWToHT = append(ravineDWToHT, deadRavineMid, deadRavineSouth)
		ravineHTToDW := make([]caravanai.Waypoint, len(ravineDWToHT))
		for i := range ravineDWToHT {
			ravineHTToDW[len(ravineDWToHT)-1-i] = ravineDWToHT[i]
		}
		for _, ferries := range [][2]string{{"GATE_NPC_WC_FERRY3", "GATE_NPC_KT_FERRY2"}, {"GATE_NPC_WC_FERRY4", "GATE_NPC_KT_FERRY3"}} {
			if r, ok := buildRoute(caravanai.TownDonwhang, caravanai.TownHotan, ravineDWToHT, ferries[0], ferries[1], nil); ok {
				cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownHotan}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownHotan}], r)
			}
			if r, ok := buildRoute(caravanai.TownHotan, caravanai.TownDonwhang, nil, ferries[1], ferries[0], ravineHTToDW); ok {
				cfg.Routes[[2]caravanai.TownID{caravanai.TownHotan, caravanai.TownDonwhang}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownHotan, caravanai.TownDonwhang}], r)
			}
		}
	}
	if centralTarim.RegionID != 0 {
		if r, ok := buildRoute(caravanai.TownDonwhang, caravanai.TownHotan, []caravanai.Waypoint{centralTarim}, "GATE_NPC_WC_FERRY4", "GATE_NPC_KT_FERRY3", nil); ok {
			cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownHotan}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownHotan}], r)
		}
		if r, ok := buildRoute(caravanai.TownHotan, caravanai.TownDonwhang, nil, "GATE_NPC_KT_FERRY3", "GATE_NPC_WC_FERRY4", []caravanai.Waypoint{centralTarim}); ok {
			cfg.Routes[[2]caravanai.TownID{caravanai.TownHotan, caravanai.TownDonwhang}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownHotan, caravanai.TownDonwhang}], r)
		}
	}
	// Jangan <-> Donwhang: North-Tiger Mt. + Tiger Mountain Trade Post (Bandit Stronghold).
	if northTigerMt.RegionID != 0 {
		if r, ok := buildRoute(caravanai.TownJangan, caravanai.TownDonwhang, []caravanai.Waypoint{northTigerMt}, "GATE_NPC_CH_FERRY2", "GATE_NPC_WC_FERRY2", nil); ok {
			cfg.Routes[[2]caravanai.TownID{caravanai.TownJangan, caravanai.TownDonwhang}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownJangan, caravanai.TownDonwhang}], r)
		}
		if r, ok := buildRoute(caravanai.TownDonwhang, caravanai.TownJangan, nil, "GATE_NPC_WC_FERRY2", "GATE_NPC_CH_FERRY2", []caravanai.Waypoint{northTigerMt}); ok {
			cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownJangan}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownJangan}], r)
		}
	}
	if tigerPost.RegionID != 0 {
		if r, ok := buildRoute(caravanai.TownJangan, caravanai.TownDonwhang, []caravanai.Waypoint{tigerPost}, "GATE_NPC_CH_FERRY2", "GATE_NPC_WC_FERRY2", nil); ok {
			cfg.Routes[[2]caravanai.TownID{caravanai.TownJangan, caravanai.TownDonwhang}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownJangan, caravanai.TownDonwhang}], r)
		}
		if r, ok := buildRoute(caravanai.TownDonwhang, caravanai.TownJangan, nil, "GATE_NPC_WC_FERRY2", "GATE_NPC_CH_FERRY2", []caravanai.Waypoint{tigerPost}); ok {
			cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownJangan}] = append(cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, caravanai.TownJangan}], r)
		}
	}
	for _, routes := range []map[[2]caravanai.TownID][]caravanai.Waypoint{cfg.Highway, cfg.Detours} {
		for _, pair := range [][2]caravanai.TownID{{caravanai.TownJangan, caravanai.TownHotan}, {caravanai.TownHotan, caravanai.TownJangan}} {
			first, second := routes[[2]caravanai.TownID{pair[0], caravanai.TownDonwhang}], routes[[2]caravanai.TownID{caravanai.TownDonwhang, pair[1]}]
			routes[pair] = append(append([]caravanai.Waypoint(nil), first...), second[1:]...)
		}
	}
	for _, pair := range [][2]caravanai.TownID{{caravanai.TownJangan, caravanai.TownHotan}, {caravanai.TownHotan, caravanai.TownJangan}} {
		leg1 := cfg.Routes[[2]caravanai.TownID{pair[0], caravanai.TownDonwhang}]
		leg2 := cfg.Routes[[2]caravanai.TownID{caravanai.TownDonwhang, pair[1]}]
		for i, first := range leg1 {
			second := leg2[i%len(leg2)]
			cfg.Routes[pair] = append(cfg.Routes[pair], append(append([]caravanai.Waypoint(nil), first...), second[1:]...))
		}
		for j, second := range leg2 {
			if j < len(leg1) {
				continue
			}
			first := leg1[j%len(leg1)]
			cfg.Routes[pair] = append(cfg.Routes[pair], append(append([]caravanai.Waypoint(nil), first...), second[1:]...))
		}
	}
	return nil
}

func (game *gameplayPlane) caravanWalkableWaypoint(name string, regionID uint16) caravanai.Waypoint {
	if game.water == nil || game.movement == nil {
		return caravanai.Waypoint{Name: name, RegionID: regionID, X: 960, Z: 960, Scenic: true}
	}
	plane := movement.NewPlanes(game.movement, game.water).For(regionID)
	for _, coord := range [][2]float64{{960, 960}, {640, 960}, {1280, 960}, {960, 640}, {960, 1280}, {480, 480}, {1440, 1440}, {480, 1440}, {1440, 480}} {
		from := monster.Pose{RegionID: regionID, X: coord[0], Z: coord[1]}
		to := monster.Pose{RegionID: regionID, X: coord[0] + 4, Z: coord[1] + 4}
		path := plane.PlanPath(from, simulation.NavOwner{}, to)
		if path != nil && path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) == 0 {
			rest := path.Rest()
			return caravanai.Waypoint{Name: name, RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z), Scenic: true}
		}
	}
	return caravanai.Waypoint{}
}

func (game *gameplayPlane) caravanWalkableNear(origin caravanai.Waypoint) caravanai.Waypoint {
	if game.water == nil || game.movement == nil || origin.RegionID == 0 {
		return origin
	}
	plane := movement.NewPlanes(game.movement, game.water).For(origin.RegionID)
	openAt := func(x, y, z float64) (caravanai.Waypoint, bool) {
		from := monster.Pose{RegionID: origin.RegionID, X: x, Y: y, Z: z}
		for _, delta := range [][2]float64{{35, 0}, {-35, 0}, {0, 35}, {0, -35}} {
			to := monster.Pose{RegionID: origin.RegionID, X: x + delta[0], Y: y, Z: z + delta[1]}
			path := plane.PlanPath(from, simulation.NavOwner{}, to)
			if path == nil || path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
				return caravanai.Waypoint{}, false
			}
		}
		probe := plane.PlanPath(from, simulation.NavOwner{}, monster.Pose{RegionID: origin.RegionID, X: x + 2, Y: y, Z: z + 2})
		if probe == nil || probe.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
			return caravanai.Waypoint{}, false
		}
		rest := probe.Rest()
		out := origin
		out.RegionID, out.X, out.Y, out.Z = rest.RegionID, float32(rest.X), float32(rest.Y), float32(rest.Z)
		return out, true
	}
	if wp, ok := openAt(float64(origin.X), float64(origin.Y), float64(origin.Z)); ok {
		return wp
	}
	for _, radius := range []float64{50, 80, 110, 150, 200} {
		for step := 0; step < 16; step++ {
			angle := float64(step) * (2 * math.Pi / 16)
			cx := float64(origin.X) + radius*math.Cos(angle)
			cz := float64(origin.Z) + radius*math.Sin(angle)
			if wp, ok := openAt(cx, float64(origin.Y), cz); ok {
				return wp
			}
		}
	}
	return origin
}

/*
================
caravanFollowFerry

Only follow through an admitted native link from a nearby source ferry.
================
*/
func (game *gameplayPlane) caravanFollowFerry(division, name string, leader caravanai.Waypoint) (caravanai.Waypoint, bool) {
	if leader.FerryTargetID != 0 {
		return game.caravanFerry(division, name, leader.FerrySourceRef, leader.FerryTargetID)
	}
	codes := []string{"GATE_NPC_CH_FERRY", "GATE_NPC_CH_FERRY2", "GATE_NPC_WC_FERRY", "GATE_NPC_WC_FERRY2", "GATE_NPC_WC_FERRY3", "GATE_NPC_WC_FERRY4", "GATE_NPC_KT_FERRY2", "GATE_NPC_KT_FERRY3"}
	for _, from := range codes {
		for _, to := range codes {
			npc, target, arrival, ok := game.items.ServerActorFerryRoute(from, to)
			if !ok {
				continue
			}
			at := caravanai.Waypoint{RegionID: arrival.RegionID, X: float32(arrival.X), Y: float32(arrival.Y), Z: float32(arrival.Z)}
			if caravanai.WaypointDistance(at, leader) > 320 {
				continue
			}
			if next, ok := game.caravanFerry(division, name, npc.RefObjID, target); ok {
				return next, true
			}
		}
	}
	return caravanai.Waypoint{}, false
}
