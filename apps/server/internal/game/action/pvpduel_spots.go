/*
===========================================================================

pvpduel_spots.go - where ranked duels are fought

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). Twenty-four open field
spots spread over the map, each in a battlefield region (the region's
player-combat flag, worldgeom.RegionPlayerCombat), on walkable terrain,
with the ground walkable 15 m out on both axes, the spot and every
side's marks outside every closed object and under no object deck, a
straight walk between any two opposing marks, and at least 70 m from
every monster nest (npcpos).
The centre height is also sent for each fighter. All four marks must
be within 10 cm of it, with a clear, level line between sides. The
game-data test checks those limits without terrain reads on match start.

The sides stand 15 m either side of the spot on the x axis, facing
each other; a 2v2 partner stands 4 m nearer the middle.

===========================================================================
*/

package action

import "opensro.online/server/internal/game/world/simulation"

// The marks around a spot, in world units (10 per metre).
const (
	// pvpDuelSideOffset is each side's distance from the spot.
	pvpDuelSideOffset = 150
	// pvpDuelPartnerStep brings a 2v2 partner nearer the middle.
	pvpDuelPartnerStep = 40
	// pvpDuelFaceEast and pvpDuelFaceWest are the client's headings
	// (0x10000 a full turn, 0 facing +x).
	pvpDuelFaceEast = 0
	pvpDuelFaceWest = 0x8000
)

// pvpDuelSpots are the duel grounds: region, x, terrain y, z.
var pvpDuelSpots = []simulation.Spawn{
	{RegionID: 0x556A, X: 1460, Y: 2095.4, Z: 300},  // sector 106,85
	{RegionID: 0x587D, X: 1120, Y: 662.5, Z: 960},   // sector 125,88
	{RegionID: 0x587E, X: 800, Y: 800.0, Z: 520},    // sector 126,88
	{RegionID: 0x597E, X: 800, Y: 800.0, Z: 1000},   // sector 126,89
	{RegionID: 0x597F, X: 400, Y: 800.0, Z: 1240},   // sector 127,89
	{RegionID: 0x5B89, X: 180, Y: -290.3, Z: 620},   // sector 137,91
	{RegionID: 0x5CA0, X: 1220, Y: 1416.1, Z: 1340}, // sector 160,92
	{RegionID: 0x5D74, X: 500, Y: 2242.0, Z: 380},   // sector 116,93
	{RegionID: 0x5F69, X: 200, Y: 3854.6, Z: 500},   // sector 105,95
	{RegionID: 0x5F97, X: 360, Y: -55.2, Z: 160},    // sector 151,95
	{RegionID: 0x5FAA, X: 760, Y: -21.9, Z: 160},    // sector 170,95
	{RegionID: 0x6046, X: 1000, Y: 1129.8, Z: 400},  // sector 70,96
	{RegionID: 0x5F87, X: 1760, Y: -286.9, Z: 500},  // sector 135,95
	{RegionID: 0x6166, X: 1500, Y: 596.6, Z: 320},   // sector 102,97
	{RegionID: 0x624B, X: 860, Y: -179.4, Z: 1100},  // sector 75,98
	{RegionID: 0x6361, X: 880, Y: 180.0, Z: 800},    // sector 97,99
	{RegionID: 0x655A, X: 440, Y: 0.0, Z: 1200},     // sector 90,101
	{RegionID: 0x6577, X: 1600, Y: 295.8, Z: 1620},  // sector 119,101
	{RegionID: 0x6584, X: 1680, Y: -413.1, Z: 200},  // sector 132,101
	{RegionID: 0x6768, X: 240, Y: 180.0, Z: 600},    // sector 104,103
	{RegionID: 0x6881, X: 1700, Y: 80.7, Z: 480},    // sector 129,104
	{RegionID: 0x6685, X: 920, Y: -55.8, Z: 1600},   // sector 133,102
	{RegionID: 0x644C, X: 300, Y: -43.5, Z: 280},    // sector 76,100
	{RegionID: 0x6C6B, X: 1380, Y: 180.0, Z: 180},   // sector 107,108
}

/*
================
pvpDuelMark

Where member index of side stands at spot: side 0 west of it facing
east, side 1 east facing west. A mark may cross into the next region;
the spawn frame folds it.
================
*/
func pvpDuelMark(spot, side, index int) simulation.Spawn {
	mark := pvpDuelSpots[spot]
	offset := float64(pvpDuelSideOffset - pvpDuelPartnerStep*index)
	mark.X -= offset
	mark.Angle = pvpDuelFaceEast
	if side == 1 {
		mark.X += 2 * offset
		mark.Angle = pvpDuelFaceWest
	}
	return simulation.NormalizeSpawnFrame(mark)
}
