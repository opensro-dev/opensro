/*
===========================================================================

ticket_test.go - tests for the arena ticket's error-diffusion roll

===========================================================================
*/
package battlearena

import "testing"

/*
================
TestTicketRollDiffusesTheRate

At 30 percent the threshold starts at the rate, falls by 70 on a hit
and rises by 30 on a miss: a draw of 30 hits first (the threshold is
then -40, the reference server's 2 x rate - 100), two misses raise it
to 20, a draw of 21 misses and one of 50 hits, and so on.
================
*/
func TestTicketRollDiffusesTheRate(t *testing.T) {
	var d TicketDiffusion
	steps := []struct {
		draw int
		hit  bool
	}{
		{30, true},  // 30 <= 30; threshold -40
		{0, false},  // 0 > -40; threshold -10
		{0, false},  // threshold 20
		{21, false}, // 21 > 20; threshold 50
		{50, true},  // threshold -20
		{0, false},  // threshold 10
		{10, true},  // threshold -60
	}
	for index, step := range steps {
		if got := d.Roll(30, func() int { return step.draw }); got != step.hit {
			t.Fatalf("roll %d (draw %d) = %v, want %v", index, step.draw, got, step.hit)
		}
	}
}

/*
================
TestTicketRollKeepsCloseToTheRate

Whatever the draws, the hits over many rolls stay within one of the
rate's share.
================
*/
func TestTicketRollKeepsCloseToTheRate(t *testing.T) {
	for _, draw := range []int{0, 50, 100} {
		var d TicketDiffusion
		hits := 0
		for i := 0; i < 1000; i++ {
			if d.Roll(25, func() int { return draw }) {
				hits++
			}
		}
		if hits < 249 || hits > 251 {
			t.Fatalf("constant draw %d hit %d of 1000 at 25 percent", draw, hits)
		}
	}
}

/*
================
TestTicketRollBounds

Rate 0 never hits and 100 always does, neither drawing.
================
*/
func TestTicketRollBounds(t *testing.T) {
	var d TicketDiffusion
	never := func() int { t.Fatal("a bound rate drew"); return 0 }
	if d.Roll(0, never) {
		t.Fatal("rate 0 hit")
	}
	if !d.Roll(100, never) {
		t.Fatal("rate 100 missed")
	}
}

/*
================
TestReferenceWorldsDropNoTicket

Every arena group's reference rate is 0.
================
*/
func TestReferenceWorldsDropNoTicket(t *testing.T) {
	for _, world := range Worlds {
		if world.TicketDropRate != 0 {
			t.Fatalf("%s drop rate %d, want the reference 0", world.CodeName, world.TicketDropRate)
		}
	}
}
