/*
===========================================================================

wiring_caravanstops.go - the optional stops and the roads that reach them

The named detours (Dead Ravine, Central-Tarim, North-Tiger Mt., the Tiger
Mountain trade post) spread the caravans over the map. A trader skips an
optional stop after standing still for 4 s, and one road search needs far
longer than that across open country, so a stop is only visited when bends
lead to it. Port-only, like the caravans.

The stops used to be the first of nine fixed points in the region with four
free units beside it. Nothing checked that a road led there, and every one of
them was silently skipped (#6884).

Every leg below is a straight walk on the 1.150 terrain in both directions,
at a slope of at most 1. Each road is written once, away from its town; the
return trip walks it reversed. TestCaravanRoutesReachOptionalStops walks
them all.

===========================================================================
*/
package main

import (
	"slices"

	"opensro.online/server/internal/game/caravanai"
)

const (
	// desertRoad's first bends, up to the one beside the Highland Oasis,
	// where the ravine and Tarim roads leave it.
	desertBendsToOasis = 15
	// The second ferry approach's first bends, up to where the road to
	// the trade post and the road over North-Tiger Mt. leave it.
	ferryBendsToTradePost = 9
	ferryBendsToTiger     = 11
)

var (
	stopHighlandOasis   = caravanai.Waypoint{Name: "Highland Oasis", RegionID: 24470, X: 960.00, Y: 19.76, Z: 960.00, Scenic: true}
	stopDeadRavineNorth = caravanai.Waypoint{Name: "Dead Ravine North", RegionID: 24466, X: 960.00, Y: 1156.43, Z: 960.00, Scenic: true}
	stopDeadRavine      = caravanai.Waypoint{Name: "Dead Ravine", RegionID: 24209, X: 896.00, Y: 1120.27, Z: 768.00, Scenic: true}
	stopDeadRavineSouth = caravanai.Waypoint{Name: "Dead Ravine South", RegionID: 23952, X: 1088.00, Y: -13.54, Z: 960.00, Scenic: true}
	stopCentralTarim    = caravanai.Waypoint{Name: "Central-Tarim", RegionID: 24211, X: 960.00, Y: 1100.73, Z: 960.00, Scenic: true}
	stopNorthTigerMt    = caravanai.Waypoint{Name: "North-Tiger Mt.", RegionID: 24480, X: 192.00, Y: 720.80, Z: 1664.00, Scenic: true}
)

// Highland Oasis to Dead Ravine North.
var bendsOasisToRavineNorth = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23959, X: 1408.00, Y: 46.02, Z: 1792.00},
	{RegionID: 23960, X: 448.00, Y: 98.02, Z: 640.00},
	{RegionID: 23960, X: 448.00, Y: 119.44, Z: 0.00},
	{RegionID: 23704, X: 192.00, Y: 250.29, Z: 1664.00},
	{RegionID: 23703, X: 1728.00, Y: 246.83, Z: 1280.00},
	{RegionID: 23703, X: 1472.00, Y: 247.96, Z: 1024.00},
	{RegionID: 23702, X: 1536.00, Y: 509.25, Z: 1792.00},
	{RegionID: 24213, X: 320.00, Y: 971.03, Z: 64.00},
	{RegionID: 24213, X: 192.00, Y: 945.19, Z: 192.00},
	{RegionID: 24212, X: 1216.00, Y: 904.62, Z: 768.00},
	{RegionID: 24212, X: 192.00, Y: 1113.43, Z: 1792.00},
	{RegionID: 24467, X: 1408.00, Y: 1096.84, Z: 448.00},
	{RegionID: 24467, X: 0.00, Y: 1097.32, Z: 1408.00},
})

// Dead Ravine North to Dead Ravine.
var bendsRavineNorthToRavine = surveyedBends([]caravanai.Waypoint{
	{RegionID: 24466, X: 320.00, Y: 999.97, Z: 1280.00},
	{RegionID: 24465, X: 384.00, Y: 961.18, Z: 1280.00},
	{RegionID: 24465, X: 192.00, Y: 999.22, Z: 1024.00},
	{RegionID: 24464, X: 1792.00, Y: 1072.52, Z: 384.00},
	{RegionID: 24209, X: 384.00, Y: 1030.16, Z: 1152.00},
	{RegionID: 24209, X: 640.00, Y: 1099.88, Z: 896.00},
})

