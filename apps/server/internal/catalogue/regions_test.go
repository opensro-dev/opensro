/*
===========================================================================

regions_test.go - the Pharaoh Temple's dungeons are named regions on the shard that has them

The live unique board read "Unknown region" for Selket, Neith, Anubis,
Isis and Seth: their regions (0x800A-0x8010) are in neither client
table, so regions.json had no row. With SRO_PHARAOH_TEMPLE on the
catalogue names all seven; off, the native shard publishes none.

===========================================================================
*/
package catalogue

import "testing"

// The rooms the board's temple uniques stand in (region ids from the live
// feed of 2026-12-10) and the name each must read.
var templeRoomNames = map[uint16]string{
	32778: "Sanctum of Restriction",
	32779: "Sanctum of the Blue Eye",
	32780: "Sanctum of Punishment",
	32781: "Sanctum of Atonement",
	32783: "Sanctum of Dark",
	32784: "Pharaoh Temple",
}

// The temple's dungeon count: six sanctums and the Temple.
const templeDungeons = 7

/*
================
TestPortRegionsNameTheTemple
================
*/
func TestPortRegionsNameTheTemple(t *testing.T) {
	rows := PortRegions(true)
	if len(rows) != templeDungeons {
		t.Fatalf("temple regions = %d, want %d", len(rows), templeDungeons)
	}
	names := map[uint16]string{}
	for _, row := range rows {
		names[row.ID] = row.Name
	}
	for id, want := range templeRoomNames {
		if names[id] != want {
			t.Errorf("region %d = %q, want %q", id, names[id], want)
		}
	}
}

/*
================
TestPortRegionsEmptyOnTheNativeShard
================
*/
func TestPortRegionsEmptyOnTheNativeShard(t *testing.T) {
	rows := PortRegions(false)
	if rows == nil || len(rows) != 0 {
		t.Fatalf("native shard regions = %#v, want an empty list (never null in regions.json)", rows)
	}
}
