/*
===========================================================================

fields_test.go - the field areas the Treasure Rush draws in

A synthetic regioninfo.txt: a field of three neighbouring sectors, one of
them protected (no ground), one cut to a rectangle, and a stray sector
far from the rest; a dungeon field; a town. The shipped file's five
Treasure Rush fields all load, without their stray rows.

===========================================================================
*/
package townarea

import (
	"math/rand/v2"
	"slices"
	"strings"
	"testing"

	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// fieldFixture: 152,102 is protected (Donwhang's core), 154,102 whole,
// 154,103 cut to its western half, 170,90 a stray.
const fieldFixture = "#TOWN\ttown\t\t\t\t\t\r\n" +
	"152\t102\tALL\t\t\t\t\r\n" +
	"#FIELD\tdungeon\tdonwhang\t\t\t\t\r\n" +
	"1\t128\tALL\t\t\t\t\r\n" +
	"#FIELD\tfield\t\t\t\t\t\r\n" +
	"152\t102\tALL\t\t\t\t\r\n" +
	"154\t102\tALL\t\t\t\t\r\n" +
	"154\t103\tRECT\t0\t0\t960\t1920\r\n" +
	"170\t90\tALL\t\t\t\t\r\n"

/*
================
TestFieldsKeepTheirBattlefieldGround
================
*/
func TestFieldsKeepTheirBattlefieldGround(t *testing.T) {
	fields, err := ParseFields(strings.NewReader(fieldFixture))
	if err != nil {
		t.Fatal(err)
	}
	if fields["dungeon"] != nil || fields["town"] != nil {
		t.Fatalf("fields = %v: a dungeon or a town is not a field", fields)
	}
	field := fields["field"]
	want := []uint16{worldgeom.RegionIDForSectors(154, 102), worldgeom.RegionIDForSectors(154, 103)}
	if got := field.Regions(); !slices.Equal(got, want) {
		t.Fatalf("regions = %#v, want %#v (no protected sector, no stray)", got, want)
	}
	random := rand.New(rand.NewPCG(5, 6))
	for range 2000 {
		point, ok := field.Sample(random.Float64)
		if !ok || !slices.Contains(want, point.RegionID) || point.X < 0 || point.Z < 0 || point.X >= worldgeom.OutdoorRegionSize ||
			point.Z >= worldgeom.OutdoorRegionSize {
			t.Fatalf("sample %+v outside the field", point)
		}
		if point.RegionID == want[1] && point.X >= 960 {
			t.Fatalf("sample %+v outside its rectangle", point)
		}
	}
}

/*
================
TestShippedTreasureFields
================
*/
func TestShippedTreasureFields(t *testing.T) {
	fields, err := LoadFields(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	for name, stray := range map[string]uint16{
		"장안필드": worldgeom.RegionIDForSectors(182, 89), "돈황필드": 0, "호탄필드": 0,
		"동유럽": worldgeom.RegionIDForSectors(182, 87), "중앙아시아": 0,
	} {
		field := fields[name]
		if field == nil || len(field.Regions()) < 50 {
			t.Fatalf("field %s = %v", name, field)
		}
		if stray != 0 && slices.Contains(field.Regions(), stray) {
			t.Fatalf("field %s keeps its stray sector 0x%04x", name, stray)
		}
	}
}
