/*
===========================================================================

battlearena_flagbuff.go - the Battle Arena flag carrier's buff

The reference server's Flag rule engages one buff skill on every take:
SKILL_BATTLE_ARENA_FLAG_GET_01, resolved by codename from the skill
table when the arena is set up (a missing row leaves the rule without
one, and every take then runs without a buff). The row is the later
client's (skill 31201, group 921): a buff of the handler-3 family whose
only blocks are bbuf and dura 60000, so it changes no stat, speed or
attack; it is the carrier's mark, shown on the buff bar with the
flagwar_buff icon and SN_SKILL_EVENT_FLAG_BUFF's name, and its effect
key (SKILL_BATTLE_ARENA_FLAG_GET) hangs the flag on the carrier's back.
Its sixty seconds match the carry limit (battlearena.FlagCarryMs).

  - A take engages it as an item's skill is engaged (the indirect
    start): the whole skill admission with every check on but the
    frozen, asleep and stunned gate, then the replacement test, then
    the shared effect owner's install, the attached effect to the
    carrier and their viewers. A refusal is sent to the taker as any
    skill refusal is. When the engage fails the take does not
    happen: a dropped flag stays on the ground, and a pole's take
    makes no carrier (the pole has changed shape already, as the
    reference server changes it whatever the take found).
  - A take also reveals its taker: a taker in body mode 4 (the GM's
    invisibility), 6 (stealth) or 7 (invisibility) is set back to body
    mode 0, whether or not a buff row exists.
  - A placement cancels it by its skill id. Nothing else does: a drop
    for a death, a leave, a carry's timeout or the verdict leaves it to
    its own sixty seconds (a death retires it with every other buff
    that is not death-protected).

===========================================================================
*/

package action

import (
	"sync/atomic"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
)

// battleArenaFlagBuffCodename is the carrier buff the Flag rule
// resolves at its set-up and engages on every take.
const battleArenaFlagBuffCodename = "SKILL_BATTLE_ARENA_FLAG_GET_01"

// battleArenaFlagReplacementRefusal is the replacement test's refusal,
// the admission's own code for it.
const battleArenaFlagReplacementRefusal uint16 = 0x300c

// The body modes a take resets to 0: the GM's invisibility, stealth and
// invisibility.
const (
	battleArenaFlagRevealGMInvisible uint8 = 4
	battleArenaFlagRevealStealth     uint8 = 6
	battleArenaFlagRevealInvisible   uint8 = 7
)

/*
================
battleArenaFlagEngageBuff

A take's buff and reveal on its taker: the carrier buff engaged (when
the skill table holds its row) and a hidden taker's body mode reset to
0, published to the taker and their viewers. False when the engage
failed, for the caller to undo the take; nothing then changes on the
taker but the refusal they hear. The caller holds the division door,
not the match lock.

The reference server starts the buff as an indirect skill (context
type 0x20, mask 0xFFFF): the full admission runs and only the frozen,
asleep and stunned gate is skipped, so a stunned taker still takes.
================
*/
func (rt *Runtime) battleArenaFlagEngageBuff(division string, c *enterworld.Character, nowMs int64) bool {
	skill, found := rt.skillByCodename(battleArenaFlagBuffCodename)
	// Read outside the character door (admitContext.FortressRole).
	role := rt.guildFortressRole(division, c)
	var public []wire.Frame
	var refusal uint16
	if !rt.deps.Update(c, "battle-arena-flag-buff", func() bool {
		if c.DeletePending {
			return false
		}
		if found {
			if rt.effects == nil {
				return false
			}
			context := admitContext{Indirect: true, FortressRole: role, RoleRead: true}
			if code := rt.contextSkillAdmission(division, c, skill, nowMs, nil, nil, admitExecution, context); code != 0 {
				refusal = code
				return false
			}
			if !rt.requestSelfEffectReplacement(division, c, skill) {
				refusal = battleArenaFlagReplacementRefusal
				return false
			}
			token := atomic.AddUint32(&rt.castTokenCounter, 1)
			if token == 0 {
				token = atomic.AddUint32(&rt.castTokenCounter, 1)
			}
			frames, ok := rt.commitCharacterEffect(division, c, skill, token,
				statuseffect.StateActive, false, EffectPresentation{Phase: 2}, nowMs)
			if !ok {
				return false
			}
			public = append(public, frames...)
		}
		switch c.NativeBodyStatus {
		case battleArenaFlagRevealGMInvisible, battleArenaFlagRevealStealth, battleArenaFlagRevealInvisible:
			if c.TransitionBodyStatus(domain.BodyStatusTransition{}) {
				public = append(public, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), 0))
				public = append(public, rt.refreshMovementEffects(division, c, nowMs)...)
			}
		}
		return true
	}) {
		if refusal != 0 && rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(division, c.Name, offensiveRefusal(refusal).ActorPrivate)
		}
		return false
	}
	rt.publishBodyStatus(division, c.Name, public)
	return true
}

/*
================
battleArenaFlagCancelBuff

A placement's cancel of its placer's carrier buff, by the row's skill
id; nothing without the row or a living instance. The caller holds
the division door, not the match lock.
================
*/
func (rt *Runtime) battleArenaFlagCancelBuff(division string, c *enterworld.Character, nowMs int64) {
	skill, found := rt.skillByCodename(battleArenaFlagBuffCodename)
	if !found || rt.effects == nil {
		return
	}
	var public, actor []wire.Frame
	rt.deps.Update(c, "battle-arena-flag-buff-cancel", func() bool {
		var tokens []uint32
		for _, effect := range rt.effects.Snapshot(division, c.Name) {
			if effect.SkillID == skill.ID {
				tokens = append(tokens, effect.InstanceToken)
			}
		}
		if len(tokens) == 0 {
			return false
		}
		public, actor = rt.finishEndedEffects(division, c,
			rt.effects.RetireInstances(division, c.Name, tokens), nowMs)
		return len(public) > 0 || len(actor) > 0
	})
	rt.publishBodyStatus(division, c.Name, public)
	if len(actor) > 0 && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, actor)
	}
}
