/*
===========================================================================

scene_effects_test.go - a live scene re-publishes its caster's private effects

A re-entry (a browser reload that resumes the transport, or a re-open of the
same character) replaces the whole scene: reset-client empties every board
row, kind 3 included, exactly as the port's own render reset clears them
(combat.clear). The effect registry is server authority and survives, so the
private relation must be re-stated on the new scene or the caster keeps casting
at a victim whose outgoing row the client no longer holds.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/linkedpulse"
	"opensro.online/server/internal/transport"
)

/*
================
sceneSourceFrames

Every private source frame the new scene admitted, in order.
================
*/
func sceneSourceFrames(frames []transport.Frame) []wire.Frame {
	out := make([]wire.Frame, 0, len(frames))
	for _, frame := range frames {
		if frame.Opcode == wire.OpSourceEffect {
			out = append(out, wire.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
		}
	}
	return out
}

/*
================
sceneLiveEffect

Install one caster-owned relation into the real registry, as a release does.
================
*/
func sceneLiveEffect(t *testing.T, rt *Runtime, name string, target, skill, sourceToken, targetToken uint32, now int64) {
	t.Helper()
	code := rt.periodicEffects.Install(linkedpulse.Effect{
		Division: testDivision, SourceName: name, SourceGID: 100003,
		TargetGID: target, SkillID: skill, LinkGroup: 9, MaxPerTarget: 4,
		StartedMs: now, DurationMs: 12000, PeriodMs: 2000,
		SourceToken: sourceToken, TargetToken: targetToken,
	})
	if code != 0 {
		t.Fatalf("fixture could not install the relation: refusal %04x", code)
	}
}

/*
================
TestSceneReentryRepublishesPrivateEffects

The reloaded scene carries the caster's live outgoing relation again, with its
original source token and subject. A retired lifetime and another caster's
relation do not ride along.
================
*/
func TestSceneReentryRepublishesPrivateEffects(t *testing.T) {
	h := newPublicationHarness(t, false, 50)
	h.deps.Skills = staticSkillSource{9134: {ID: 9134, Group: 547, Codename: "SKILL_EU_WARLOCK_DOTA_BURN_B_01"}}
	h.deps.ReconcileSceneObjects = h.rt.ReconcileScene
	old, first := h.connect(t, nil)
	publicationBootstrapQuantity(t, h.enter(t, old))
	h.ready(t, old)
	sceneLiveEffect(t, h.rt, h.character.Name, 400001, 9134, 21, 22, h.clock.NowMs())
	sceneLiveEffect(t, h.rt, h.character.Name, 400002, 9105, 23, 24, h.clock.NowMs())
	sceneLiveEffect(t, h.rt, "somebody-else", 400003, 9152, 31, 32, h.clock.NowMs())
	if _, ok := h.rt.periodicEffects.Remove(testDivision, 23); !ok {
		t.Fatal("fixture could not retire the second relation")
	}
	current, resumed := h.connect(t, first.ResumeToken)
	if !resumed.Resumed || resumed.SessionID != first.SessionID {
		t.Fatal("did not resume the same session")
	}
	// The scene's own answer, then its game-ready, which is where the
	// reconciliation hook runs.
	sources := sceneSourceFrames(append(h.enter(t, current), h.ready(t, current)...))
	if len(sources) != 1 {
		t.Fatalf("re-entry published %d private effects, want 1: %+v", len(sources), sources)
	}
	payload := sources[0].Payload
	if len(payload) != 14 || binary.LittleEndian.Uint32(payload) != 9134 ||
		binary.LittleEndian.Uint32(payload[4:]) != 21 || binary.LittleEndian.Uint32(payload[8:]) != 400001 {
		t.Fatalf("re-entry published %x, want skill 9134 token 21 subject 400001", payload)
	}
}

/*
================
TestSceneEntryWithoutLiveEffectsPublishesNone

A caster with no live outgoing relation gets no private frame, so an ordinary
entry pays nothing for this reconciliation.
================
*/
func TestSceneEntryWithoutLiveEffectsPublishesNone(t *testing.T) {
	h := newPublicationHarness(t, false, 50)
	old, first := h.connect(t, nil)
	publicationBootstrapQuantity(t, h.enter(t, old))
	h.ready(t, old)
	current, resumed := h.connect(t, first.ResumeToken)
	if !resumed.Resumed {
		t.Fatal("did not resume the same session")
	}
	if sources := sceneSourceFrames(append(h.enter(t, current), h.ready(t, current)...)); len(sources) != 0 {
		t.Fatalf("entry without live effects published %+v", sources)
	}
}
