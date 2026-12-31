/*
===========================================================================

skillcooldown.go - remaining authoritative reuse deadlines at world entry

Browser entry restores the existing server cooldown manager rather than
starting new casts or trusting a browser cache. Match action/skillcost.go:
a nonzero shared group exclusively owns reuse, otherwise the skill group.

===========================================================================
*/
package enterworld

import (
	"sort"

	"opensro.online/server/internal/domain"
)

/*
================
EntrySkillCooldown

Remaining time is relative to entry creation, independent of the browser's
wall clock. Duration owns the sweep; the remaining deadline owns admission.
================
*/
type EntrySkillCooldown struct {
	Skill       uint32 `json:"skill"`
	RemainingMs uint32 `json:"remainingMs"`
	DurationMs  uint32 `json:"durationMs"`
}

/*
================
entrySkillCooldowns

Read the detached character used for the rest of the entry projection.
No cooldown is cleared or extended by reconnecting. The browser receives
only current learned references, so an upgrade restores its family's timer.
lent names the worn Devil's Spirit's skills (port-only, SRO_NASRUN, #4384):
they are not learned, but their timer is the character's all the same.
================
*/
func entrySkillCooldowns(deps *Deps, character *Character, lent []uint32) []EntrySkillCooldown {
	return RemainingSkillCooldowns(deps.Skills, character, deps.clock().UnixMilli(), lent...)
}

/*
================
RemainingSkillCooldowns - shared entry and checkpoint reuse projection.

The running timers of the learned skills, of those worn socket stones lend,
and of lent, the skills a worn Spirit lends, which all keep theirs in the
same per-group maps.
================
*/
func RemainingSkillCooldowns(skills SkillDataSource, character *Character, now int64, lent ...uint32) []EntrySkillCooldown {
	rows := []EntrySkillCooldown{}
	if skills == nil {
		return rows
	}
	seen := map[uint32]bool{}
	ids := append(append([]uint32{}, domain.SkillsWithSockets(character)...), lent...)
	for _, id := range ids {
		skill, found := skills.SkillByID(id)
		if !found || !skillHasUI(skill) || skill.CoolTimeMs == 0 || seen[id] {
			continue
		}
		seen[id] = true
		until := character.ReuseDeadline(skill.Group, skill.CoolTimeGroup)
		if until <= now {
			continue
		}
		remaining := until - now
		if remaining > int64(^uint32(0)) {
			continue
		}
		rows = append(rows, EntrySkillCooldown{Skill: id, RemainingMs: uint32(remaining), DurationMs: skill.CoolTimeMs})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].Skill < rows[j].Skill })
	return rows
}

/*
================
EntryItemCooldown

An item cooldown group still running at entry (a scroll or a premium item
whose use started it). Remaining time is relative to entry creation; the browser
reads the sweep's length from the group's authored duration. Group 0 times one
item reference (#5326), which RefObjID names; a tab that predates it skips it.
================
*/
type EntryItemCooldown struct {
	Group       uint32 `json:"group"`
	RefObjID    uint32 `json:"refObjId,omitempty"`
	RemainingMs uint32 `json:"remainingMs"`
}

/*
================
entryItemCooldowns

The character's item cooldown groups that have not ended. A teleport or a
reconnect re-enters the world and must not forget them: the server keeps
refusing the item ("still have time to reuse"), so the icon must keep
showing it.
================
*/
func entryItemCooldowns(deps *Deps, character *Character) []EntryItemCooldown {
	now := deps.clock().UnixMilli()
	rows := []EntryItemCooldown{}
	for group, until := range character.ItemGroupCooldowns {
		if remaining, ok := entryRemainingMs(until, now); ok && entrySendsItemGroup(deps, group) {
			rows = append(rows, EntryItemCooldown{Group: group, RemainingMs: remaining})
		}
	}
	for ref, until := range character.ItemRefCooldowns {
		if remaining, ok := entryRemainingMs(until, now); ok {
			rows = append(rows, EntryItemCooldown{RefObjID: ref, RemainingMs: remaining})
		}
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Group != rows[j].Group {
			return rows[i].Group < rows[j].Group
		}
		return rows[i].RefObjID < rows[j].RefObjID
	})
	return rows
}

/*
================
entrySendsItemGroup

Whether an item group's clock goes to the client. Group 0 is timed per
reference (ItemRefCooldowns); a key 0 left from before that split no longer
holds any item. The pet death lock and the reverse return's map wait stay on
the server. The reverse return's own wait goes out only while the server
enforces it: switched off, a clock saved before must not darken the icon.
================
*/
func entrySendsItemGroup(deps *Deps, group uint32) bool {
	switch group {
	case 0, domain.CombatPetDeathCooldownGroup, domain.ReverseMapCooldownGroup:
		return false
	case domain.ReverseReturnCooldownGroup:
		return deps.ReverseReturnLimits
	}
	return true
}

/*
================
entryRemainingMs

The time left on a clock ending at untilMs, false when it has ended or is
too far out for the entry row's 32-bit field.
================
*/
func entryRemainingMs(untilMs, nowMs int64) (uint32, bool) {
	remaining := untilMs - nowMs
	if remaining <= 0 || remaining > int64(^uint32(0)) {
		return 0, false
	}
	return uint32(remaining), true
}
