/*
===========================================================================

nest_copies.go - embedded tables of nest copies (port-only, not native)

The extra-nest switches (SRO_JANGAN_CAVE_EXTRA_NESTS, jangan_cave_nests.go;
SRO_ALEXANDRIA_EXTRA_NESTS, alexandria_nests.go) append copies of native
nests standing where the native population leaves long empty ground.
Each row names its source nest by the population evidence key (codename,
region, anchor) and gives the copy's region, anchor and live cap; the copy
keeps the source's monster, tactics, radii, respawn and champion odds.
cmd/tools/extra-nests generates both tables from the game data.

===========================================================================
*/
package monster

import (
	"fmt"
	"strconv"
	"strings"
)

// nestCopyColumns is a row's width: the source nest's key (codename,
// region, x, y, z), the copy's region and anchor (x, y, z), and its cap.
const nestCopyColumns = 10

/*
================
nestCopy

One copy: the native nest it clones and where it stands.
================
*/
type nestCopy struct {
	source   populationEvidenceKey
	region   uint16
	x, y, z  float64
	maxCount int
}

/*
================
mustParseNestCopies

The rows of an embedded table; a bad row is a build defect.
================
*/
func mustParseNestCopies(table, data string) []nestCopy {
	var rows []nestCopy
	for number, line := range strings.Split(data, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		row, err := parseNestCopy(line)
		if err != nil {
			panic(fmt.Sprintf("%s line %d: %v", table, number+1, err))
		}
		rows = append(rows, row)
	}
	return rows
}

/*
================
parseNestCopy
================
*/
func parseNestCopy(line string) (nestCopy, error) {
	cols := strings.Split(line, "\t")
	if len(cols) != nestCopyColumns {
		return nestCopy{}, fmt.Errorf("want %d columns, got %d", nestCopyColumns, len(cols))
	}
	var regions [2]uint16
	for i, col := range []string{cols[1], cols[5]} {
		region, err := strconv.ParseUint(col, 10, 16)
		if err != nil {
			return nestCopy{}, fmt.Errorf("region %q: %w", col, err)
		}
		regions[i] = uint16(region)
	}
	var values [6]float64
	for i, col := range []string{cols[2], cols[3], cols[4], cols[6], cols[7], cols[8]} {
		value, err := strconv.ParseFloat(col, 64)
		if err != nil {
			return nestCopy{}, fmt.Errorf("coordinate %q: %w", col, err)
		}
		values[i] = value
	}
	maxCount, err := strconv.Atoi(cols[9])
	if err != nil || maxCount < 1 {
		return nestCopy{}, fmt.Errorf("cap %q: want a positive count", cols[9])
	}
	return nestCopy{
		source:   evidenceKey(cols[0], regions[0], values[0], values[1], values[2]),
		region:   regions[1],
		x:        values[3],
		y:        values[4],
		z:        values[5],
		maxCount: maxCount,
	}, nil
}

/*
================
Template.withNestCopies

The template with every row's copy appended. A row whose source nest is
missing refuses, unless heldBack says another switch holds that source
back: the copy then stays out with it. A copy stands alone: it leaves its
source's hive, so it neither shares nor reshapes that hive's density.
================
*/
func (t Template) withNestCopies(env string, rows []nestCopy, heldBack func(codename string) bool) (Template, error) {
	sources := make(map[populationEvidenceKey]NestRow, len(t.Nests))
	for _, nest := range t.Nests {
		sources[evidenceKey(t.Refs[nest.RefObjID].Codename, nest.RegionID, nest.X, nest.Y, nest.Z)] = nest
	}
	copies := make([]NestRow, 0, len(rows))
	for _, row := range rows {
		nest, ok := sources[row.source]
		if !ok && heldBack != nil && heldBack(row.source.Codename) {
			continue
		}
		if !ok {
			return Template{}, fmt.Errorf("%s: no nest %s in region %d to copy", env, row.source.Codename, row.source.RegionID)
		}
		nest.NestID = 0
		nest.RegionID, nest.X, nest.Y, nest.Z = row.region, row.x, row.y, row.z
		nest.MaxCount, nest.PolicyPinned = row.maxCount, true
		nest.HiveKey, nest.HiveMaxCount, nest.HiveOrder, nest.HiveDensity = "", 0, 0, HiveDensityPolicy{}
		copies = append(copies, nest)
	}
	return t.WithAdditionalNests(copies), nil
}
