/*
===========================================================================

regions.go - C8 regions.json: each world region's area and name

The rows come from the client's own region tables, so the Node stage fills
them: regioncode.txt names a region RN_<AREA>_<PLACE> (the area prefix is
the game's own grouping: ch, wc, oa, tk, kk, rm, ca, am, eu), and
textzonename gives the English name the minimap shows. This file owns the
row type, its schema, and the rows a port-only area adds that the client's
tables never name (PortRegions): the Pharaoh Temple's seven dungeons live
in regions 0x800A-0x8010, which neither table lists, so the live unique
board read "Unknown region" for the temple's five uniques.

===========================================================================
*/
package catalogue

import "opensro.online/server/internal/game/world/pharaohtemple"

/*
================
Region
================
*/
type Region struct {
	ID uint16 `json:"id"`
	// Area is the region code's area prefix, lower case ("wc").
	Area string `json:"area,omitempty"`
	// Place is the region code itself ("RN_WC_DUNHWANG").
	Place string `json:"place,omitempty"`
	Name  string `json:"name,omitempty"`
}

/*
================
RegionsFile
================
*/
type RegionsFile struct {
	Header
	Regions []Region `json:"regions"`
}

/*
================
AtlasFile

The world atlas: one WebP per region with minimap art, at
atlas/<x>x<z>.webp, where x is the region id's low byte and z its high
byte. A tile is TileSize pixels square and covers RegionSize world units,
north (higher z) up: a local position (x, z) is pixel
(x / RegionSize * TileSize, (RegionSize - z) / RegionSize * TileSize).
Filled by the Node stage from the client's minimap art.
================
*/
type AtlasFile struct {
	Header
	TileSize   int `json:"tileSize"`
	RegionSize int `json:"regionSize"`
	// Tiles are the [x, z] pairs that have a tile.
	Tiles [][2]int `json:"tiles"`
}

// atlasTileSize is the minimap art's size (every NTX1 tile is 256 square);
// atlasRegionSize the world units one region spans.
const (
	atlasTileSize   = 256
	atlasRegionSize = 1920
)

/*
================
NewAtlas

The atlas file before the Node stage lists its tiles.
================
*/
func NewAtlas(header Header) AtlasFile {
	return AtlasFile{Header: header, TileSize: atlasTileSize, RegionSize: atlasRegionSize, Tiles: [][2]int{}}
}

/*
================
PortRegions

The regions a port-only area adds, for the Node stage to keep where the
client's tables name nothing. Port-only, custom: the Pharaoh Temple's
dungeons, named by its identity table, only while SRO_PHARAOH_TEMPLE is
on (pharaohTemple); off, the native shard has no such region and the
list is empty.
================
*/
func PortRegions(pharaohTemple bool) []Region {
	rows := []Region{}
	if !pharaohTemple {
		return rows
	}
	for _, dungeon := range pharaohtemple.Dungeons() {
		rows = append(rows, Region{ID: dungeon.Region, Name: dungeon.Name})
	}
	return rows
}
