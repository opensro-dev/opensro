/*
===========================================================================

uniquesun_level_test.go - tests for uniquesun_level.go

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/progression"
)

/*
================
TestHighLevelUniquesDrawASun

With SRO_UNIQUE_HIGH_LEVEL_SUN on, a level 93+ unique the table leaves
out draws a Sun at 5%; a lower one, an instance copy, or any unique
with the switch off draws none, and a table entry keeps its own chance.
================
*/
func TestHighLevelUniquesDrawASun(t *testing.T) {
	const beast, chance = "MOB_TEST_BEAST", uniqueHighLevelSunChance
	on := progression.UniqueRules{SealDrops: true, HighLevelSun: true}
	rt := Runtime{UniqueRules: on, DropRoll: dropRollSequence(chance-1, 0)}
	if sun, ok := rt.rollUniqueSun(beast, 98); !ok || !sun {
		t.Fatalf("level 98 at roll %d: sun = %v/%v, want a Sun", chance-1, sun, ok)
	}
	rt.DropRoll = dropRollSequence(chance, 0)
	if sun, ok := rt.rollUniqueSun(beast, 98); !ok || sun {
		t.Fatalf("level 98 at roll %d: sun = %v/%v, want none", chance, sun, ok)
	}
	for _, tc := range []struct {
		name     string
		codename string
		level    uint8
		rules    progression.UniqueRules
	}{
		{"below 93", beast, 92, on},
		{"instance copy", beast + "_CLON", 98, on},
		{"layer copy", beast + "_L2", 98, on},
		{"switch off", beast, 98, progression.UniqueRules{SealDrops: true}},
	} {
		rt := Runtime{UniqueRules: tc.rules, DropRoll: dropRollSequence(0, 0)}
		if sun, ok := rt.rollUniqueSun(tc.codename, tc.level); !ok || sun {
			t.Fatalf("%s: sun = %v/%v, want no Sun even at roll 0", tc.name, sun, ok)
		}
	}
	// The table wins: the White Viper keeps 50%, not the rule's 5%.
	rt = Runtime{UniqueRules: on, DropRoll: dropRollSequence(4999, 0)}
	if sun, ok := rt.rollUniqueSun("MOB_TQ_WHITESNAKE", 98); !ok || !sun {
		t.Fatalf("the White Viper lost its table chance: %v/%v", sun, ok)
	}
}
