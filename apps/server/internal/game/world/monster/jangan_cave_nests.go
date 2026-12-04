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
cap. cmd/tools/jangan-cave-nests generated the table from the floors'
walkable meshes: an anchor is a walkable cell centre at least 500 units
from every nest, the copy is the nearest ordinary nest of the floor, and
its cap is half that nest's, at least 3. A copy stands alone: it leaves
its source's hive, so it neither shares nor reshapes that hive's density.
Off or unset is native.

===========================================================================
*/
package monster

import (
	_ "embed"
	"fmt"
	"os"
	"strconv"
	"strings"
)

// EnvJanganCaveExtraNests turns the extra tomb nests on ("on", "1", "true").
const EnvJanganCaveExtraNests = "SRO_JANGAN_CAVE_EXTRA_NESTS"

// caveExtraNestColumns is a row's width: the source nest's key (codename,
// region, x, y, z), the copy's anchor (x, y, z) and its live cap.
const caveExtraNestColumns = 9

//go:embed data/jangan_cave_extra_nests.tsv
var janganCaveExtraNestsTSV string

// janganCaveExtraNests is the embedded table, validated at package init:
// a bad row is a build defect.
var janganCaveExtraNests = mustParseCaveExtraNests(janganCaveExtraNestsTSV)

/*
================
caveExtraNest

One copy: the native nest it clones and where it stands.
================
*/
type caveExtraNest struct {
	source   populationEvidenceKey
	x, y, z  float64
	maxCount int
}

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
mustParseCaveExtraNests
================
*/
func mustParseCaveExtraNests(data string) []caveExtraNest {
	var rows []caveExtraNest
	for number, line := range strings.Split(data, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		row, err := parseCaveExtraNest(line)
		if err != nil {
			panic(fmt.Sprintf("jangan cave extra nests line %d: %v", number+1, err))
		}
		rows = append(rows, row)
	}
	return rows
}

/*
================
parseCaveExtraNest
================
*/
func parseCaveExtraNest(line string) (caveExtraNest, error) {
	cols := strings.Split(line, "\t")
	if len(cols) != caveExtraNestColumns {
		return caveExtraNest{}, fmt.Errorf("want %d columns, got %d", caveExtraNestColumns, len(cols))
	}
	region, err := strconv.ParseUint(cols[1], 10, 16)
	if err != nil {
		return caveExtraNest{}, fmt.Errorf("region %q: %w", cols[1], err)
	}
	var values [6]float64
	for i := range values {
		if values[i], err = strconv.ParseFloat(cols[2+i], 64); err != nil {
			return caveExtraNest{}, fmt.Errorf("coordinate %q: %w", cols[2+i], err)
		}
	}
	maxCount, err := strconv.Atoi(cols[8])
	if err != nil || maxCount < 1 {
		return caveExtraNest{}, fmt.Errorf("cap %q: want a positive count", cols[8])
	}
	return caveExtraNest{
		source:   evidenceKey(cols[0], uint16(region), values[0], values[1], values[2]),
		x:        values[3],
		y:        values[4],
		z:        values[5],
		maxCount: maxCount,
	}, nil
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
	return t.withCaveExtraNests(janganCaveExtraNests)
}

/*
================
Template.withCaveExtraNests
================
*/
func (t Template) withCaveExtraNests(rows []caveExtraNest) (Template, error) {
	sources := make(map[populationEvidenceKey]NestRow, len(t.Nests))
	for _, nest := range t.Nests {
		sources[evidenceKey(t.Refs[nest.RefObjID].Codename, nest.RegionID, nest.X, nest.Y, nest.Z)] = nest
	}
	copies := make([]NestRow, 0, len(rows))
	for _, row := range rows {
		nest, ok := sources[row.source]
		if !ok {
			return Template{}, fmt.Errorf("%s: no tomb nest %s in region %d to copy", EnvJanganCaveExtraNests, row.source.Codename, row.source.RegionID)
		}
		nest.NestID = 0
		nest.X, nest.Y, nest.Z = row.x, row.y, row.z
		nest.MaxCount, nest.PolicyPinned = row.maxCount, true
		nest.HiveKey, nest.HiveMaxCount, nest.HiveOrder, nest.HiveDensity = "", 0, 0, HiveDensityPolicy{}
		copies = append(copies, nest)
	}
	return t.WithAdditionalNests(copies), nil
}
