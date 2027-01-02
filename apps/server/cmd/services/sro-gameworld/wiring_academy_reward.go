/*
===========================================================================

wiring_academy_reward.go - the Academy reward (SRO_ACADEMY_REWARD)

Port-only, custom; off is native. Joins the Academy's rule
(mentor/student_reward.go) to the Activity Honor engine and describes it
in the public rules. Without Activity Honor the student's longer buff
still works, and no Guardian is paid.

===========================================================================
*/
package main

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/social/mentor"
)

// academyRewardRef names one student's reward in the honor ledger.
const academyRewardRef = "student:%d"

/*
================
installAcademyReward
================
*/
func (game *gameplayPlane) installAcademyReward() {
	game.mentorInvites.AcademyReward = mentor.AcademyRewardFromEnv()
	if !game.mentorInvites.AcademyReward || game.honorEngine == nil {
		return
	}
	engine := game.honorEngine
	game.mentorInvites.PayGuardian = func(guardianID, studentID int64) {
		_, err := engine.Award(honor.Award{
			CharacterID: guardianID, Source: honor.SourceAcademy, Ref: fmt.Sprintf(academyRewardRef, studentID),
			Points: mentor.RewardGuardianHonor, WeekLimit: mentor.RewardGuardianHonor * mentor.RewardStudentsPerWeek, Once: true,
		})
		if err != nil {
			log.WithError(err).WithField("character", guardianID).Warn("academy: a student's honor was refused; the next level asks again")
		}
	}
}

/*
================
academyHonorSource

The reward in the website's honor guide.
================
*/
func academyHonorSource(config honor.Config) publicstats.HonorSource {
	source := publicstats.HonorSource{Key: honor.SourceAcademy, Label: "Academy Guardian",
		Awards: []publicstats.HonorAward{{Key: honor.SourceAcademy, Points: mentor.RewardGuardianHonor,
			Text: fmt.Sprintf("%d when a student who joined at level %d or below reaches level %d, for up to %d students a week",
				mentor.RewardGuardianHonor, mentor.RewardMaxJoinLevel, mentor.RewardStudentLevel, mentor.RewardStudentsPerWeek)}}}
	source.Cap, _ = config.CapFor(source.Key)
	return source
}

/*
================
academyRewardRule
================
*/
func academyRewardRule() publicstats.Rule {
	return publicstats.Rule{Flag: mentor.EnvAcademyReward, On: mentor.AcademyRewardFromEnv(),
		Native: "A student saves up and uses the Academy's bonus EXP below level 40. The Guardian earns honor when a student graduates.",
		Now: fmt.Sprintf("A student saves up and uses the bonus EXP until level %d. The Guardian earns %d Activity Honor when a student who joined at level %d or below reaches level %d, for up to %d students a week. It does not count for the weekly ranking.",
			mentor.RewardStudentLevel, mentor.RewardGuardianHonor, mentor.RewardMaxJoinLevel, mentor.RewardStudentLevel, mentor.RewardStudentsPerWeek),
		Why: "Levels come fast here: below level 40 there was no time to use the bonus, and a Guardian had no reward."}
}
