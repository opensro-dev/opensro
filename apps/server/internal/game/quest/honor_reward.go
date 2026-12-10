/*
===========================================================================

honor_reward.go - a daily quest's Activity Honor at the turn-in

Port-only, custom (#6167). A quest spec may pay Activity Honor
(QuestSpec.RewardHonor); today only the daily-quest table sets it
(daily_quests.go). The honor goes through the honor engine (port-only
rewards pay Activity Honor, #5860), never through a balance of its own.

Order: the honor is awarded first, then the native rewards commit in the
character door (settleReward). The award's reference names the quest and
the real day, and the engine refuses a repeated reference, so a crash or
a refused native commit after the award is repaired by the player's
retry: the award is then a duplicate and only the native part pays. The
honor is awarded only once a read under the character door finds the
turn-in ready (the quest under way, its objective met), so a turn-in the
door would refuse pays no honor.

A schedule that is behind (honor.ErrScheduleBehind) refuses the turn-in:
the quest stays complete and the player retries. Any other refusal is
final: logged, and the native rewards still pay. Without the engine
(SRO_ACTIVITY_HONOR off) the honor part is skipped, as the Job War does.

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

// honorReadyLabel names the read-only readiness pass in the commit log.
const honorReadyLabel = "quest-honor-ready"

/*
================
HonorAwarder

The honor engine's award door (honor.Engine); nil is Activity Honor off.
================
*/
type HonorAwarder interface {
	Award(a honor.Award) (honor.AwardResult, error)
}

/*
================
validateHonorReward

The honor's reference is per real day, so only an unstaged daily quest
may carry it.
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

The award's reference: the quest and the real day of the turn-in.
================
*/
func questHonorRef(def *Definition, day uint32) string {
	return fmt.Sprintf("%s:%d", def.Codename, day)
}

/*
================
honorTurnInReady

Reads, under the character door and without changing anything, whether
the turn-in would pass the objective test settleReward applies.
================
*/
func (rt *Runtime) honorTurnInReady(c *enterworld.Character, def *Definition, force bool) bool {
	ready := false
	rt.deps.Update(c, honorReadyLabel, func() bool {
		at := activeQuestIndex(c, def.RefID)
		ready = at >= 0 && (force || stageObjectiveMet(c, def, c.ActiveQuests[at]))
		return false
	})
	return ready
}

/*
================
payQuestHonor

Awards the quest's honor before the native commit; returns an error only
when the turn-in must be refused (the schedule is behind).
================
*/
func (rt *Runtime) payQuestHonor(c *enterworld.Character, def *Definition, force bool) error {
	if def.RewardHonor == 0 || c == nil {
		return nil
	}
	if rt.HonorAwards == nil {
		log.WithField("quest", def.Codename).WithField("honor", def.RewardHonor).Info("quest: activity honor is off, the honor part is skipped")
		return nil
	}
	if !rt.honorTurnInReady(c, def, force) {
		return nil
	}
	award := honor.Award{
		CharacterID: int64(c.ID),
		Source:      honor.SourceDailyQuest,
		Ref:         questHonorRef(def, rt.dailyToday()),
		Points:      def.RewardHonor,
		Unranked:    def.RewardHonorUnranked,
		Uncapped:    def.RewardHonorUncapped,
	}
	_, err := rt.HonorAwards.Award(award)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, honor.ErrScheduleBehind):
		return fmt.Errorf("quest reward: %s honor delayed, try again: %w", def.Codename, err)
	default:
		log.WithError(err).WithField("quest", def.Codename).Warn("quest: honor award refused; the honor part is dropped")
		return nil
	}
}
