/*
===========================================================================

temple_trigger_test.go - the trigger action's one chance roll

The roll is native: two 15-bit words into one 30-bit value, modulo one
million, plus one, and the action fires when its stored millionths are at
least the roll (trigger-load-monster-v1188.md).

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
scriptedWords

A random source yielding the given 15-bit words in order, which is the
domain the population's entropy projection reads.
================
*/
func scriptedWords(t *testing.T, words []uint32) func() float64 {
	t.Helper()
	next := 0
	return func() float64 {
		if next >= len(words) {
			t.Fatalf("the roll drew past its scripted %d words", len(words))
		}
		word := words[next]
		next++
		return (float64(word) + 0.5) / 32768
	}
}

/*
================
rollWords

The two words whose 30-bit value rolls exactly roll under the native
modulo: the value is roll-1.
================
*/
func rollWords(roll uint32) []uint32 {
	value := roll - 1
	return []uint32{value >> 15, value & 0x7fff}
}

/*
================
TestTriggerChanceMillionthsIsInclusive

The action fires when its stored chance is at least the roll: one below
the chance passes, the chance itself passes, and one above fails
(trigger-load-monster-v1188.md).
================
*/
func TestTriggerChanceMillionthsIsInclusive(t *testing.T) {
	const chance = 500000
	for _, tc := range []struct {
		name string
		roll uint32
		want bool
	}{
		{"one below the chance", chance - 1, true},
		{"the chance itself", chance, true},
		{"one above the chance", chance + 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			state := NewMonsterState(monster.TemplateFromParts(nil, nil))
			state.SetRandomSource(scriptedWords(t, rollWords(tc.roll)))
			if got := state.TriggerChanceMillionths(chance); got != tc.want {
				t.Fatalf("roll %d against chance %d fired %v", tc.roll, chance, got)
			}
		})
	}
}

/*
================
TestTemplePillarChanceIsOneThousandMillionths

The pillar trigger is the same LOAD_MONSTER action with FLOAT_INPUT 0.001,
stored as 1000: rolls 999 and 1000 spawn the pillar, 1001 does not, so the
row's chance converts like every other one
(trigger-load-monster-v1188.md).
================
*/
func TestTemplePillarChanceIsOneThousandMillionths(t *testing.T) {
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	const code = "MOB_GOD_PILLAR_TOGUI_35_50"
	for _, tc := range []struct {
		name string
		roll uint32
		want int
	}{
		{"the last passing roll", 1000, 1},
		{"the first failing roll", 1001, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
				1: {RefObjID: 1, Codename: code, MaxHP: 100, DimensionPillar: true},
			}, nil)
			template.PillarControls = map[uint32]monster.TacticsControls{1: {SightRange: 130}}
			state := NewMonsterState(template)
			state.StartDivision("temple")
			lease, open := state.PopulationLease("temple", instance.Pack(1, 1))
			if !open {
				t.Fatal("ordinary population absent")
			}
			words := rollWords(tc.roll)
			if tc.want > 0 {
				// The landing draws its facing, band, fraction, angle and
				// activity cadence once the roll passes.
				words = append(words, 0, 0, 0, 0, 0)
			}
			state.SetRandomSource(scriptedWords(t, words))
			state.SpawnTemplePillar(QuestMonsterSpawn{Division: "temple", Population: lease,
				Codename: code, Position: Spawn{RegionID: 0x655e, X: 1000, Y: 85, Z: 1000}, NowMs: 1000})
			if got := len(state.MaterializedInstances("temple")); got != tc.want {
				t.Fatalf("roll %d spawned %d pillars, want %d", tc.roll, got, tc.want)
			}
		})
	}
}
