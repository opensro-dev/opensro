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
Y is the terrain height at the spot. Chosen once from the game data;
TestPvpDuelSpotsAreOpenField holds every row to those rules. Two rows
were moved on 2026-12-11 (0x6678 and 0x6B6D), whose one side stood
inside a closed object: the other side was held at its wall. 0x6781
was moved on 2026-12-12: its east side stood under a platform, and a
fighter sent to the terrain height landed beneath it.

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
	{RegionID: 0x5472, X: 1200, Y: 2107.5, Z: 200},  // sector 114,84
	{RegionID: 0x5581, X: 200, Y: 1539.8, Z: 400},   // sector 129,85
	{RegionID: 0x566A, X: 1600, Y: 5061.4, Z: 1000}, // sector 106,86
	{RegionID: 0x5970, X: 1600, Y: 3910.3, Z: 1200}, // sector 112,89
	{RegionID: 0x597E, X: 800, Y: 800.0, Z: 1000},   // sector 126,89
	{RegionID: 0x5C89, X: 200, Y: -601.3, Z: 1200},  // sector 137,92
	{RegionID: 0x5CA0, X: 1200, Y: 1432.0, Z: 1600}, // sector 160,92
	{RegionID: 0x5E73, X: 1600, Y: 4899.5, Z: 1000}, // sector 115,94
	{RegionID: 0x5F6A, X: 400, Y: 4211.8, Z: 1600},  // sector 106,95
	{RegionID: 0x5F97, X: 400, Y: -55.3, Z: 200},    // sector 151,95
	{RegionID: 0x5FAA, X: 600, Y: -14.6, Z: 200},    // sector 170,95
	{RegionID: 0x6046, X: 1000, Y: 1129.8, Z: 400},  // sector 70,96
	{RegionID: 0x6087, X: 1600, Y: -122.7, Z: 200},  // sector 135,96
	{RegionID: 0x6165, X: 800, Y: 214.7, Z: 800},    // sector 101,97
	{RegionID: 0x634B, X: 1600, Y: -11.1, Z: 1600},  // sector 75,99
	{RegionID: 0x6460, X: 1400, Y: 250.8, Z: 1400},  // sector 96,100
	{RegionID: 0x655A, X: 200, Y: 38.2, Z: 1200},    // sector 90,101
	{RegionID: 0x6577, X: 1600, Y: 295.8, Z: 1600},  // sector 119,101
	{RegionID: 0x6585, X: 1200, Y: -232.4, Z: 600},  // sector 133,101
	{RegionID: 0x6768, X: 400, Y: 246.0, Z: 400},    // sector 104,103
	{RegionID: 0x6781, X: 1700, Y: 82.2, Z: 1800},   // sector 129,103
	{RegionID: 0x695F, X: 200, Y: 386.7, Z: 200},    // sector 95,105
	{RegionID: 0x6A75, X: 1400, Y: 142.7, Z: 600},   // sector 117,106
	{RegionID: 0x6B6A, X: 1800, Y: 180.4, Z: 400},   // sector 106,107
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
