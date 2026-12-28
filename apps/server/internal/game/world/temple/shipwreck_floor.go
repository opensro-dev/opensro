/*
===========================================================================

shipwreck_floor.go - the regions the two Shipwreck maps cover

===========================================================================
*/

package temple

// The region rows name both maps: GOD_WRECK_OUT is the western block of
// sectors, GOD_WRECK_IN the eastern one, over the same rows.
const (
	shipwreckOutFirstX = 220
	shipwreckOutLastX  = 235
	shipwreckInFirstX  = 237
	shipwreckInLastX   = 252
	shipwreckFirstY    = 104
	shipwreckLastY     = 117
	// A region id carries its sector row in the high byte.
	sectorRowShift = 8
)

/*
================
ShipwreckRegions

Every region of both maps. The whole ship is object-nav deck above the
sea bed, with no walkable way down. The enter-world stranded rescue reads
that as a trap and told each arrival's client it stood on the sea bed,
about 1000 units under the deck the server kept it on. Nothing walks on
the bed either, so there is no spot here the rescue could improve: the
composition root exempts the regions
(movement.WaterValidator.ExemptStrandedRescue).
================
*/
func ShipwreckRegions() []uint16 {
	var regions []uint16
	for y := shipwreckFirstY; y <= shipwreckLastY; y++ {
		regions = appendSectorRow(regions, shipwreckOutFirstX, shipwreckOutLastX, y)
		regions = appendSectorRow(regions, shipwreckInFirstX, shipwreckInLastX, y)
	}
	return regions
}

/*
================
appendSectorRow
================
*/
func appendSectorRow(regions []uint16, firstX, lastX, y int) []uint16 {
	for x := firstX; x <= lastX; x++ {
		regions = append(regions, uint16(y<<sectorRowShift|x))
	}
	return regions
}
