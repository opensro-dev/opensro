package caravanai

import "testing"

func TestRepeatedReinforcementDialogue(t *testing.T) {
	var u AgentUnit
	for tick := 0; tick <= 600; tick++ {
		if u.claimDialogue("Hold on!", int64(tick)*100) != (tick%600 == 0) {
			t.Fatalf("unexpected speech at tick %d", tick)
		}
	}
	if u.claimDialogue("Help!", 69_999) || !u.claimDialogue("Help!", 70_000) {
		t.Fatal("different line ignored the gap")
	}
}
