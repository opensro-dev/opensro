/*
===========================================================================

jangan_cave_nests.go - extra nests in the Ch'in Tomb floors' gaps (port-only, not native)

Players find the Jangan cave floors empty between camps: the native tomb
nests (data/qinshi_tomb_nests.tsv, ISRO-R's Tab_RefNest_Back) stand in
clumps, and a walkable gap of 700 to 2,000 units often lies between two
of them, where Roc Mountain's nests stand 60 to 150 units apart.

SRO_JANGAN_CAVE_EXTRA_NESTS on appends data/jangan_cave_extra_nests.tsv:
each row copies one native tomb nest (same monster, tactics, radii,
respawn and champion odds) to an anchor in such a gap, with its own live
cap (nest_copies.go). cmd/tools/extra-nests generated the table from the floors'
walkable meshes: an anchor is a walkable cell centre at least 500 units
from every nest, the copy is the nearest ordinary nest of the floor, and
its table cap starts at half that nest's, at least 3. At boot we budget
these extra slots against nearby camps. Off or unset is native.

===========================================================================
*/
package monster

import (
	_ "embed"
	"os"
	"sort"
	"strings"
)

// EnvJanganCaveExtraNests turns the extra tomb nests on ("on", "1", "true").
const EnvJanganCaveExtraNests = "SRO_JANGAN_CAVE_EXTRA_NESTS"

// A gap is roughly 50 m wide. Two 40 m generation discs can overlap
// across it. Match extra-nests' double height weight for stacked rooms.
const (
	caveCopyReach     = 350 // 35 m from an extra anchor, before natural roaming
	caveOverlapReach  = 800
	caveHeightWeight  = 2
	caveMaxOffset     = 3
	caveNativePerSlot = 8
)

//go:embed data/jangan_cave_extra_nests.tsv
var janganCaveExtraNestsTSV string

// janganCaveExtraNests is the embedded table, validated at package init:
// a bad row is a build defect.
var janganCaveExtraNests = mustParseNestCopies("jangan cave extra nests", janganCaveExtraNestsTSV)

/*
================
JanganCaveExtraNestsEnabled
================
*/
func JanganCaveExtraNestsEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJanganCaveExtraNests))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
Template.WithJanganCaveExtraNests

The template with the embedded copies appended while enabled. It runs
after the Qin-Shi tomb layer (WithQinShiTomb): a copy whose source nest
is missing refuses the boot, since the table was made for that layer.
================
*/
func (t Template) WithJanganCaveExtraNests(enabled bool) (Template, error) {
	if !enabled {
		return t, nil
	}
	result, err := t.withNestCopies(EnvJanganCaveExtraNests, t.balanceCaveCopies(janganCaveExtraNests), nil)
	if err != nil {
		return Template{}, err
	}
	// The sources can scatter beyond the next anchor. Keep the extra
	// camp within pulling distance while preserving its roaming leash.
	limitCaveSpread(result.Nests[len(t.Nests):])
	return result, nil
}

/*
================
limitCaveSpread
================
*/
func limitCaveSpread(copies []NestRow) {
	for index := range copies {
		copies[index].GenerateRadius = min(copies[index].GenerateRadius, caveCopyReach)
	}
}

type caveSpot struct {
	index, offset int
}

/*
================
Template.balanceCaveCopies

Share each floor's existing supplemental slots across its walkable
anchors. Sites overlapping an existing camp need up to three fewer,
and isolated sites get first choice of the remainder. Read only the
original index at boot. Never change a native nest or the source table.
================
*/
func (t Template) balanceCaveCopies(source []nestCopy) []nestCopy {
	rows := append([]nestCopy(nil), source...)
	floors := make(map[uint16][]caveSpot)
	for index, row := range rows {
		spot := caveSpot{index, t.caveCrowding(row)}
		floors[row.region] = append(floors[row.region], spot)
	}
	for _, spots := range floors {
		shareCaveSlots(rows, spots)
	}
	return rows
}

/*
================
shareCaveSlots
================
*/
func shareCaveSlots(rows []nestCopy, spots []caveSpot) {
	sort.SliceStable(spots, func(a, b int) bool { return spots[a].offset < spots[b].offset })
	total := 0
	for _, spot := range spots {
		total += rows[spot.index].maxCount
	}
	// Even a future table with only one slot per site must stay live.
	maxOffset := total/len(spots) - 1
	for i := range spots {
		spots[i].offset = min(spots[i].offset, maxOffset)
		total += spots[i].offset
	}
	for rank, spot := range spots {
		count := total/len(spots) - spot.offset
		if rank < total%len(spots) {
			count++
		}
		rows[spot.index].maxCount = count
	}
}

/*
================
Template.caveCrowding
================
*/
func (t Template) caveCrowding(row nestCopy) int {
	nearby := 0
	for _, index := range t.nestsByRegion[row.region] {
		n := &t.Nests[index]
		dx, dy, dz := row.x-n.X, caveHeightWeight*(row.y-n.Y), row.z-n.Z
		if dx*dx+dy*dy+dz*dz > caveOverlapReach*caveOverlapReach || !n.Respawn || NestIsUnique(*n, t.Refs[n.RefObjID]) {
			continue
		}
		nearby += n.InstanceLimit()
	}
	return min(caveMaxOffset, nearby/caveNativePerSlot)
}
