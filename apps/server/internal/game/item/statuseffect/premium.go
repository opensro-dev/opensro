/*
===========================================================================

premium.go - one contribution per Premium family (port-only beta services)

===========================================================================
*/
package statuseffect

// Loaded SKILL_MALL_PRE_APRU rows. Preserve both clocks so a longer
// standard service resumes when Plus ends. Never sum their luck and stats.
const (
	premiumOriginal uint32 = 7092
	premiumGlobal   uint32 = 30114
	premiumPlus     uint32 = 31120
)

/*
================
PremiumRank

A Premium buff's family rank: 2 for Plus, 1 for the standard services,
0 for any other skill. The higher rank wins (PremiumWinner); the item
use keeps one Premium buff at a time by it (action premiumfamily.go).
================
*/
func PremiumRank(id uint32) int {
	switch id {
	case premiumPlus:
		return 2
	case premiumOriginal, premiumGlobal:
		return 1
	default:
		return 0
	}
}

/*
================
PremiumWinner
================
*/
func PremiumWinner(effects []Effect) int {
	best, rank := -1, 0
	for i := range effects {
		e := &effects[i]
		if e.State != StateActive || e.StopRequested {
			continue
		}
		if r := PremiumRank(e.SkillID); r > rank {
			best, rank = i, r
		}
	}
	return best
}

/*
================
PremiumSuppressed
================
*/
func PremiumSuppressed(skill uint32, index, winner int) bool {
	return index != winner && PremiumRank(skill) != 0
}
