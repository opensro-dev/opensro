/*
===========================================================================
crown_unique_test.go - exercise the Crown effect on the kill path
===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	crownMonsterHP  = 100
	crownTestToken  = 1
	crownMissRoll   = 6912
	crownNormalRoll = 850
	crownFull       = 5
	crownUnique     = 3
	crownLateUnique = 8
	crownNormal     = 0
	crownActive     = 1
)

/*
================
TestCrownUniqueGain
Check both grades, the native wrap boundary and an ordinary boosted roll.
================
*/
func TestCrownUniqueGain(t *testing.T) {
	rt, _, actor, mob := newCombatTestRuntime(t, crownMonsterHP)
	rt.effects.Apply(statuseffect.Effect{
		DivisionID: testDivision, CharacterName: actor.Name,
		SkillID: HonorBuffCrownSkillID, SkillGroup: HonorBuffCrownSkillID,
		InstanceToken: crownTestToken, State: statuseffect.StateActive,
	})
	if !rt.hasCrownHonorBuff(testDivision, actor) {
		t.Fatal("Crown was not applied")
	}
	roster := rewardRoster{division: testDivision}
	mob.Nest.HasRarityOverride = true
	for _, tc := range []struct {
		setting     string
		grade, mode uint8
		roll        uint32
		want        uint8
	}{
		{"", crownUnique, 0, crownMissRoll, 0},
		{"off", crownLateUnique, 0, crownMissRoll, 0},
		{"on", crownUnique, 0, crownMissRoll, crownFull},
		{"on", crownLateUnique, 0, crownMissRoll, crownFull},
		{"on", crownUnique, crownActive, crownMissRoll, 0},
		{"on", crownNormal, 0, crownNormalRoll, 1},
		{"off", crownNormal, 0, crownNormalRoll, 1},
	} {
		t.Setenv(EnvCrownUniqueGain, tc.setting)
		rt.CrownUniqueGain = CrownUniqueGainFromEnv()
		actor.BerserkPoints = 0
		actor.NativeBodyStatus = tc.mode
		mob.Nest.RarityOverride = tc.grade
		rt.BerserkRoll = func() (uint32, error) { return tc.roll, nil }
		frames := rt.grantBerserkForKill(actor, roster, simulation.MonsterDamageResult{Instance: mob, Fatal: true})
		if actor.BerserkPoints != tc.want || (len(frames) > 0) != (tc.want > 0) {
			t.Errorf("%+v got %d points and %d recipients", tc, actor.BerserkPoints, len(frames))
		}
	}
}