// Dead Ravine down to Dead Ravine South, 1,130 units below its rim:
// the way down is the pass south of the desert road.
var bendsRavineToRavineSouth = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23953, X: 1536.00, Y: 1109.93, Z: 192.00},
	{RegionID: 23697, X: 1856.00, Y: 984.79, Z: 512.00},
	{RegionID: 23698, X: 256.00, Y: 891.72, Z: 256.00},
	{RegionID: 23443, X: 1280.00, Y: 614.18, Z: 1792.00},
	{RegionID: 23444, X: 128.00, Y: 626.45, Z: 1792.00},
	{RegionID: 23444, X: 448.00, Y: 631.16, Z: 1792.00},
	{RegionID: 23444, X: 896.00, Y: 630.71, Z: 1216.00},
	{RegionID: 23188, X: 896.00, Y: 730.86, Z: 448.00},
	{RegionID: 23188, X: 832.00, Y: 750.43, Z: 384.00},
	{RegionID: 23188, X: 576.00, Y: 716.39, Z: 256.00},
	{RegionID: 23185, X: 1536.00, Y: 540.85, Z: 768.00},
	{RegionID: 23185, X: 1472.00, Y: 464.02, Z: 832.00},
	{RegionID: 23185, X: 704.00, Y: 217.64, Z: 1088.00},
	{RegionID: 23184, X: 1664.00, Y: 122.37, Z: 1344.00},
	{RegionID: 23184, X: 1408.00, Y: 144.95, Z: 1600.00},
	{RegionID: 23952, X: 1152.00, Y: -12.79, Z: 896.00},
})

// Dead Ravine South to Donwhang's first Hotan ferry (GATE_NPC_WC_FERRY3).
var bendsRavineSouthToFerry3 = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23952, X: 1152.00, Y: 14.30, Z: 256.00},
	{RegionID: 23696, X: 1152.00, Y: 19.34, Z: 1216.00},
	{RegionID: 23696, X: 512.00, Y: 63.31, Z: 704.00},
	{RegionID: 23696, X: 256.00, Y: 40.71, Z: 448.00},
	{RegionID: 23439, X: 320.00, Y: 10.54, Z: 1728.00},
})

// Dead Ravine South to Donwhang's second Hotan ferry (GATE_NPC_WC_FERRY4).
var bendsRavineSouthToFerry4 = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23952, X: 1152.00, Y: 14.30, Z: 256.00},
	{RegionID: 23440, X: 1152.00, Y: 95.58, Z: 1792.00},
	{RegionID: 23183, X: 1152.00, Y: -21.06, Z: 1792.00},
	{RegionID: 23183, X: 384.00, Y: -57.18, Z: 896.00},
})

// The desert road's bend beside the Highland Oasis to Central-Tarim.
var bendsDesertToTarim = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23959, X: 1408.00, Y: 46.02, Z: 1792.00},
	{RegionID: 23960, X: 448.00, Y: 98.02, Z: 640.00},
	{RegionID: 23960, X: 448.00, Y: 119.44, Z: 0.00},
	{RegionID: 23704, X: 192.00, Y: 250.29, Z: 1664.00},
	{RegionID: 23703, X: 1728.00, Y: 246.83, Z: 1280.00},
	{RegionID: 23703, X: 1472.00, Y: 247.96, Z: 1024.00},
	{RegionID: 23702, X: 1536.00, Y: 509.25, Z: 1792.00},
	{RegionID: 23702, X: 1472.00, Y: 518.37, Z: 1792.00},
	{RegionID: 23957, X: 1408.00, Y: 901.53, Z: 960.00},
	{RegionID: 23956, X: 1280.00, Y: 886.05, Z: 1792.00},
	{RegionID: 24212, X: 1152.00, Y: 901.93, Z: 0.00},
	{RegionID: 24212, X: 960.00, Y: 987.38, Z: 192.00},
	{RegionID: 24212, X: 896.00, Y: 1033.48, Z: 192.00},
	{RegionID: 24212, X: 448.00, Y: 1097.75, Z: 320.00},
	{RegionID: 24211, X: 1472.00, Y: 1093.79, Z: 448.00},
})

// Central-Tarim to GATE_NPC_WC_FERRY4.
var bendsTarimToFerry4 = surveyedBends([]caravanai.Waypoint{
	{RegionID: 24212, X: 512.00, Y: 1059.24, Z: 512.00},
	{RegionID: 24212, X: 704.00, Y: 1100.64, Z: 320.00},
	{RegionID: 24212, X: 832.00, Y: 1069.60, Z: 192.00},
	{RegionID: 23956, X: 960.00, Y: 894.53, Z: 1344.00},
	{RegionID: 23700, X: 896.00, Y: 629.65, Z: 512.00},
	{RegionID: 23700, X: 512.00, Y: 631.00, Z: 128.00},
	{RegionID: 23444, X: 576.00, Y: 631.94, Z: 1600.00},
	{RegionID: 23444, X: 896.00, Y: 630.71, Z: 1216.00},
	{RegionID: 23188, X: 896.00, Y: 730.86, Z: 448.00},
	{RegionID: 23188, X: 832.00, Y: 750.43, Z: 384.00},
	{RegionID: 23188, X: 576.00, Y: 716.39, Z: 256.00},
	{RegionID: 23185, X: 1536.00, Y: 540.85, Z: 768.00},
	{RegionID: 23185, X: 1472.00, Y: 464.02, Z: 832.00},
	{RegionID: 23185, X: 704.00, Y: 217.64, Z: 1088.00},
})

