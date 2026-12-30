/*
===========================================================================

skillitemuse.go - item-owned skills use the common effect lifecycle

Only complete descriptors enter this path. The inventory debit follows a
successful installation; parameter refresh is private while the attached
effect is public. Persistence, replacement and expiry remain registry-owned.

===========================================================================
*/
package action

import (
	"sync/atomic"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
skillItemUse
================
*/
type skillItemUse struct {
	division string
	ref      *enterworld.ItemRef
	row      int
	request  wire.ItemUseRequest
	nowMs    int64
	// fortressRole is read before the item-use door opens
	// (admitContext.FortressRole).
	fortressRole uint8
}

/*
================
refusedItemSkill

The skill's own refusal, then the item-use failure that frees the
client's wait.
================
*/
func refusedItemSkill(code uint16) OpResult {
	return OpResult{Frames: append(offensiveRefusal(code).Frames, itemUseFailure(itemUseSkillRefused).Frames...)}
}

/*
================
useSkillItem

The native special consumable cases 1..3 resolve the associated skill and start it as an indirect skill. cbuf+dura
uses the owner timed-job path, not a combat cast or a name-specific effect.
================
*/
func (rt *Runtime) useSkillItem(character *enterworld.Character, use skillItemUse, result *OpResult) bool {
	if use.ref.AssociatedSkillCodename == "" {
		result.DiagnosticRefusal = "item-use: missing skill reference prerequisite " + use.ref.Codename
		return false
	}
	if itemReuseDelayed(character, use.ref, use.nowMs) {
		*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
		return false
	}
	skill, found := rt.skillByCodename(use.ref.AssociatedSkillCodename)
	if found && skill.CastGate.QuestTrap.Present {
		return rt.useQuestTrap(character, use, skill, result)
	}
	speed := skill.MovementModifier.Present && skill.MovementModifier.Supported
	sight := skill.Concealment.Pinned && skill.Concealment.Sight.Present
	stats := skill.TimedEffect.Pinned && skill.TimedEffect.ItemProgram
	if !found || !speed && !sight && !stats || skill.EffectDurationMs == 0 {
		result.DiagnosticRefusal = "item-use: unsupported skill effect prerequisite " + use.ref.AssociatedSkillCodename
		return false
	}
	if stats {
		if _, err := rt.PlayerBaseStats(use.division, character); err != nil {
			result.DiagnosticRefusal = "item-use: character stats unavailable"
			return false
		}
	}
	// Natively this start is indirect: a frozen, sleeping or stunned user still
	// uses the scroll. The shock bomb and the repair kit start as ordinary
	// targeted skills instead, so the caster gates hold for those two.
	if code := rt.contextSkillAdmission(use.division, character, skill, use.nowMs, nil, nil, admitExecution, admitContext{
		Indirect: true, FortressRole: use.fortressRole, RoleRead: true,
	}); code != 0 {
		*result = refusedItemSkill(code)
		return false
	}
	// The indirect skill start runs the native admission with mask 0xFFFF, so its buff replacement
	// check holds for an item's skill as for a cast one: a damage
	// scroll is refused 0x300C while an attack-up buff holds one of its
	// states, exactly as that buff is refused while the scroll holds it. A
	// row without a parsed replacement descriptor keeps the earlier path.
	if skill.ReplacementPinned && !rt.requestSelfEffectReplacement(use.division, character, skill) {
		*result = refusedItemSkill(0x300c)
		return false
	}
	token := atomic.AddUint32(&rt.castTokenCounter, 1)
	if token == 0 {
		token = atomic.AddUint32(&rt.castTokenCounter, 1)
	}
	frames, applied := rt.commitCharacterEffect(use.division, character, skill, token,
		statuseffect.StateActive, false, EffectPresentation{Phase: 2}, use.nowMs)
	if !applied {
		return false
	}
	remaining := rt.consumeItemUseRow(character, use.row)
	startItemReuse(character, use.ref, use.nowMs)
	*result = OpResult{
		Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse,
			Payload: wire.EncodeItemUseSuccess(use.request.Slot, remaining, use.request.TypeWord)}},
		Broadcast: frames,
	}
	result.Frames = append(result.Frames, frames...)
	if stats {
		// Attached-effect announcements do not contain the new derived stats.
		// Keep their projection private and publish current vitals alongside it.
		result.Frames = append(result.Frames, rt.gaugeDropFrames(use.division, character, true, true, true)...)
	}
	result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
	return true
}
