/*
===========================================================================

offensiveintent.go - admitting and resolving an offensive skill command

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
resolveOffensiveSkill

Both immediate sequences and persistent attacks use the same learned-skill,
weapon and approach admission. Their release producers remain separate.
================
*/
func (rt *Runtime) resolveOffensiveSkill(c *enterworld.Character, id uint32) (enterworld.SkillRow, combat.Loadout, string) {
	return rt.resolveItemOffensiveSkill(c, id, false)
}

/*
================
resolveItemOffensiveSkill

resolveOffensiveSkill for a cast an item started (itemSkill): the
reference server's item use begins the item's own skill, which the
user never learned (the fortress shock bomb, shock_bomb.go), so only
the learned test is waived; weapon and shape admission still hold.
================
*/
func (rt *Runtime) resolveItemOffensiveSkill(c *enterworld.Character, id uint32, itemSkill bool) (enterworld.SkillRow, combat.Loadout, string) {
	if c == nil || aboardShip(c) || !enterworld.CharacterAlive(c) || rt.deps.SkillData() == nil {
		return enterworld.SkillRow{}, combat.Loadout{}, "offensive-skill-unavailable"
	}
	skill, known := rt.deps.SkillData().SkillByID(id)
	if !itemSkill && !enterworld.SkillLearned(c, id) && (!known || !enterworld.SkillUsable(c, skill)) {
		return enterworld.SkillRow{}, combat.Loadout{}, "offensive-skill-unavailable"
	}
	first, immediate := enterworld.OffensiveRoot(rt.deps.SkillData(), id)
	if known && !offensiveShapeAdmitted(skill, immediate) && !skill.QueuedActivity() {
		// A passive (activity 0) or other non-queued row with no owner of
		// its own: the reference server consumes the command with no frame.
		// Only a bot presses one (#4152); it must not read "not implemented".
		return enterworld.SkillRow{}, combat.Loadout{}, "offensive-not-queued"
	}
	if !known || !offensiveShapeAdmitted(skill, immediate) {
		return enterworld.SkillRow{}, combat.Loadout{}, "offensive-shape-unsupported"
	}
	if immediate {
		skill = first
	}
	_, loadout, err := combat.PlayerStats(c, rt.statCatalogs())
	if err != nil || !skillWeaponAdmitted(loadout, skill) {
		return skill, loadout, "offensive-weapon-incompatible"
	}
	return skill, loadout, ""
}

/*
================
resolveOffensiveStage

Only a server-owned continuation carries rootID. Network sub-row requests
still take resolveOffensiveSkill and fail the learned-root gate.
================
*/
func (rt *Runtime) resolveOffensiveStage(c *enterworld.Character, rootID, stageID uint32) (enterworld.SkillRow, combat.Loadout, string) {
	root, loadout, refusal := rt.resolveOffensiveSkill(c, rootID)
	if refusal != "" {
		return root, loadout, refusal
	}
	sequence, ok := enterworld.OffensiveSequence(rt.deps.SkillData(), rootID)
	if ok {
		for index, stage := range sequence {
			if index > 0 && stage.ID == stageID && skillWeaponAdmitted(loadout, stage) {
				return stage, loadout, ""
			}
		}
	}
	return enterworld.SkillRow{}, loadout, "offensive-continuation-invalid"
}

/*
================
beginOffensiveSkill

Retain the target through approach; release revalidates authority and costs.
================
*/
func (rt *Runtime) beginOffensiveSkill(division string, c, snapshot *enterworld.Character, cast wire.SkillAction, now int64, doors characterDoors, networkPress bool) OpResult {
	return rt.beginOffensiveIntent(division, c, snapshot, cast, now, doors, false, networkPress)
}

