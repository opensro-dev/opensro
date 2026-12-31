/*
===========================================================================

structure_footing_test.go - a structure's footing, read from its nav cells

===========================================================================
*/
package movement

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// The Jangan fort stone's objectstring row (structure-zones.json).
	jaFortStoneZone   = "STRUCTURE_POS_JA_FORT_STONE_01"
	jaFortStoneRegion = 17991
	jaFortStoneX      = 849.1823120117188
	jaFortStoneZ      = 1065.2784423828125
)

const (
	// fortressZonePrefix opens every fortress structure's zone codename;
	// the two letters after it name the fortress (JA, BJ, HT, CT).
	fortressZonePrefix = "STRUCTURE_POS_"
	// fortressCodeLength is the fortress code's length in that codename.
	fortressCodeLength = 2
	// nativeFortressCode is the one fortress the v1.150 data places;
	// the others are build imports (Bandit, Hotan and
	// Constantinople behind their SRO_FORT_* switches).
	nativeFortressCode = "JA"
	// footingProbeOffset is how far east of a structure's centre the
	// outside probe stands: beyond every structure's footing (the
	// largest, a long barricade end-on, reaches 202 from its centre).
	footingProbeOffset = 400
	// fortressWorldPrefix opens a fortress structure zone's world column
	// (eventzonedata column 10: INS_FORT_JA, ...).
	fortressWorldPrefix = "INS_FORT_"
	// eventZoneNameColumn and eventZoneWorldColumn are eventzonedata's
	// codename and world columns.
	eventZoneNameColumn  = 2
	eventZoneWorldColumn = 10
)

/*
================
fortressStructure

One placed fortress structure: its structure-zones.json row, which is
also its spawn pose (enterworld fortress_structures.go).
================
*/
type fortressStructure struct {
	Name     string  `json:"name"`
	RegionID uint16  `json:"regionId"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Z        float64 `json:"z"`
	Yaw      float64 `json:"yaw"`
}

/*
================
fortress

The two-letter fortress code of a structure's zone codename.
================
*/
func (s fortressStructure) fortress() string {
	return s.Name[len(fortressZonePrefix) : len(fortressZonePrefix)+fortressCodeLength]
}

/*
================
fortressStructures

Every fortress structure the validator's structure-zones.json places,
whichever fortresses the build imported: the rows an INS_FORT_ event zone
names, as the structure spawner reads them (a "_R0" row stands under the
name without the suffix). The native fortress must be among them;
the test logs which fortresses it covered.
================
*/
func fortressStructures(t *testing.T, v *WaterValidator) []fortressStructure {
	t.Helper()
	raw, err := os.ReadFile(v.structureZonesFile)
	if err != nil {
		t.Fatalf("structure zones: %v", err)
	}
	var file struct {
		Zones []fortressStructure `json:"zones"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatalf("structure zones: %v", err)
	}
	structureZones := map[string]bool{}
	for _, row := range enterworld.ReadTextdataFile(filepath.Join(gamedatatest.TextdataDir(t), "eventzonedata.txt")) {
		if len(row) > eventZoneWorldColumn && row[0] == "1" && strings.HasPrefix(strings.TrimSpace(row[eventZoneWorldColumn]), fortressWorldPrefix) {
			structureZones[strings.TrimSpace(row[eventZoneNameColumn])] = true
		}
	}
	var out []fortressStructure
	codes := map[string]bool{}
	for _, zone := range file.Zones {
		if name, named := simulation.NamedEventZone(strings.ToLower(zone.Name)); named {
			zone.Name = name
		}
		if !structureZones[zone.Name] || !strings.HasPrefix(zone.Name, fortressZonePrefix) || len(zone.Name) <= len(fortressZonePrefix)+fortressCodeLength {
			continue
		}
		out = append(out, zone)
		codes[zone.fortress()] = true
	}
	if !codes[nativeFortressCode] {
		t.Fatalf("no %s structures in %s", nativeFortressCode, v.structureZonesFile)
	}
	covered := make([]string, 0, len(codes))
	for code := range codes {
		covered = append(covered, code)
	}
	sort.Strings(covered)
	t.Logf("fortresses covered: %v", covered)
	return out
}

/*
================
TestFortStoneFootingIsItsNavQuad

The Jangan fort stone's footing is fort_stone_ja00_01.bms's event quad,
x [-71.5, 62.7] by z [-70.3, 44.8] around the placement (yaw 0). A point
inside it is at distance 0, points beyond each side measure from that
side, another zone has no footing there.
================
*/
func TestFortStoneFootingIsItsNavQuad(t *testing.T) {
	v := realAuthorityValidator(t)
	stone := simulation.Spawn{RegionID: jaFortStoneRegion, X: jaFortStoneX, Y: 3, Z: jaFortStoneZ}
	for _, tc := range []struct {
		name   string
		dx, dz float64
		want   float64
	}{
		{"centre", 0, 0, 0},
		{"5 beyond the +x side", 62.7 + 5, 0, 5},
		{"5 beyond the -z side", 0, -70.3 - 5, 5},
		{"40 beyond the +x side", 62.7 + 40, 0, 40},
	} {
		at := stone
		at.X += tc.dx
		at.Z += tc.dz
		got, ok := v.StructureFootingDistance(stone, at, jaFortStoneZone)
		if !ok || math.Abs(got-tc.want) > 0.5 {
			t.Errorf("%s: footing distance %.2f (%v), want %.1f", tc.name, got, ok, tc.want)
		}
	}
	if _, ok := v.StructureFootingDistance(stone, stone, "STRUCTURE_POS_JA_GATE_01"); ok {
		t.Error("the gate's zone found a footing at the stone")
	}
}

/*
================
TestEveryFortressStructureStandsOnItsFooting

Every fortress's structures, whichever the build places (gates, fort
stones, towers, barricades, headquarters sites, defensive posts): each
finds its own zone's footing under its spawn point, and a point beyond
every footing measures a distance short of the probe offset. Imported
fortresses bind their placements by position (their rows' object ids are
0xffff placeholders), Jangan's by id; both must reach the footing.
================
*/
func TestEveryFortressStructureStandsOnItsFooting(t *testing.T) {
	v := realAuthorityValidator(t)
	for _, structure := range fortressStructures(t, v) {
		at := simulation.Spawn{RegionID: structure.RegionID, X: structure.X, Y: structure.Y, Z: structure.Z}
		if got, ok := v.StructureFootingDistance(at, at, structure.Name); !ok || got != 0 {
			t.Errorf("%s: footing distance at its centre %.2f (%v), want 0", structure.Name, got, ok)
		}
		beyond := at
		beyond.X += footingProbeOffset
		got, ok := v.StructureFootingDistance(at, beyond, structure.Name)
		if !ok || got <= 0 || got >= footingProbeOffset {
			t.Errorf("%s: footing distance %.0f east %.2f (%v), want inside (0, %d)",
				structure.Name, float64(footingProbeOffset), got, ok, footingProbeOffset)
		}
	}
}
