/*
===========================================================================

honor_reward.go - a daily quest's Activity Honor at the turn-in

Port-only, custom (#6167). A quest spec may pay Activity Honor
(QuestSpec.RewardHonor); today only the daily-quest table sets it
(daily_quests.go). The honor goes through the honor engine (port-only
rewards pay Activity Honor, #5860), never through a balance of its own.

Order: before the character door, a schedule that is behind
(honor.ErrScheduleBehind) refuses the turn-in, so the quest stays
complete and the player retries. The honor is then awarded only after
the native rewards committed, under a reference naming the quest and
the day the completion is stamped with: a turn-in the door refuses (the
objective, a level-capped EXP bar, the skill points) pays no honor, and
a daily completes once a day, so no completion pays twice. A crash
between the commit and the award, or a schedule falling behind in that
instant, loses the honor (logged) rather than paying it twice.

Without the engine (SRO_ACTIVITY_HONOR off) the honor part is skipped,
as the Job War does.

===========================================================================
*/
package quest

import (
	"errors"
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

/*
================
HonorAwarder

The honor engine's doors the turn-in uses (honor.Engine); nil is
Activity Honor off.
================
*/
type HonorAwarder interface {
	Ready() error
	Award(a honor.Award) (honor.AwardResult, error)
}

/*
================
validateHonorReward

The honor's reference is per completion day, so only an unstaged daily
quest may carry it.
================
*/
func validateHonorReward(spec QuestSpec) error {
	if spec.RewardHonor == 0 {
		return nil
	}
	if !spec.DailyReset || len(spec.Stages) > 0 {
		return fmt.Errorf("quest %s pays Activity Honor but is not an unstaged daily quest", spec.Codename)
	}
	return nil
}

/*
================
questHonorRef

The award's reference: the quest and the day its completion is stamped
with.
================
*/
func questHonorRef(def *Definition, day uint32) string {
	return fmt.Sprintf("%s:%d", def.Codename, day)
}

/*
================
questHonorAward

The award of one completion. A row outside the overall cap (honorCapped
false) pays under its own source, whose credits leave the cap's room to
every other activity.
================
*/
func questHonorAward(c *enterworld.Character, def *Definition, day uint32) honor.Award {
	source := honor.SourceDailyQuest
	if def.RewardHonorUncapped {
		source = honor.SourceDailyQuestUncapped
	}
	return honor.Award{
		CharacterID: int64(c.ID),
		Source:      source,
		Ref:         questHonorRef(def, day),
		Points:      def.RewardHonor,
		Unranked:    def.RewardHonorUnranked,
	}
}

/*
================
questHonorReady

Refuses the turn-in while the honor schedule is behind, before anything
pays.
================
*/
func (rt *Runtime) questHonorReady(def *Definition) error {
	if def.RewardHonor == 0 || rt.HonorAwards == nil {
		return nil
	}
	if err := rt.HonorAwards.Ready(); err != nil {
		return fmt.Errorf("quest reward: %s honor delayed, try again: %w", def.Codename, err)
	}
	return nil
}

/*
================
payQuestHonor

Awards a committed completion's honor; day is the completion's stamp
(0 falls back to today). A refusal here is logged: the native rewards
are already paid.
================
*/
func (rt *Runtime) payQuestHonor(c *enterworld.Character, def *Definition, day uint32) {
	if def.RewardHonor == 0 || c == nil {
		return
	}
	if rt.HonorAwards == nil {
		log.WithField("quest", def.Codename).WithField("honor", def.RewardHonor).Info("quest: activity honor is off, the honor part is skipped")
		return
	}
	if day == 0 {
		day = rt.dailyToday()
	}
	_, err := rt.HonorAwards.Award(questHonorAward(c, def, day))
	if err == nil {
		return
	}
	entry := log.WithError(err).WithField("quest", def.Codename).WithField("character", c.ID)
	if errors.Is(err, honor.ErrScheduleBehind) {
		entry.Warn("quest: the honor schedule fell behind after the turn-in committed; the honor is lost")
		return
	}
	entry.Warn("quest: honor award refused; the honor part is dropped")
}
