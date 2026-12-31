/*
===========================================================================

entry_test.go - the temple-association entry limit's rate and minimum

===========================================================================
*/
package pharaohtemple

import "testing"

/*
================
TestEntryAllowed

The minimum gates both unions; at and over it a union refuses its own
suits at its exact rate, allows the opposing suit, and lets a jobless
traveller through.
================
*/
func TestEntryAllowed(t *testing.T) {
	cases := []struct {
		name                string
		dressedJob          uint8
		traderHunter, thief int
		want                bool
	}{
		{"under minimum trader", SuitTrader, 29, 0, true},
		{"at minimum trader at rate", SuitTrader, 21, 9, false},
		{"at minimum hunter at rate", SuitHunter, 21, 9, false},
		{"at minimum thief below rate", SuitThief, 21, 9, true},
		{"at minimum thief at rate", SuitThief, 9, 21, false},
		{"at minimum trader below rate", SuitTrader, 9, 21, true},
		{"trader at rate with both unions", SuitTrader, 42, 18, false},
		{"trader below rate", SuitTrader, 41, 19, true},
		{"trader truncated below rate", SuitTrader, 23, 10, true},
		{"jobless passes at full union", 0, 30, 0, true},
		{"unknown suit passes", 4, 30, 0, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := EntryAllowed(tc.dressedJob, tc.traderHunter, tc.thief); got != tc.want {
				t.Fatalf("EntryAllowed(%d, %d, %d) = %v, want %v", tc.dressedJob, tc.traderHunter, tc.thief, got, tc.want)
			}
		})
	}
}
