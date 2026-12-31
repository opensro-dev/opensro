/*
===========================================================================

gear_tint_test.go - pet gear ground-item Tint packing tests

===========================================================================
*/
package companion

import "testing"

func TestPackGearGroundTint(t *testing.T) {
	if got := PackGearGroundTint(nil); got != GearTintNormal {
		t.Fatalf("empty options packed as %#x, want %#x", got, GearTintNormal)
	}
	var offense, defense, speed, utility, proc, skills uint16
	for _, a := range D.Affixes {
		if a.Status != "Implemented" {
			continue
		}
		switch a.Category {
		case "Offense":
			if offense == 0 {
				offense = a.Code
			}
		case "Defense":
			if defense == 0 {
				defense = a.Code
			}
		case "Speed":
			if speed == 0 {
				speed = a.Code
			}
		case "Utility":
			if utility == 0 {
				utility = a.Code
			}
		case "Proc":
			if proc == 0 {
				proc = a.Code
			}
		case "Skills":
			if skills == 0 {
				skills = a.Code
			}
		}
	}
	if offense == 0 || defense == 0 || speed == 0 || utility == 0 || proc == 0 || skills == 0 {
		t.Fatalf("missing implemented affix category: %d %d %d %d %d %d", offense, defense, speed, utility, proc, skills)
	}
	// 1 blue -> Magic (1) + Offense.
	got := PackGearGroundTint([]uint64{EncodeAffix(offense, 10)})
	if want := GearTintMagic | GearTintCatOffense; got != want {
		t.Fatalf("1 blue: got %#x, want %#x", got, want)
	}
	// 3 blues -> Rare (2) + Offense | Defense | Speed.
	got = PackGearGroundTint([]uint64{EncodeAffix(offense, 10), EncodeAffix(defense, 10), EncodeAffix(speed, 10)})
	if want := GearTintRare | GearTintCatOffense | GearTintCatDefense | GearTintCatSpeed; got != want {
		t.Fatalf("3 blues: got %#x, want %#x", got, want)
	}
	// 6 blues -> HighRare (3) + all 6 categories.
	got = PackGearGroundTint([]uint64{
		EncodeAffix(offense, 10), EncodeAffix(defense, 10), EncodeAffix(speed, 10),
		EncodeAffix(utility, 10), EncodeAffix(proc, 10), EncodeAffix(skills, 10),
	})
	wantAll := GearTintHighRare | GearTintCatOffense | GearTintCatDefense | GearTintCatSpeed |
		GearTintCatUtility | GearTintCatProc | GearTintCatSkills
	if got != wantAll {
		t.Fatalf("6 blues: got %#x, want %#x", got, wantAll)
	}
}
