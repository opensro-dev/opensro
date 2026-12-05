/*
===========================================================================

levelclamp_attack_test.go - a clamped monster's attack range

Port-only, not native (SRO_MOB_LEVEL_CLAMP): a monster the clamp rewrote
carries an attack factor that takes its stat-plus-skill range down
before the grade multiplier. Zero, every native monster, changes
nothing.

===========================================================================
*/

package combat

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestLevelClampAttackScaleTakesTheRangeDownBeforeTheGrade

A 100..100 range against no defense: native lands 100, a 0.6 factor 60,
and a party copy of the clamped monster 72 (60 times the party 1.2), so
a promotion scales from the clamped range.
================
*/
func TestLevelClampAttackScaleTakesTheRangeDownBeforeTheGrade(t *testing.T) {
	roll := func() (uint32, error) { return 0, nil }
	defender := Stats{Level: 1}
	attack := enterworld.SkillAttack{Present: true, Flags: physicalAttackFlag, Percent: 100, Min: 100, Max: 100}
	for _, tc := range []struct {
		name   string
		scale  float32
		rarity uint8
		want   uint32
	}{
		{"native", 0, 0x00, 100},
		{"clamped", 0.6, 0x00, 60},
		{"clamped party", 0.6, 0x10, 72},
	} {
		attacker := Stats{Level: 1, HitRate: 1, Rarity: tc.rarity, LevelClampAttackScale: tc.scale}
		result, err := ResolveMonster(attacker, defender, attack, roll)
		if err != nil || result.Damage != tc.want {
			t.Fatalf("%s: damage %d, want %d (err %v)", tc.name, result.Damage, tc.want, err)
		}
	}
}

/*
================
TestMonsterStatsCarryTheLevelClampAttackScale

The factor rides from the reference into the attacker's stats; a native
reference carries zero.
================
*/
func TestMonsterStatsCarryTheLevelClampAttackScale(t *testing.T) {
	ref := monster.MonsterRef{CombatPinned: true, Level: 99, LevelClampAttackScale: 0.75}
	stats, err := MonsterStats(ref)
	if err != nil || stats.LevelClampAttackScale != 0.75 {
		t.Fatalf("clamped: scale %v, want 0.75 (err %v)", stats.LevelClampAttackScale, err)
	}
	ref.LevelClampAttackScale = 0
	stats, err = MonsterStats(ref)
	if err != nil || stats.LevelClampAttackScale != 0 {
		t.Fatalf("native: scale %v, want 0 (err %v)", stats.LevelClampAttackScale, err)
	}
}
