/*
===========================================================================

student_reward_internal_test.go - the SRO_ACADEMY_REWARD rule

===========================================================================
*/
package mentor

import (
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestStudentBuffLastsUntilTheRewardLevel

Natively a level 40 student saves nothing up. Under the rule they do until
the reward level.
================
*/
func TestStudentBuffLastsUntilTheRewardLevel(t *testing.T) {
	const t0 = int64(1_762_934_400_000)
	for _, tc := range []struct {
		rule  bool
		level int64
		saves bool
	}{
		{false, 39, true}, {false, 40, false},
		{true, 40, true}, {true, RewardStudentLevel - 1, true}, {true, RewardStudentLevel, false},
	} {
		rt := &InviteRuntime{AcademyReward: tc.rule}
		rt.hydrateBuffCamp(buffTestDivision, 7, []domain.TrainingCampMemberRecord{{CharID: 12, Kind: MemberKindStudent}})
		_, _, frames := rt.CampKillGrant(buffTestDivision, buffTestCharacter(12, tc.level), 1000, 500, 1000, t0)
		if saves := len(frames) == 1; saves != tc.saves {
			t.Errorf("rule %v, level %d: saves up = %v, want %v", tc.rule, tc.level, saves, tc.saves)
		}
	}
}

/*
================
TestGuardianIsPaidForAnEarlyStudent

The Guardian is paid when a student who joined at level 30 or below is at
the reward level: not for a later join, not for an assistant, not for the
Guardian's own levels, and never with the rule off.
================
*/
func TestGuardianIsPaidForAnEarlyStudent(t *testing.T) {
	members := []domain.TrainingCampMemberRecord{
		{CharID: 11, Kind: MemberKindSubMentor, JoinLevel: 30},
		{CharID: 12, Kind: MemberKindStudent, JoinLevel: RewardMaxJoinLevel},
		{CharID: 13, Kind: MemberKindStudent, JoinLevel: RewardMaxJoinLevel + 1},
		{CharID: 10, Kind: MemberKindMaster, JoinLevel: 1},
	}
	for _, tc := range []struct {
		name      string
		rule      bool
		id, level int64
		want      []int64
	}{
		{"early student", true, 12, RewardStudentLevel, []int64{10, 12}},
		{"a later level asks again", true, 12, RewardStudentLevel + 3, []int64{10, 12}},
		{"below the level", true, 12, RewardStudentLevel - 1, nil},
		{"late join", true, 13, RewardStudentLevel, nil},
		{"assistant", true, 11, RewardStudentLevel, nil},
		{"the Guardian", true, 10, RewardStudentLevel, nil},
		{"rule off", false, 12, RewardStudentLevel, nil},
	} {
		var paid []int64
		rt := &InviteRuntime{AcademyReward: tc.rule, PayGuardian: func(guardianID, studentID int64) {
			paid = append(paid, guardianID, studentID)
		}}
		rt.rewardGuardian(members, tc.id, tc.level)
		if !slices.Equal(paid, tc.want) {
			t.Errorf("%s: paid %v, want %v", tc.name, paid, tc.want)
		}
	}
}