/*
================
beginOffensiveIntent

beginOffensiveSkill's body. itemSkill marks the intent as an item's
cast (resolveItemOffensiveSkill): only that intent, while it stays the
character's current one, may release the unlearned skill. networkPress
marks a press the client just sent, the only kind judged against its
named target here (#5687).
================
*/
func (rt *Runtime) beginOffensiveIntent(division string, c, snapshot *enterworld.Character, cast wire.SkillAction, now int64, doors characterDoors, itemSkill bool, networkPress bool) OpResult {
	if c == nil {
		return OpResult{}
	}
	skill, loadout, refusal := rt.resolveItemOffensiveSkill(snapshot, cast.ActionId, itemSkill)
	if refusal != "" {
		return rt.offensiveAdmissionRefusal(refusal)
	}
	if rt.Monsters == nil {
		return rt.offensiveAdmissionRefusal("offensive-shape-unsupported")
	}
	if !cast.HasTarget || cast.HasGroundTarget || cast.TargetGid == 0 {
		return offensiveRefusal(0x3011)
	}
	// A press the client just sent is judged against its named target now:
	// the reference server's target validation refuses a target it cannot
	// find or that is already dead with 0x3006, answered on the skill
	// error reply. The same failure met later - the target dying during
	// the approach, or a queued press reaching the front - stays silent:
	// the intent advance ends it without an answer (#5679), so neither
	// the queue's replay nor an item-started cast (networkPress false)
	// is judged here.
	if networkPress {
		if _, ok := rt.resolveCombatTarget(division, snapshot, cast.TargetGid, now); !ok {
			return offensiveRefusal(0x3006)
		}
	}
	if target, ok := rt.characterMonster(division, snapshot, cast.TargetGid); ok {
		// Refused at the press, before the approach walks or the cost.
		if code := temptationTargetRefusal(skill, target); code != 0 {
			return offensiveRefusal(code)
		}
	}
	if _, code := rt.offensiveCost(division, snapshot, skill, now); code != 0 {
		return offensiveRefusal(code)
	}
	// Command acceptance runs phase 0x37, which carries the ammo
	// bit 0x20 (the reference server's cost check): an empty bow is refused at the press, before the
	// approach walks the archer into range.
	if skill.Ammunition.Count != 0 {
		if _, valid := rt.planEquippedAmmunition(snapshot, loadout.WeaponKind, ammunitionSpent(skill, true)); !valid {
			return offensiveRefusal(0x300e)
		}
	}
	reach := rt.playerActionReach(division, snapshot, skill, loadout)
	intent := basicAttackIntent{DivisionID: division, CharacterName: c.Name, TargetGid: cast.TargetGid, SkillID: skill.ID, ActionReach: reach, SingleCast: true, ItemSkill: itemSkill}
	rt.setCombatIntent(intent)
	return rt.advanceBasicAttackIntent(c, intent, now, doors)
}

/*
================
offensiveAdmissionRefusal

Keep unsupported-program diagnostics distinct from native gameplay refusals.
A non-queued row (a passive) is the native silent consume, not a gap.
================
*/
func (rt *Runtime) offensiveAdmissionRefusal(reason string) OpResult {
	var result OpResult
	switch reason {
	case "offensive-not-queued":
		// Consumed with no frame, as the original does.
	case "offensive-shape-unsupported":
		notice := wire.NotificationFrame("This skill is not implemented yet.")
		result.Frames, result.ActorPrivate = []wire.Frame{notice}, []wire.Frame{notice}
	case "offensive-weapon-incompatible":
		result = offensiveRefusal(0x300d)
	case "offensive-skill-unavailable":
		result = offensiveRefusal(0x3003)
	}
	result.DiagnosticRefusal = reason
	return result
}

/*
================
itemSkillCast

Whether the character's current combat intent is an item's single cast
of skillID (beginOffensiveIntent): the release admits that unlearned
skill for it alone. Any new command replaces the intent and ends this.
================
*/
func (rt *Runtime) itemSkillCast(division, name string, skillID uint32) bool {
	intent, ok := rt.combatIntentFor(division, name)
	return ok && intent.ItemSkill && intent.SingleCast && intent.ComboRootID == 0 && intent.SkillID == skillID
}
