/*
===========================================================================

skillcastingkind.go - native cast handler identifiers

===========================================================================
*/
package enterworld

/*
==================
SkillActionHandler

RefSkill+0x168, column 68: the handler-kind index the server's
action-handler table reads. The row reader fills the columns in order, so it is
the word before Param1 (+0x16C).
Every shipped row with a flying speed is 1 and every dura row is 3, but a
projectile may fly at speed 0 (SKILL_EU_CROSSBOW_BASE_01,
SKILL_CH_SPEAR_SHOOT_*), so the speed does not stand in for the kind.
==================
*/
type SkillActionHandler uint8

const (
	SkillActionInstant    SkillActionHandler = 0
	SkillActionProjectile SkillActionHandler = 1
	SkillActionPersistent SkillActionHandler = 3
	SkillActionContinuous SkillActionHandler = 4
)
