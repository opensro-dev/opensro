/*
===========================================================================

premiumswitch.go - what a premium switch-over retires besides the keepers

Port-only, not native (SRO_PREMIUM_UPGRADE): native refuses every
premium while one runs (0x1894), so it never has to end a premium early.
A switch-over (premiumUpgradePlan) does: the replaced ticket's keepers
leave in installPremiumSwap, and when that ticket came from a premium
package, the package's timed buff (its USU1 skill, the hand on the
buff bar) must leave too. Otherwise the old package's buff runs beside
the new one, and a package of the same kind is refused outright: a
persistent skill job of that id already runs (commitCharacterEffect).

The package is found through the character's own composite jobs: each
records the package that started it, and a package whose UIU1 entry
names the replaced ticket owns that ticket's buff.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
packageBuffsOf

The USU1 skill ids of package when one of its UIU1 entries is ticket;
nil when the package does not carry that ticket.
================
*/
func (rt *Runtime) packageBuffsOf(pkg *enterworld.ItemRef, ticket string) []uint32 {
	entries, ok := compositeEntries(pkg)
	if !ok {
		return nil
	}
	carries := false
	var skills []string
	for _, entry := range entries {
		switch entry.tag {
		case compositeUseInternalItem:
			carries = carries || entry.args[0] == ticket
		case compositeUseSkill:
			skills = append(skills, entry.args[0])
		}
	}
	if !carries {
		return nil
	}
	var ids []uint32
	for _, codename := range skills {
		if skill, found := rt.compositeSkill(codename); found {
			ids = append(ids, skill.ID)
		}
	}
	return ids
}

/*
================
replacedPremiumBuffs

Every buff skill id owned by a package, among those the character's
composite jobs record, that carried the replaced ticket.
================
*/
func (rt *Runtime) replacedPremiumBuffs(c *enterworld.Character, replaced *enterworld.ItemRef) map[uint32]bool {
	buffs := map[uint32]bool{}
	seen := map[uint32]bool{}
	items := rt.deps.ItemReferences()
	for _, job := range c.CompositeJobs {
		if seen[job.PackageRefObjID] {
			continue
		}
		seen[job.PackageRefObjID] = true
		pkg, found := items.ItemRefByID(job.PackageRefObjID)
		if !found || pkg == nil {
			continue
		}
		for _, id := range rt.packageBuffsOf(pkg, replaced.Codename) {
			buffs[id] = true
		}
	}
	return buffs
}

/*
================
retireReplacedPremiumBuffs

Ends the running instances of the replaced premium's package buffs,
inside the item-use door. public goes to every viewer with the use's
broadcast, actor to the user alone.
================
*/
func (rt *Runtime) retireReplacedPremiumBuffs(division string, c *enterworld.Character, replaced *enterworld.ItemRef, nowMs int64) (public, actor []wire.Frame) {
	if replaced == nil || rt.effects == nil {
		return nil, nil
	}
	buffs := rt.replacedPremiumBuffs(c, replaced)
	if len(buffs) == 0 {
		return nil, nil
	}
	var tokens []uint32
	for _, effect := range rt.effects.Snapshot(division, c.Name) {
		if buffs[effect.SkillID] {
			tokens = append(tokens, effect.InstanceToken)
		}
	}
	if len(tokens) == 0 {
		return nil, nil
	}
	return rt.finishEndedEffects(division, c, rt.effects.RetireInstances(division, c.Name, tokens), nowMs)
}
