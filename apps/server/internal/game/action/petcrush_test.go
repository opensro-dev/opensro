/*
===========================================================================

petcrush_test.go - the pet gear's crushing blow is a damage roll, never a
share of the target's HP

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// crushTestHP is a Medusa-sized pool: the old 2% unique share was 2.4M.
	crushTestHP = 120_000_000
	// crushTestHit is one ordinary pet hit before the gear rolls.
	crushTestHit = 1000
	// crushTestUniqueType is the RefObjChar monster type of a unique.
	crushTestUniqueType = 3
	// crushTestGiant and crushTestPartyGiant are spawn rarity overrides.
	crushTestGiant      = 4
	crushTestPartyGiant = 0x14
)

/*
================
TestPetCrushingBlowDoublesTheHitOnEveryTarget

A crushing blow adds one copy of the hit, the same on a normal monster,
a giant, a party giant and a unique, however much HP the target holds.
With deadly strike also rolling the hit is tripled; without the affix
nothing changes.
================
*/
func TestPetCrushingBlowDoublesTheHitOnEveryTarget(t *testing.T) {
	rt, _, _, base := newPetCombatRuntime(t, crushTestHP, attackPetBand)
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	targets := map[string]func(*monster.Instance){
		"normal": func(m *monster.Instance) { m.Nest.HasRarityOverride, m.Ref.MonsterType = false, 0 },
		"giant": func(m *monster.Instance) {
			m.Nest.HasRarityOverride, m.Nest.RarityOverride = true, crushTestGiant
		},
		"party giant": func(m *monster.Instance) {
			m.Nest.HasRarityOverride, m.Nest.RarityOverride = true, crushTestPartyGiant
		},
		"unique": func(m *monster.Instance) {
			m.Nest.HasRarityOverride, m.Ref.MonsterType = false, crushTestUniqueType
		},
	}
	for name, shape := range targets {
		mob := base
		mob.Ref.MaxHP = crushTestHP
		shape(&mob)
		mob.CurrentHP = mob.EffectiveMaxHP()
		if name == "unique" && !mob.IsUnique() {
			t.Fatal("unique fixture is not a unique")
		}
		checkCrushRolls(t, rt, name, mob)
	}
}

/*
================
checkCrushRolls

One fresh hit per gear shape against the target: no affix, a crushing
blow, and a crushing blow beside deadly strike.
================
*/
func checkCrushRolls(t *testing.T, rt *Runtime, name string, mob monster.Instance) {
	t.Helper()
	rolls := []struct {
		name string
		mods companion.Modifiers
		want uint32
	}{
		{"no affix", companion.Modifiers{}, crushTestHit},
		{"crush", companion.Modifiers{CrushPct: 100}, 2 * crushTestHit},
		{"crush and deadly", companion.Modifiers{CrushPct: 100, DeadlyPct: 100}, 3 * crushTestHit},
	}
	for _, roll := range rolls {
		hit := []combat.Result{{Damage: crushTestHit}}
		rt.petTrainedDamage(&petTrainedStrike{mods: roll.mods}, mob, hit, 0)
		if hit[0].Damage != roll.want {
			t.Fatalf("%s, %s: damage %d of %d HP, want %d", name, roll.name, hit[0].Damage, mob.CurrentHP, roll.want)
		}
	}
}
