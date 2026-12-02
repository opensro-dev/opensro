/*
===========================================================================

tactics_aggress_test.go - the per-activation sight-aggression rule

===========================================================================
*/

package monster

import "testing"

/*
================
TestSightAggressiveMatchesTheResetRule

The reset (0053f4d0) latches AggressType, replacing type 2 with
AggressData <= rand()%100; acquisition (005478f0) runs for effective
types 0 and 3. Only a type-2 row consumes a draw.
================
*/
func TestSightAggressiveMatchesTheResetRule(t *testing.T) {
	cases := []struct {
		name     string
		controls TacticsControls
		script   []uint32
		want     bool
		drawn    int
	}{
		{name: "type 0", controls: TacticsControls{AggressType: 0}, want: true},
		{name: "type 3", controls: TacticsControls{AggressType: 3}, want: true},
		{name: "type 1", controls: TacticsControls{AggressType: 1}, want: false},
		{name: "type 2 under", controls: TacticsControls{AggressType: 2, AggressData: 50}, script: []uint32{49}, want: true, drawn: 1},
		{name: "type 2 at", controls: TacticsControls{AggressType: 2, AggressData: 50}, script: []uint32{50}, want: false, drawn: 1},
		{name: "type 2 wraps", controls: TacticsControls{AggressType: 2, AggressData: 50}, script: []uint32{149}, want: true, drawn: 1},
		{name: "type 2 zero data", controls: TacticsControls{AggressType: 2, AggressData: 0}, script: []uint32{0}, want: false, drawn: 1},
		{name: "type 2 full data", controls: TacticsControls{AggressType: 2, AggressData: 100}, script: []uint32{99}, want: true, drawn: 1},
		{name: "type 2 negative data", controls: TacticsControls{AggressType: 2, AggressData: -5}, script: []uint32{0}, want: false, drawn: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			draw, drawn := words(t, tc.script...)
			if got := SightAggressive(tc.controls, draw); got != tc.want {
				t.Fatalf("SightAggressive(%+v) = %v, want %v", tc.controls, got, tc.want)
			}
			if drawn() != tc.drawn {
				t.Fatalf("SightAggressive(%+v) drew %d words, want %d", tc.controls, drawn(), tc.drawn)
			}
		})
	}
	if SightAggressive(TacticsControls{AggressType: 2, AggressData: 100}, nil) {
		t.Fatal("a type-2 row with no activation draw must read passive until its activation")
	}
}

/*
================
TestHatchRollsOnlyType2Aggression

The hatch (RollNativeSpawn) is the population activation: a type-2 row
draws its roll there; a type-3 row is aggressive with no extra draw.
================
*/
func TestHatchRollsOnlyType2Aggression(t *testing.T) {
	aggressive := NestRow{HasControls: true, Controls: TacticsControls{AggressType: 3, SightRange: 115}}
	draw, drawn := words(t, 0, 0)
	if roll := RollNativeSpawn(nativeMonster, aggressive, false, draw); !roll.Nest.Aggressive {
		t.Fatal("a type-3 nest hatched passive")
	} else if drawn() != 2 { // heading + replacement only
		t.Fatalf("type-3 hatch drew %d words, want 2 (heading, replacement)", drawn())
	}

	rolled := NestRow{HasControls: true, Controls: TacticsControls{AggressType: 2, AggressData: 50, SightRange: 115}}
	draw, drawn = words(t, 49, 0, 0)
	if roll := RollNativeSpawn(nativeMonster, rolled, false, draw); !roll.Nest.Aggressive {
		t.Fatal("a type-2 nest rolling 49 under AggressData 50 hatched passive")
	} else if drawn() != 3 { // aggression roll + heading + replacement
		t.Fatalf("type-2 hatch drew %d words, want 3 (aggression, heading, replacement)", drawn())
	}
	draw, _ = words(t, 50, 0, 0)
	if roll := RollNativeSpawn(nativeMonster, rolled, false, draw); roll.Nest.Aggressive {
		t.Fatal("a type-2 nest rolling 50 at AggressData 50 hatched aggressive")
	}
}
