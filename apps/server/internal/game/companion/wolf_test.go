/*
===========================================================================
wolf_test.go - the first Execute book retains its existing threshold curve.
===========================================================================
*/
package companion

import "testing"

/*
================
TestWolfBookScalingNeverDropsAtPromotion
================
*/
func TestWolfBookScalingNeverDropsAtPromotion(t *testing.T) {
	for _, family := range []string{"Hunting Howl", "Bloodscent"} {
		previous := 0.0
		for _, skill := range D.TreeSkills {
			if skill.Family != family || skill.Pet != "Wolf" {
				continue
			}
			if skill.ValueAt(1) < previous {
				t.Fatalf("%s promotion loses value", skill.Name)
			}
			previous = skill.ValueAt(10)
			if family == "Hunting Howl" && skill.ValueAt(255) != 300 {
				t.Fatal("equipment skill bonuses bypassed the Howl cap")
			}
		}
		if family == "Hunting Howl" && previous != 300 {
			t.Fatalf("Howl maximum %v, want 300", previous)
		}
	}
}

/*
================
TestExecutionThreshold
================
*/
func TestExecutionThreshold(t *testing.T) {
	for _, s := range D.TreeSkills {
		if s.Family != "Execute" || s.Pet != "Wolf" {
			continue
		}
		for _, rank := range []uint8{1, 5, 10, 12} {
			if ExecutionThreshold(s, rank, false) != s.ValueAt(rank) {
				t.Fatal("base threshold changed")
			}
			bonus := 0.0
			if s.Option != 3 && (rank >= D.Rules.Rank2Level || s.Option > 1) {
				bonus = 1
			}
			if ExecutionThreshold(s, rank, true) != min(10, s.ValueAt(rank)+bonus) {
				t.Fatal("bleeding threshold changed")
			}
		}
	}
}

/*
================
TestPetBalanceCaps
================
*/
func TestPetBalanceCaps(t *testing.T) {
	for id, want := range map[uint8]float64{3: 300, 4: 112, 6: 259, 9: 10, 31: 84, 33: 210, 34: 28, 36: 70, 42: 2} {
		if got := treeSkillByID[id].ValueAt(1); got != want {
			t.Errorf("book %d: got %v want %v", id, got, want)
		}
	}
	for _, id := range []uint8{40, 41, 42} {
		if got := treeSkillByID[id].ValueAt(255) * 5; got != 10 {
			t.Errorf("book %d: five stacks gave %v", id, got)
		}
	}
}
