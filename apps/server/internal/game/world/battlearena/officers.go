/*
===========================================================================

officers.go - the arena officers' town stands and their facing

Port-only, not native (#3910). The later client's npcpos places the
arena manager at six town stands and the exchanger at one but carries
no heading, so the roster takes each stand's facing from the ISRO-R
shard's nest rows for the same stands (data/officer_stands.tsv, written
by scripts/build/import_battle_arena_officers.py). Without it every
stand faced 0, which turned the Jangan manager away from its plaza.

===========================================================================
*/
package battlearena

import (
	_ "embed"
	"fmt"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/world/styria"
)

//go:embed data/officer_stands.tsv
var officerStandsData string

// officerStandColumns is the stand table's column count.
const officerStandColumns = 7

/*
================
OfficerStand

One officer's town stand: its codename, the nest that authors it, its
place and the heading it faces (the nest's wInitialDir, wire angle
units).
================
*/
type OfficerStand struct {
	Codename string
	Nest     int
	RegionID uint16
	X, Y, Z  float64
	Heading  uint16
}

var officerStands = mustParseOfficerStands(officerStandsData)

/*
================
OfficerStands

The officers' stands, in nest order. The caller may not modify them.
================
*/
func OfficerStands() []OfficerStand {
	return officerStands
}

/*
================
mustParseOfficerStands
================
*/
func mustParseOfficerStands(data string) []OfficerStand {
	stands, err := parseOfficerStands(data)
	if err != nil {
		panic(err)
	}
	return stands
}

/*
================
parseOfficerStands

The table after its header line; a codename that is neither officer is
a build defect.
================
*/
func parseOfficerStands(data string) ([]OfficerStand, error) {
	lines := strings.Split(strings.TrimSpace(data), "\n")
	var stands []OfficerStand
	for index, line := range lines {
		if index == 0 {
			continue
		}
		cols := strings.Split(line, "\t")
		if len(cols) != officerStandColumns {
			return nil, fmt.Errorf("officer stands line %d: %d columns", index+1, len(cols))
		}
		if cols[0] != styria.ManagerCodename && cols[0] != ExchangerCodename {
			return nil, fmt.Errorf("officer stands line %d: unknown officer %q", index+1, cols[0])
		}
		nest, errNest := strconv.Atoi(cols[1])
		region, errRegion := strconv.ParseUint(cols[2], 10, 16)
		x, errX := strconv.ParseFloat(cols[3], 64)
		y, errY := strconv.ParseFloat(cols[4], 64)
		z, errZ := strconv.ParseFloat(cols[5], 64)
		heading, errHeading := strconv.ParseUint(cols[6], 10, 16)
		for _, err := range []error{errNest, errRegion, errX, errY, errZ, errHeading} {
			if err != nil {
				return nil, fmt.Errorf("officer stands line %d: %w", index+1, err)
			}
		}
		stands = append(stands, OfficerStand{Codename: cols[0], Nest: nest, RegionID: uint16(region),
			X: x, Y: y, Z: z, Heading: uint16(heading)})
	}
	return stands, nil
}
