/*
===========================================================================

cavesun_test.go - Cave class boundaries, country odds and cache isolation

===========================================================================
*/
package loot

import (
	"math"
	"slices"
	"strings"
	"testing"
)

/*
================
TestCaveSunRolls

Checks the two boundaries of every pre-existing
class, both new boundaries, and exact probability under the real RNG.
================
*/
func TestCaveSunRolls(t *testing.T) {
	before := equipment
	t.Cleanup(func() { equipment = before })
	for _, high := range []bool{false, true} {
		equipment = before
		InitHighLevelSeals(high)
		for _, multiplier := range []int{1, 60} {
			checkCaveRows(t, RareRules{Band: true, SunMultiplier: multiplier, SunCurveFix: true})
		}
	}
}

/*
================
checkCaveRows
================
*/
func checkCaveRows(t *testing.T, rules RareRules) {
	t.Helper()
	source, _ := rules.row(90)
	target := classChances(source)[sunClassGroup]
	if target <= 0 {
		t.Fatal("no level 90 Sun class")
	}
	cave := rules
	cave.CaveSun = true
	for level := uint8(91); level <= 100; level++ {
		base, _ := rules.row(level)
		row, _ := cave.row(level)
		if len(row) != len(base)+1 || !slices.Equal(row[:len(base)], base) || classChances(row)[sunClassGroup] != target {
			t.Fatalf("level %d classes %v, base %v, expected Sun mass %g", level, row, base, target)
		}
		checkCaveBoundaries(t, level, cave, row)
		for _, country := range []uint8{0, 1, 3} {
			checkCaveItems(t, level, country, rules, cave)
		}
	}
}

/*
================
checkCaveBoundaries
================
*/
func checkCaveBoundaries(t *testing.T, level uint8, cave RareRules, row []classThreshold) {
	t.Helper()
	var start uint32
	for _, c := range row {
		for _, roll := range []uint32{start, c.threshold} {
			got, ok := cave.Group(level, roll)
			if !ok || got != c.group {
				t.Fatalf("level %d roll %d: group %d/%v, want %d", level, roll, got, ok, c.group)
			}
		}
		start = c.threshold + 1
	}
	if _, ok := cave.Group(level, start); ok {
		t.Fatal("cave Sun spilled past end")
	}
}

/*
================
checkCaveItems

Compare final item probabilities, including country and type fallback.
================
*/
func checkCaveItems(t *testing.T, level, country uint8, base, cave RareRules) {
	t.Helper()
	want := map[string]float64{}
	for _, item := range base.Chances(level, country) {
		want[item.Codename] = item.Chance
	}
	for _, item := range base.Chances(90, country) {
		if strings.Contains(item.Codename, "_09_") && strings.HasSuffix(item.Codename, "_C_RARE") {
			want[item.Codename] = item.Chance
		}
	}
	for _, item := range cave.Chances(level, country) {
		if math.Abs(want[item.Codename]-item.Chance) > 1e-18 {
			t.Fatalf("level %d country %d %s: got %.16g want %.16g", level, country, item.Codename, item.Chance, want[item.Codename])
		}
		delete(want, item.Codename)
	}
	if len(want) != 0 {
		t.Fatalf("level %d country %d missing %d items", level, country, len(want))
	}
}

/*
================
TestCaveSunSealCache
================
*/
func TestCaveSunSealCache(t *testing.T) {
	settings := nativeSettings()
	settings.Band = true
	odds := func() float64 { return SealKillChance(97, 0, "MOB_TQ_SNAKEWOMAN", 3, settings)[8][2] }
	if odds() != 0 {
		t.Fatal("outdoor Sun before cave")
	}
	settings.CaveSun = true
	if odds() <= 0 {
		t.Fatal("missing cave Sun")
	}
	settings.CaveSun = false
	if odds() != 0 {
		t.Fatal("cave odds leaked into field cache")
	}
}

/*
================
TestCaveSunRefusesDuplicateAndOverflow
================
*/
func TestCaveSunRefusesDuplicateAndOverflow(t *testing.T) {
	source := []classThreshold{{group: sunClassGroup, threshold: 29}}
	full := []classThreshold{{group: 0, threshold: thresholdScale - 30}}
	for _, row := range [][]classThreshold{source, full} {
		if !slices.Equal(row, extendCaveSun(row, source)) {
			t.Fatal("overrode a reserved row")
		}
	}
}
