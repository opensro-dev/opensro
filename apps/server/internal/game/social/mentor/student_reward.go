/*
===========================================================================

student_reward.go - an Academy worth joining while levels come fast

Port-only, custom (SRO_ACADEMY_REWARD; off is native). Natively a student
saves up and uses the cumulated buff below level 40 and can pass it after
an hour, but on a shard with raised EXP rates nobody is below 40 for an
hour. And the Guardian's honor for a graduate is off with Activity Honor
(FreezeCampHonor), because throwaway characters farmed it.

With the rule on a student keeps the buff until RewardStudentLevel, and
the Guardian earns Activity Honor when a student who joined at
rewardMaxJoinLevel or below gets there. The weekly limit keeps a
Guardian's own extra characters from being worth the trouble. Graduation
itself keeps its native levels.

===========================================================================
*/
package mentor

import (
	"os"
	"strings"

	"opensro.online/server/internal/domain"
)

// EnvAcademyReward turns the rule on ("on", "1", "true").
const EnvAcademyReward = "SRO_ACADEMY_REWARD"

const (
	// RewardStudentLevel is where a student's buff ends and the Guardian is
	// paid, under the rule.
	RewardStudentLevel = 90
	// RewardGuardianHonor is the Activity Honor of one such student, and
	// RewardStudentsPerWeek how many of them pay in one honor week.
	RewardGuardianHonor   = 5
	RewardStudentsPerWeek = 3
	// RewardMaxJoinLevel is the highest join level that pays: the native
	// limit of the graduation honor.
	RewardMaxJoinLevel = 30
)

/*
================
AcademyRewardFromEnv
================
*/
func AcademyRewardFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvAcademyReward))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
studentBuffCap

The level at which a student's buff ends: the native 40, or the rule's.
================
*/
func (r *InviteRuntime) studentBuffCap() int64 {
	if r.AcademyReward {
		return RewardStudentLevel
	}
	return buffLevelCap
}

/*
================
rewardGuardian

Pays the Guardian for a student who reached the rule's level. Every later
level asks again, and the honor ledger pays one student once for good: so
a reward the Guardian's full day or week refused is made up at the
student's next level.
================
*/
func (r *InviteRuntime) rewardGuardian(members []domain.TrainingCampMemberRecord, studentID, level int64) {
	if !r.AcademyReward || r.PayGuardian == nil || level < RewardStudentLevel {
		return
	}
	var guardianID int64
	earned := false
	for _, member := range members {
		switch {
		case member.Kind == MemberKindMaster:
			guardianID = member.CharID
		case member.CharID == studentID:
			earned = member.Kind == MemberKindStudent && member.JoinLevel <= RewardMaxJoinLevel
		}
	}
	if earned && guardianID != 0 {
		r.PayGuardian(guardianID, studentID)
	}
}
