/*
===========================================================================

scene_effects.go - restate a caster's private effect half on a new scene

A re-entry replaces the whole client scene: reset-client empties every board
row, kind 3 included, exactly as the port's own render reset clears them
(combat.clear). The relation itself is server authority in the pulse registry
and survives the reload, but the caster's private B5ED half does not, and only
that half drives the opt-in outgoing row (buff-board.ts appendWarlockDotIcons).
Without this pass a reloaded tab keeps taking periodic pulses while showing no
outgoing effect until the pair is re-cast.

The recipients' public B419 half is not repeated: a scene rebuild also shows
the monster's own attached effects from its creation row, and an effect that
ended while the tab was gone must not be resurrected. Every token here is the
original one, so a teardown the client already applied still names it.

===========================================================================
*/

package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

/*
================
republishSceneEffectSources

One private source frame per live relation of this caster, in install order.
Only this character's own session receives them: the caller is the game-ready
hook, so the session is the one that just took the scene.
================
*/
func (rt *Runtime) republishSceneEffectSources(s *transport.Session, divisionID string, c *enterworld.Character) {
	if rt == nil || s == nil || c == nil {
		return
	}
	source := rt.deps.SkillData()
	if source == nil {
		return
	}
	for _, effect := range rt.periodicEffects.SourceEffects(divisionID, c.Name) {
		skill, ok := source.SkillByID(effect.SkillID)
		if !ok {
			continue
		}
		payload, err := (wire.SourceEffect{SkillID: effect.SkillID, InstanceToken: effect.SourceToken,
			SubjectGID: effect.TargetGID}).Encode(skill.StealthDuration)
		if err != nil {
			log.Debugf("action: scene source effect %d for %s not restated: %v", effect.SourceToken, c.Name, err)
			continue
		}
		if err := s.Send(wire.OpSourceEffect, payload); err != nil {
			log.Debugf("action: scene source effect for session %d failed: %v", s.ID, err)
			return
		}
	}
}
