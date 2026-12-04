/*
===========================================================================

attackpower_scale_test.go - a monster's attack-power range scales by kind

#5283 (audit U3-10): the reference server forms a monster attacker's
physical and magical range ends from its attack-power stat plus the
skill's att range, multiplies the sum by 1.2 for a party monster
(population kind 1) and by 1.5 more for a grade-6 elite, and holds each
end to 0..999,999. The port formed the sum and skipped the multiplier,
so a party monster and a Forgotten World elite hit with an unscaled
range. These pins cover the three monster shapes the issue names and
the player gate.

===========================================================================
*/

package combat

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestMonsterAttackRangeScalesByKindAndGrade

A 100..100 authored range against no defense: an ordinary monster
lands 100, a party monster 120, a grade-6 elite 150, a party elite
180, and a giant (grade 4) still 100 - the giant's factor lives in the
damage scale (impactfinish.go), not in this range.
================
*/
func TestMonsterAttackRangeScalesByKindAndGrade(t *testing.T) {
	roll := func() (uint32, error) { return 0, nil }
	defender := Stats{Level: 1}
	for _, tc := range []struct {
		name   string
		rarity uint8
		flags  uint32
		want   uint32
	}{
		{"ordinary", 0x00, physicalAttackFlag, 100},
		{"party", 0x10, physicalAttackFlag, 120},
		{"grade six elite", 0x06, physicalAttackFlag, 150},
		{"party elite", 0x16, physicalAttackFlag, 180},
		{"party elite magical", 0x16, magicalAttackFlag, 180},
		{"giant unchanged", 0x04, physicalAttackFlag, 100},
	} {
		attacker := Stats{Level: 1, HitRate: 1, Rarity: tc.rarity}
		attack := enterworld.SkillAttack{Present: true, Flags: tc.flags, Percent: 100, Min: 100, Max: 100}
		result, err := ResolveMonster(attacker, defender, attack, roll)
		if err != nil || result.Damage != tc.want {
			t.Fatalf("%s: damage %d, want %d (err %v)", tc.name, result.Damage, tc.want, err)
		}
	}
}

/*
================
TestMonsterAttackRangeScalesTheStatSumAndHoldsTheCap

The scaled sum is the attack-power stat plus the skill's range (50 +
50 lands like the authored 100), and each end is held at 999,999: a
900,000 range on a party elite would run to 1,620,000 unheld.
================
*/
func TestMonsterAttackRangeScalesTheStatSumAndHoldsTheCap(t *testing.T) {
	roll := func() (uint32, error) { return 0, nil }
	defender := Stats{Level: 1}
	attacker := Stats{Level: 1, HitRate: 1, PhysicalAttackMin: 50, PhysicalAttackMax: 50, Rarity: 0x10}
	attack := enterworld.SkillAttack{Present: true, Flags: physicalAttackFlag, Percent: 100, Min: 50, Max: 50}
	result, err := ResolveMonster(attacker, defender, attack, roll)
	if err != nil || result.Damage != 120 {
		t.Fatalf("stat plus skill sum: damage %d, want 120 (err %v)", result.Damage, err)
	}
	attacker = Stats{Level: 1, HitRate: 1, Rarity: 0x16}
	attack = enterworld.SkillAttack{Present: true, Flags: physicalAttackFlag, Percent: 100, Min: 900000, Max: 900000}
	result, err = ResolveMonster(attacker, defender, attack, roll)
	if err != nil || result.Damage != 999999 {
		t.Fatalf("capped end: damage %d, want 999999 (err %v)", result.Damage, err)
	}
}

/*
================
TestPlayerAttackRangeIgnoresTheMonsterScale

The multiplier is a monster attacker's: a player calculation keeps the
plain range even when the snapshot carries a party-elite rarity byte.
================
*/
func TestPlayerAttackRangeIgnoresTheMonsterScale(t *testing.T) {
	roll := func() (uint32, error) { return 0, nil }
	attack := enterworld.SkillAttack{Present: true, Flags: physicalAttackFlag, Percent: 100, Min: 100, Max: 100}
	plain := Stats{Level: 1, MaxLevel: 1, Strength: 32, Intellect: 32, HitRate: 50}
	party := plain
	party.Rarity = 0x16
	calculation := func(attacker Stats) AttackCalculation {
		return AttackCalculation{Attack: attack, OriginalFlags: attack.Flags, Lanes: physicalAttackFlag, Player: true}
	}
	base, err := ResolveCalculation(plain, Stats{Level: 1}, calculation(plain), roll)
	if err != nil || base.Damage == 0 {
		t.Fatalf("player range baseline: damage %d (err %v)", base.Damage, err)
	}
	scaled, err := ResolveCalculation(party, Stats{Level: 1}, calculation(party), roll)
	if err != nil || scaled.Damage != base.Damage {
		t.Fatalf("player range with a rarity byte: damage %d, want the plain %d (err %v)", scaled.Damage, base.Damage, err)
	}
}
