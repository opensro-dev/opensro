/*
===========================================================================

uniquedamage_test.go - the Devil's Spirit stone's extra damage on uniques

===========================================================================
*/
package combat

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestUniqueDamageGrowsOnlyHitsOnUniques

An attacker with the stone's 10 % deals 110 % to a unique, rounded down,
and the plain damage to anything else; without the option a unique takes
the plain damage too.
================
*/
func TestUniqueDamageGrowsOnlyHitsOnUniques(t *testing.T) {
	stone := Stats{UniqueDamagePercent: 10}
	unique := Stats{Unique: true}
	for _, c := range []struct {
		attacker, defender Stats
		damage, want       uint32
	}{
		{stone, unique, 1000, 1100},
		{stone, unique, 15, 16},
		{stone, Stats{}, 1000, 1000},
		{Stats{}, unique, 1000, 1000},
		{stone, unique, 0, 0},
	} {
		if got := UniqueDamage(c.attacker, c.defender, c.damage); got != c.want {
			t.Fatalf("UniqueDamage(%+v, %+v, %d) = %d, want %d", c.attacker.UniqueDamagePercent, c.defender.Unique, c.damage, got, c.want)
		}
	}
}

/*
================
TestMonsterInstanceStatsMarkUniques

A unique's instance (rarity grade 3, or a nest override naming one) is
marked Unique; an ordinary monster is not.
================
*/
func TestMonsterInstanceStatsMarkUniques(t *testing.T) {
	ref := monster.MonsterRef{CombatPinned: true, PhysicalDefense: 100, MagicalDefense: 100}
	ordinary, unique := ref, ref
	unique.MonsterType = 3
	for _, c := range []struct {
		instance monster.Instance
		want     bool
	}{
		{monster.Instance{Ref: ordinary}, false},
		{monster.Instance{Ref: unique}, true},
		{monster.Instance{Ref: ordinary, Nest: monster.NestRow{HasRarityOverride: true, RarityOverride: 3}}, true},
	} {
		s, err := MonsterInstanceStats(c.instance)
		if err != nil || s.Unique != c.want {
			t.Fatalf("rarity %d: unique %v, %v; want %v", c.instance.Rarity(), s.Unique, err, c.want)
		}
	}
}
