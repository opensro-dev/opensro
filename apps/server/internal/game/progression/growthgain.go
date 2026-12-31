/*
===========================================================================

growthgain.go - what a committed grant brought, for the history journal

The level walk (levelup.go) commits a grant; this names what landed and hands
it to the one observer that records it (Runtime.GrowthCommitted).

===========================================================================
*/
package progression

import "opensro.online/server/internal/game/enterworld"

/*
================
GrowthGain

What one committed grant moved: the levels it brought, the EXP the level walk
applied (negative for a loss), the skill EXP, and the whole skill points that
reached the balance.
================
*/
type GrowthGain struct {
	Levels, Exp, SkillExp, SkillPoints int64
}

/*
================
reportGrowth
================
*/
func (rt *Runtime) reportGrowth(character *enterworld.Character, gain GrowthGain, balance int64) {
	if rt.GrowthCommitted != nil {
		rt.GrowthCommitted(character, gain, balance)
	}
}
