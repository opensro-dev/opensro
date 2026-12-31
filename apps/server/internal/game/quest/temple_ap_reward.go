/*
===========================================================================

temple_ap_reward.go - a quest reward row's temple area points (#5994)

Port-only, not native to v1.150: the reward row's AP and APType fields
(_RefQuestReward) pay Egypt temple area points through the action lane's
book. The v1.188 GameServer sends the row's APType string, the player's
job byte and the AP dword to the ShardManager (0x74DB); this port owns
both sides in one process, so the composition root binds the division
and the action runtime resolves the association and union.

Order: the native rewards commit first, then the points are saved, as
the reference reward step sends 0x74DB during the grant. A failed save
is logged and the native reward stands; a character outside a job suit
(job 0) pays no union, as the ShardManager ignores any other job byte.

===========================================================================
*/
package quest

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

/*
================
validateTempleAPReward

An AP reward must name one of the two associations; no other string is
accepted, as the native reward row loader checks the APType against
TEMPLE_ANUBIS and TEMPLE_HAROERIS.
================
*/
func validateTempleAPReward(spec QuestSpec) error {
	if spec.RewardAP == 0 && spec.RewardAPType == "" {
		return nil
	}
	if spec.RewardAP <= 0 {
		return fmt.Errorf("quest %s temple AP reward must be positive", spec.Codename)
	}
	if _, ok := pharaohtemple.AreaForAssociation(spec.RewardAPType); !ok {
		return fmt.Errorf("quest %s names unknown temple association %q", spec.Codename, spec.RewardAPType)
	}
	return nil
}

/*
================
payTempleAP

Awards a committed completion's temple area points to the character's
union; job is the dressed job byte read under the character door. A
refusal here is logged: the native rewards are already paid.
================
*/
func (rt *Runtime) payTempleAP(c *enterworld.Character, def *Definition, job uint8) {
	if def.RewardAP <= 0 || c == nil || rt.AwardTempleAP == nil {
		return
	}
	if err := rt.AwardTempleAP(job, def.RewardAPType, def.RewardAP); err != nil {
		log.WithError(err).WithField("quest", def.Codename).WithField("character", c.ID).
			Warn("quest: temple area points could not be saved; the reward is dropped")
	}
}
