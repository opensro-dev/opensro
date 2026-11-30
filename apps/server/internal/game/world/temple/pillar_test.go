/*
===========================================================================

pillar_test.go - the authored bands, including the 91..100 killer window

===========================================================================
*/
package temple

import "testing"

/*
================
TestPillarBands
================
*/
func TestPillarBands(t *testing.T) {
	for _, row := range pillarTriggers {
		for _, monsterLevel := range []int{row.MonsterMin, row.MonsterMax} {
			for _, level := range []int{row.KillerMin, row.KillerMax} {
				if code, ok := PillarForKill(monsterLevel, level); !ok || code != row.Codename {
					t.Fatalf("kill %d/%d = %q, %v", monsterLevel, level, code, ok)
				}
			}
			for _, level := range []int{row.KillerMin - 1, row.KillerMax + 1} {
				if _, ok := PillarForKill(monsterLevel, level); ok {
					t.Fatalf("outside killer window %d/%d", monsterLevel, level)
				}
			}
		}
	}
	for _, level := range []int{0, 34, 111, 255} {
		if _, ok := PillarForKill(level, level); ok {
			t.Fatalf("outside monster bands %d", level)
		}
	}
}

/*
================
TestEntryPositions
================
*/
func TestEntryPositions(t *testing.T) {
	for _, world := range Worlds() {
		got, start, ok := Entry(world.ID)
		if !ok || got != world || start.RegionID == 0 {
			t.Fatalf("entry %d: %+v, %+v, %v", world.ID, got, start, ok)
		}
	}
	if _, _, ok := Entry(1); ok {
		t.Fatal("open world is not a temple")
	}
}
