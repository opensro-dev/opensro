/*
===========================================================================

enraged_attack_test.go - an Enraged variant's two attack factors

Port-only, custom (SRO_SERVER_MISSIONS, F13): an Enraged variant carries
a physical factor (LevelClampAttackScale) and a magical one
(MagicalAttackScale), each applied to its own lane before the grade
multiplier. A monster with no magical factor scales both lanes with the
shared one, as the level clamp always did.

===========================================================================
*/

package combat

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestEnragedAttackFactorsApplyPerLane

A 100..100 range against no defense, physical 1.5 and magical 2.0: the
physical hit lands 150, the magical 200; a monster with only the shared
factor lands 150 on both.
================
*/
func TestEnragedAttackFactorsApplyPerLane(t *testing.T) {
	roll := func() (uint32, error) { return 0, nil }
	defender := Stats{Level: 1}
	for _, tc := range []struct {
		name    string
		flags   uint32
		magical float32
		want    uint32
	}{
		{"physical", physicalAttackFlag, 2, 150},
		{"magical", magicalAttackFlag, 2, 200},
		{"magical, shared factor", magicalAttackFlag, 0, 150},
	} {
		attack := enterworld.SkillAttack{Present: true, Flags: tc.flags, Percent: 100, Min: 100, Max: 100}
		attacker := Stats{Level: 1, HitRate: 1, LevelClampAttackScale: 1.5, MagicalAttackScale: tc.magical}
		result, err := ResolveMonster(attacker, defender, attack, roll)
		if err != nil || result.Damage != tc.want {
			t.Fatalf("%s: damage %d, want %d (err %v)", tc.name, result.Damage, tc.want, err)
		}
	}
}
