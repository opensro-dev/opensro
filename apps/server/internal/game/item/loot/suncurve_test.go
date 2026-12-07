package loot

import "testing"

/*
================
TestSunCurveFixLevelsDegree8WithDegree9

The curve fix at the row level: a degree-8 row's Sun class rises from
its native width to the floor, a row without the class is untouched,
and nothing moves while the fix is off. Level 71 is a degree-8 row
(whose Sun class the shipped table carries at 7 pockets); level 61 is
a degree-7 row with no degree-8 class at all.
================
*/
func TestSunCurveFixLevelsDegree8WithDegree9(t *testing.T) {
	if sunDegree8Group < 0 {
		t.Fatal("the catalogue derives no degree-8 Sun class")
	}
	native71 := equipment.classes[1][70]
	if got := classWidth(native71, sunDegree8Group); got != 7 {
		t.Fatalf("level 71 degree-8 Sun width %d, want the shipped 7", got)
	}
	if !SunFloorCovers(71) || SunFloorCovers(61) {
		t.Fatalf("SunFloorCovers: 71 must be covered, 61 must not")
	}
	off, ok := composedRareRow(71, false, 1, false)
	if !ok || classWidth(off, sunDegree8Group) != 7 {
		t.Fatalf("fix off: level 71 degree-8 Sun width %d, want native 7", classWidth(off, sunDegree8Group))
	}
	on, ok := composedRareRow(71, false, 1, true)
	if !ok || classWidth(on, sunDegree8Group) != sunDegree8FloorWidth {
		t.Fatalf("fix on: level 71 degree-8 Sun width %d, want the floor %d",
			classWidth(on, sunDegree8Group), sunDegree8FloorWidth)
	}
	// The floor is the degree-9 parity number, not an accident of the
	// constant: the degree-9 Sun class carries 29 pockets and the
	// shipped seal keep lands it at one in three, so degree 8 must
	// carry ceil(29/3) = 10 for a degree-8 Sun to expect a degree-9
	// one's kills. Pinning the relation keeps a retune of either side
	// from silently un-levelling the degrees.
	native88 := equipment.classes[1][87]
	if width9 := classWidth(native88, sunClassGroup); width9 != 29 {
		t.Fatalf("level 88 degree-9 Sun width %d, want the shipped 29", width9)
	}
	if want := (29 + 2) / 3; sunDegree8FloorWidth != want {
		t.Fatalf("degree-8 Sun floor %d, want the degree-9 parity %d (29 at the one-in-three keep)",
			sunDegree8FloorWidth, want)
	}
	// Every other class keeps its native width: only the Sun class and
	// the thresholds behind it move.
	for _, class := range native71 {
		if class.group == sunDegree8Group {
			continue
		}
		if got := classWidth(on, class.group); got != classWidth(native71, class.group) {
			t.Fatalf("class %d width %d under the fix, want native %d", class.group, got, classWidth(native71, class.group))
		}
	}
	// A row with no degree-8 Sun class is the identical shared row.
	row61, ok := composedRareRow(61, false, 1, true)
	if !ok {
		t.Fatal("level 61 row missing")
	}
	native61 := equipment.classes[1][60]
	if len(row61) != len(native61) {
		t.Fatalf("level 61 row length %d, want native %d", len(row61), len(native61))
	}
	for i := range native61 {
		if row61[i] != native61[i] {
			t.Fatalf("level 61 class %d moved under the fix: %+v, want %+v", i, row61[i], native61[i])
		}
	}
}
