/*
===========================================================================

socketpassives.go - the always-on socket stones the kill and Berserk read (#3911)

Port-only, not native to v1.150, behind SRO_SOCKET_ALCHEMY: with it off the
skill table has no stone rows and both answer nothing. Each is read where it
is paid, from the items worn at that moment.

===========================================================================
*/
package action

import "opensro.online/server/internal/game/enterworld"

const (
	percentWhole     = 100
	msPerStoneSecond = 1000
)

/*
================
socketSkillExpBonus

The skill experience a kill pays on top of base, as every other bonus is
worked out on the base. Skill points are made from it.
================
*/
func (rt *Runtime) socketSkillExpBonus(c *enterworld.Character, base int64) int64 {
	percent := enterworld.HighestLentPassive(c, rt.deps.SkillData(), func(p enterworld.SkillPassiveParameters) uint32 { return p.SkillExpPercent })
	return max(0, base) * int64(percent) / percentWhole
}

/*
================
socketBerserkExtraMs

The extra time of a Berserk that starts now.
================
*/
func (rt *Runtime) socketBerserkExtraMs(c *enterworld.Character) int64 {
	seconds := enterworld.HighestLentPassive(c, rt.deps.SkillData(), func(p enterworld.SkillPassiveParameters) uint32 { return p.BerserkSeconds })
	return int64(seconds) * msPerStoneSecond
}
