/*
===========================================================================

premiumfamily.go - one Premium buff at a time (port-only)

The Premium packages cast an APRU buff (SKILL_MALL_PRE_APRU_*), one per
family: the original and the Global standard service, and Premium Plus.
They sit in different skill groups, so nothing in the buff system keeps
two apart. A package with a Premium ticket already refuses or switches
over while a Premium runs (planCompositeTicket), but the Expert package
(ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL) casts the Global standard buff
with no ticket, so it landed beside a running Plus, and a Plus package
used later never retired it: the #bug-reports thread of 2026-12-16 ("two
Premium Buffs", 25 characters on the live shard). The weaker one never
applied (statuseffect PremiumWinner), but both showed.

The item use now keeps one: a package whose Premium buff ranks below a
running one is refused with the premium-active notice and nothing is
consumed, as a weaker ticket is (premiumGradeBelow, owner 2026-12-07,
#5962); one that ranks equal or higher ends the running Premium buffs
of other skills before it casts. The same buff while it runs is refused
the same way: a running timed job of one skill refuses its second cast
(commitCharacterEffect), which left a second Expert package with no
answer at all.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
incomingPremium

The strongest Premium buff among the skills a package casts: its skill
id and rank, rank 0 when it casts none.
================
*/
func incomingPremium(skills []enterworld.SkillRow) (uint32, int) {
	var id uint32
	rank := 0
	for _, skill := range skills {
		if r := statuseffect.PremiumRank(skill.ID); r > rank {
			id, rank = skill.ID, r
		}
	}
	return id, rank
}

/*
================
runningPremiumBuffs

The character's live Premium buffs.
================
*/
func (rt *Runtime) runningPremiumBuffs(division string, c *enterworld.Character) []statuseffect.Effect {
	if rt.effects == nil {
		return nil
	}
	var running []statuseffect.Effect
	for _, effect := range rt.effects.Snapshot(division, c.Name) {
		if effect.State != statuseffect.StateActive || effect.StopRequested {
			continue
		}
		if statuseffect.PremiumRank(effect.SkillID) != 0 {
			running = append(running, effect)
		}
	}
	return running
}

/*
================
premiumBuffRefusal

The premium-active refusal when the package's Premium buff ranks below
one the character already runs, or already runs itself; 0 otherwise.
The buffs of a premium the package's ticket switches over from
(replaced, planCompositeTicket) end before the cast and never refuse
it. Read before any state changes.
================
*/
func (rt *Runtime) premiumBuffRefusal(division string, c *enterworld.Character, skills []enterworld.SkillRow, replaced *enterworld.ItemRef) uint8 {
	id, rank := incomingPremium(skills)
	if rank == 0 {
		return 0
	}
	retiring := map[uint32]bool{}
	if replaced != nil {
		retiring = rt.replacedPremiumBuffs(c, replaced)
	}
	for _, effect := range rt.runningPremiumBuffs(division, c) {
		if retiring[effect.SkillID] {
			continue
		}
		if effect.SkillID == id || statuseffect.PremiumRank(effect.SkillID) > rank {
			return errCodePremiumActive
		}
	}
	return 0
}

/*
================
retireOutrankedPremiumBuffs

Ends the running Premium buffs of other skills that the package's
Premium buff equals or outranks, inside the item-use door, before the
package's own buff is cast. public goes to every viewer with the use's
broadcast, actor to the user alone.
================
*/
func (rt *Runtime) retireOutrankedPremiumBuffs(division string, c *enterworld.Character, skills []enterworld.SkillRow, nowMs int64) (public, actor []wire.Frame) {
	id, rank := incomingPremium(skills)
	if rank == 0 {
		return nil, nil
	}
	var tokens []uint32
	for _, effect := range rt.runningPremiumBuffs(division, c) {
		if effect.SkillID != id && statuseffect.PremiumRank(effect.SkillID) <= rank {
			tokens = append(tokens, effect.InstanceToken)
		}
	}
	if len(tokens) == 0 {
		return nil, nil
	}
	return rt.finishEndedEffects(division, c, rt.effects.RetireInstances(division, c.Name, tokens), nowMs)
}
