/*
===========================================================================

alexandria_nests_test.go - SRO_ALEXANDRIA_EXTRA_NESTS in both settings

===========================================================================
*/
package monster

import (
	"strings"
	"testing"
)

/*
================
alexandriaFixture

A field nest of a level-105 monster, a field nest of a level-100 one, and
a nest of a native monster in the same region.
================
*/
func alexandriaFixture() Template {
	refs := map[uint32]MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_SD_A", Level: 105},
		2: {RefObjID: 2, Codename: "MOB_SD_B", Level: cap110FirstLevel},
		3: {RefObjID: 3, Codename: "MOB_CH_C", Level: 20},
	}
	nest := func(ref uint32, x float64) NestRow {
		return NestRow{SpawnPoint: SpawnPoint{RefObjID: ref, RegionID: 18745, X: x, Z: 100}, RetailEvidence: true,
			MaxCount: 1, Radius: 700, GenerateRadius: 600, Respawn: true}
	}
	return TemplateFromParts(refs, []NestRow{nest(1, 100), nest(2, 300), nest(3, 500)})
}

/*
================
TestAlexandriaExtraNestsEnabled
================
*/
func TestAlexandriaExtraNestsEnabled(t *testing.T) {
	for raw, want := range map[string]bool{"": false, "off": false, "on": true, "1": true, " TRUE ": true} {
		t.Setenv(EnvAlexandriaExtraNests, raw)
		if got := AlexandriaExtraNestsEnabled(); got != want {
			t.Fatalf("%q: got %v, want %v", raw, got, want)
		}
	}
}

/*
================
TestWithAlexandriaExtraNests

Off leaves the template as it was; on without the cap-110 layer refuses.
On, the field nests hold AlexandriaFieldNestCount and the native nest
keeps its cap; a copy stands in its own region at its own cap; a copy of
a level-100 nest stays out while that level is held back; any other copy
without its source refuses.
================
*/
func TestWithAlexandriaExtraNests(t *testing.T) {
	template := alexandriaFixture()
	off, err := template.WithAlexandriaExtraNests(false, true)
	if err != nil || len(off.Nests) != 3 || off.Nests[0].InstanceLimit() != 1 {
		t.Fatalf("off: %+v, %v", off.Nests, err)
	}
	if _, err := template.WithAlexandriaExtraNests(true, false); err == nil || !strings.Contains(err.Error(), EnvCap110Monsters) {
		t.Fatalf("on without cap-110: %v", err)
	}
	copyA, err := parseNestCopy("MOB_SD_A\t18745\t100\t0\t100\t18746\t900.0\t5.0\t900.0\t6")
	if err != nil {
		t.Fatal(err)
	}
	copyB, err := parseNestCopy("MOB_SD_B\t18745\t300\t0\t100\t18746\t500.0\t5.0\t500.0\t6")
	if err != nil {
		t.Fatal(err)
	}
	on, err := template.withAlexandriaField([]nestCopy{copyA, copyB}, true)
	if err != nil || len(on.Nests) != 5 {
		t.Fatalf("on: %d nests, %v", len(on.Nests), err)
	}
	if on.Nests[0].InstanceLimit() != AlexandriaFieldNestCount || on.Nests[1].InstanceLimit() != AlexandriaFieldNestCount || on.Nests[2].InstanceLimit() != 1 {
		t.Fatalf("field caps %d/%d, native %d", on.Nests[0].InstanceLimit(), on.Nests[1].InstanceLimit(), on.Nests[2].InstanceLimit())
	}
	if c := on.Nests[3]; c.RegionID != 18746 || c.X != 900 || c.InstanceLimit() != 6 || c.Radius != 700 || c.GenerateRadius != 600 {
		t.Fatalf("copy: %+v", c)
	}
	if template.Nests[0].MaxCount != 1 {
		t.Fatal("the receiver changed")
	}
	// With SRO_CAP110_LEVEL100 off the cap-110 layer leaves the level-100
	// nest out, and its copy stays out with it.
	withoutLevel100 := TemplateFromParts(template.Refs, []NestRow{template.Nests[0], template.Nests[2]})
	held, err := withoutLevel100.withAlexandriaField([]nestCopy{copyA, copyB}, false)
	if err != nil || len(held.Nests) != 3 {
		t.Fatalf("level 100 off: %d nests, %v", len(held.Nests), err)
	}
	if _, err := withoutLevel100.withAlexandriaField([]nestCopy{copyB}, true); err == nil {
		t.Fatal("level 100 on: a copy without its source was accepted")
	}
	copyA.source.Codename = "MOB_SD_MISSING"
	if _, err := template.withAlexandriaField([]nestCopy{copyA}, true); err == nil {
		t.Fatal("a copy without its source was accepted")
	}
}

/*
================
TestAlexandriaExtraNestsTable

Every embedded row copies a field monster into an outdoor region at the
field count.
================
*/
func TestAlexandriaExtraNestsTable(t *testing.T) {
	if len(alexandriaExtraNests) == 0 {
		t.Fatal("the embedded table is empty")
	}
	for i, row := range alexandriaExtraNests {
		if !strings.HasPrefix(row.source.Codename, "MOB_SD_") || row.region&dungeonRegionBit != 0 || row.maxCount != AlexandriaFieldNestCount {
			t.Fatalf("row %d: %+v", i, row)
		}
	}
}
