/*
===========================================================================

flagwar_frames.go - the Capture the Flag frame fan-out

Pushes to one participant, one team or the whole match, in the match's
entry order. Split from flagwar_match.go unchanged.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
flagWarPush

Push frames to one named character on the runtime's push lane (the
same lane the operator grant receipts ride). Nil-safe: unwired
runtimes (tests) simply do not push.
================
*/
func (rt *Runtime) flagWarPush(division, name string, frames ...simulation.Frame) {
	if rt.PushCharacterFrames == nil || len(frames) == 0 {
		return
	}
	wireFrames := make([]wire.Frame, len(frames))
	for i, frame := range frames {
		wireFrames[i] = wire.Frame{Opcode: frame.Opcode, Payload: frame.Payload}
	}
	rt.PushCharacterFrames(division, name, wireFrames)
}

/*
================
flagWarParticipantFrames

One event frame to one participant.
================
*/
func flagWarParticipantFrames(p *flagWarParticipant, opcode uint16, payload []byte) simulation.DivisionFrames {
	return simulation.DivisionFrames{
		DivisionID:      p.registrant.Division,
		OnlyCharacterID: p.registrant.CharacterID,
		Frames:          []simulation.Frame{{Opcode: opcode, Payload: payload}},
	}
}

/*
================
flagWarAllFrames

One event frame to every entered participant, in entry order.
================
*/
func (m *flagWarMatch) allFrames(opcode uint16, payload []byte) []simulation.DivisionFrames {
	out := make([]simulation.DivisionFrames, 0, len(m.order))
	for _, id := range m.order {
		p := m.participants[id]
		if p == nil || p.bot != nil || !p.entered {
			continue
		}
		out = append(out, flagWarParticipantFrames(p, opcode, payload))
	}
	return out
}

/*
================
flagWarTeamFrames

One event frame to every entered participant of one side.
================
*/
func (m *flagWarMatch) teamFrames(team int, opcode uint16, payload []byte) []simulation.DivisionFrames {
	out := make([]simulation.DivisionFrames, 0, len(m.order))
	for _, id := range m.order {
		p := m.participants[id]
		if p == nil || p.bot != nil || !p.entered || p.team != team {
			continue
		}
		out = append(out, flagWarParticipantFrames(p, opcode, payload))
	}
	return out
}

/*
================
flagWarPushBatches

A death runs outside the match tick and must deliver its frames now.
================
*/
func (rt *Runtime) flagWarPushBatches(match *flagWarMatch, batches []simulation.DivisionFrames) {
	for _, batch := range batches {
		if p := match.participants[batch.OnlyCharacterID]; p != nil {
			rt.flagWarPush(match.division, p.registrant.Name, batch.Frames...)
		}
	}
}
