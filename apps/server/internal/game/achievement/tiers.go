/*
===========================================================================

tiers.go - the Activity Honor tier of each achievement (#6176)

Port-only, custom: the later client's achievements reward titles only.
The shard pays Activity Honor for a completion, once, by tier
(SRO_ACTIVITY_HONOR_REWARDS achievement-1 to achievement-4; the
achievement keys are unranked and outside the daily total, see
honor/earncaps.go). The honor ledger's reference keeps a completion
from paying twice.

The tiers are the port's reading of the table, recorded as an
inference in questions.txt: tier 1 is the first step of a ladder or
an early chore, tier 4 the ladder's last rung and the end-game
uniques; an unlisted achievement pays tier 1.

===========================================================================
*/
package achievement

import "fmt"

// The tiers, and the honor source a tier pays under.
const (
	tierLow          = 1
	tierMiddle       = 2
	tierHigh         = 3
	tierTop          = 4
	honorSourceTier  = "achievement-%d"
	honorRefTemplate = "achievement:%d:%d"
)

// tierOf maps each in-service achievement to its tier.
var tierOf = map[uint32]int{
	1: tierLow, 2: tierLow, 5: tierLow, 8: tierLow, 13: tierLow,
	3: tierMiddle, 4: tierMiddle, 6: tierMiddle, 9: tierMiddle, 14: tierMiddle,
	15: tierMiddle, 23: tierMiddle, 26: tierMiddle, 29: tierMiddle, 91: tierMiddle,
	7: tierHigh, 10: tierHigh, 16: tierHigh, 18: tierHigh, 24: tierHigh,
	27: tierHigh, 30: tierHigh, 92: tierHigh,
	11: tierTop, 17: tierTop, 19: tierTop, 20: tierTop, 21: tierTop,
	22: tierTop, 25: tierTop, 28: tierTop, 31: tierTop,
}

/*
================
Tier

The achievement's honor tier, 1 to 4.
================
*/
func Tier(achieveID uint32) int {
	if tier, ok := tierOf[achieveID]; ok {
		return tier
	}
	return tierLow
}

/*
================
HonorSource

The honor source a completion pays under (achievement-<tier>).
================
*/
func HonorSource(achieveID uint32) string {
	return fmt.Sprintf(honorSourceTier, Tier(achieveID))
}

/*
================
HonorRef

The completion's ledger reference: one per character and achievement,
so a replayed completion cannot pay twice.
================
*/
func HonorRef(achieveID uint32, characterID int64) string {
	return fmt.Sprintf(honorRefTemplate, achieveID, characterID)
}