// The second ferry approach up to North-Tiger Mt.
var bendsFerryRoadToTiger = surveyedBends([]caravanai.Waypoint{
	{RegionID: 24223, X: 1664.00, Y: 985.31, Z: 1472.00},
	{RegionID: 24223, X: 1408.00, Y: 898.56, Z: 1728.00},
	{RegionID: 24479, X: 1664.00, Y: 790.62, Z: 1216.00},
})

// North-Tiger Mt. back down to the same approach.
var bendsTigerToFerryRoad = surveyedBends([]caravanai.Waypoint{
	{RegionID: 24479, X: 704.00, Y: 865.90, Z: 256.00},
	{RegionID: 24479, X: 448.00, Y: 920.25, Z: 0.00},
	{RegionID: 24222, X: 1408.00, Y: 699.16, Z: 1728.00},
})

// The second ferry approach to the Tiger Mountain trade post.
var bendsFerryRoadToTradePost = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23969, X: 1216.00, Y: 1059.80, Z: 640.00},
	{RegionID: 23969, X: 1472.00, Y: 1151.25, Z: 384.00},
	{RegionID: 23969, X: 1664.00, Y: 1357.47, Z: 192.00},
	{RegionID: 23969, X: 1600.00, Y: 1370.56, Z: 192.00},
	{RegionID: 23969, X: 1472.00, Y: 1381.40, Z: 64.00},
	{RegionID: 23457, X: 1472.00, Y: 1384.50, Z: 1856.00},
	{RegionID: 23457, X: 1408.00, Y: 1381.86, Z: 1792.00},
	{RegionID: 23457, X: 896.00, Y: 1378.78, Z: 1856.00},
})

// The trade post to Jangan's second ferry (GATE_NPC_CH_FERRY2).
var bendsTradePostToFerry2 = surveyedBends([]caravanai.Waypoint{
	{RegionID: 23711, X: 1280.00, Y: 1382.51, Z: 512.00},
	{RegionID: 23711, X: 384.00, Y: 1377.62, Z: 0.00},
	{RegionID: 23455, X: 256.00, Y: 1371.83, Z: 1792.00},
	{RegionID: 23455, X: 128.00, Y: 1369.00, Z: 1792.00},
	{RegionID: 24478, X: 640.00, Y: 582.87, Z: 448.00},
	{RegionID: 24734, X: 384.00, Y: 48.90, Z: 1536.00},
})

/*
================
surveyedBends

Marks points as road bends: a trader always walks them.
================
*/
func surveyedBends(points []caravanai.Waypoint) []caravanai.Waypoint {
	for i := range points {
		points[i].RoadBend = true
	}
	return points
}

/*
================
reversedRoad

The same road walked back, in a slice of its own.
================
*/
func reversedRoad(road []caravanai.Waypoint) []caravanai.Waypoint {
	back := slices.Clone(road)
	slices.Reverse(back)
	return back
}

/*
================
ravineRoad

Donwhang's desert road, the Highland Oasis and the three ravine stops, then
down to the ferry toFerry leads to.
================
*/
func ravineRoad(desertRoad, toFerry []caravanai.Waypoint) []caravanai.Waypoint {
	return slices.Concat(desertRoad[:desertBendsToOasis],
		[]caravanai.Waypoint{stopHighlandOasis}, bendsOasisToRavineNorth,
		[]caravanai.Waypoint{stopDeadRavineNorth}, bendsRavineNorthToRavine,
		[]caravanai.Waypoint{stopDeadRavine}, bendsRavineToRavineSouth,
		[]caravanai.Waypoint{stopDeadRavineSouth}, toFerry)
}

/*
================
tarimRoad

Donwhang's desert road, then Central-Tarim and down to GATE_NPC_WC_FERRY4.
================
*/
func tarimRoad(desertRoad []caravanai.Waypoint) []caravanai.Waypoint {
	return slices.Concat(desertRoad[:desertBendsToOasis], bendsDesertToTarim,
		[]caravanai.Waypoint{stopCentralTarim}, bendsTarimToFerry4)
}

/*
================
tigerRoad

Jangan's second ferry approach with North-Tiger Mt. on the way.
================
*/
func tigerRoad(approach []caravanai.Waypoint) []caravanai.Waypoint {
	return slices.Concat(approach[:ferryBendsToTiger], bendsFerryRoadToTiger,
		[]caravanai.Waypoint{stopNorthTigerMt}, bendsTigerToFerryRoad, approach[ferryBendsToTiger:])
}

/*
================
tradePostRoad

Jangan's second ferry approach as far as the mountain, then over it past
the trade post at post.
================
*/
func tradePostRoad(approach []caravanai.Waypoint, post caravanai.Waypoint) []caravanai.Waypoint {
	return slices.Concat(approach[:ferryBendsToTradePost], bendsFerryRoadToTradePost,
		[]caravanai.Waypoint{post}, bendsTradePostToFerry2)
}
