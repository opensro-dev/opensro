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
premiumRank
================
*/
func premiumRank(id uint32) int {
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
		if r := premiumRank(e.SkillID); r > rank {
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
	return index != winner && premiumRank(skill) != 0
}
