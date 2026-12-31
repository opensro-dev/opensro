/*
===========================================================================

guidearea.go - the world map guide's hunting grounds, for the server

Port-only, custom (SRO_SERVER_MISSIONS). The v1.696 world map guide
(scripts/vsro/import_v1696_worldmap_guide.py, worldmap-guide.json on the
client) paints each field monster's hunting ground as page tiles of
FieldPerTile x FieldPerTile regions. A Server Mission that marks a
ground on the map places its chests inside one of those tiles, so the
client's tint always covers them (owner, 2026-12-22). The table is
generated from the built guide (guidearea_generated.go); its test
fails when the two drift.

===========================================================================
*/
package guidearea

// A region id's axes: x in the low byte, z in the high.
const (
	regionAxisMask = 0xff
	regionAxisBits = 8
)

/*
================
Tile

One guide tile of the field page, named by the sector the guide gives
it (the page's own sector numbering).
================
*/
type Tile struct {
	SX, SY int
}

/*
================
Tiles

The field page tiles painted for the monster (nil: the guide does not
place it on the field page).
================
*/
func Tiles(codename string) []Tile {
	return fieldTiles[codename]
}

/*
================
Tile.Centre

The region whose south-west corner is the tile's middle: two regions in
from its west edge and two up from its south edge. A ground's public map
point (no chest's), always inside the tile the client tints.
================
*/
func (t Tile) Centre() uint16 {
	west, north := t.edges()
	return uint16((north-FieldPerTile/2)<<regionAxisBits | (west + FieldPerTile/2))
}

/*
================
Tile.edges

The tile's west region column and the region row just past its north
edge, as the client's tileWorld places it.
================
*/
func (t Tile) edges() (west, north int) {
	west = fieldOriginX + (t.SX-fieldOriginX)/FieldPerTile*FieldPerTile
	north = fieldOriginY + 1 - (fieldOriginY-t.SY)/FieldPerTile*FieldPerTile
	return west, north
}

/*
================
Tile.Holds

Whether the region lies in the tile: the tile spans FieldPerTile regions
east from its west edge and FieldPerTile regions south from its north
edge, as the client's tileWorld places it.
================
*/
func (t Tile) Holds(regionID uint16) bool {
	west, north := t.edges()
	rx, rz := int(regionID&regionAxisMask), int(regionID>>regionAxisBits)
	return rx >= west && rx < west+FieldPerTile && rz < north && rz >= north-FieldPerTile
}
