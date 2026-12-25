/*
===========================================================================

flagwar_channel.go - the Capture the Flag pole channels

A five-second pole channel steals a flying pole or scores a carried
flag home; this file completes or cancels them on the match tick.
Split from flagwar_match.go unchanged.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
flagWarTickChannels

Check movement on the completion tick too. If a slow tick crosses two
deadlines, only a channel due before both expirations can score.
================
*/
func (rt *Runtime) flagWarTickChannels(match *flagWarMatch, nowMs int64) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	for pole := 0; pole < 3; pole++ {
		ch := match.channels[pole]
		if ch == nil {
			continue
		}
		channeler := match.participants[ch.characterID]
		expired := ch.deadlineMs > match.endsMs ||
			(ch.mode == 0 && ch.deadlineMs >= match.carrierSinceMs+flagWarCarrierDropMs)
		if channeler == nil || !channeler.entered || ch.moved(channeler) || (expired && nowMs >= ch.deadlineMs) {
			out = append(out, match.interruptChannel(ch.characterID)...)
			continue
		}
		if nowMs < ch.deadlineMs {
			continue
		}
		match.channels[pole] = nil
		out = append(out, rt.flagWarCompleteChannel(match, pole, ch, nowMs)...)
	}
	return out
}

/*
================
moved
================
*/
func (ch *flagWarChannel) moved(p *flagWarParticipant) bool {
	if !p.hasPose {
		return false
	}
	dx, dz := p.lastSpawn.X-ch.startX, p.lastSpawn.Z-ch.startZ
	return dx*dx+dz*dz > flagWarChannelMoveLeeway*flagWarChannelMoveLeeway
}

/*
================
interruptChannel

A steal marks the channeler before ownership changes. Clear only that
provisional mark. Breaking a score leaves the real carrier marked.
================
*/
func (m *flagWarMatch) interruptChannel(id int64) []simulation.DivisionFrames {
	clearMark := false
	for i, ch := range m.channels {
		if ch != nil && ch.characterID == id {
			m.channels[i] = nil
			clearMark = clearMark || ch.mode == 1
		}
	}
	if clearMark && m.carrierID == 0 {
		return m.allFrames(wire.OpFlagWarEvent, wire.EncodeFlagWarCarrier(0))
	}
	return nil
}

/*
================
flagWarCompleteChannel

Steal: the pole comes down, the channeler carries, the taker's side
cheers and the victims hear the other notice. Score: the pole flies,
the mission result names the scorer, the carry ends.
================
*/
func (rt *Runtime) flagWarCompleteChannel(match *flagWarMatch, pole int, ch *flagWarChannel, nowMs int64) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	if ch.mode == 1 {
		match.poles[pole] = false
		out = append(out, rt.flagWarSwapPole(match, pole)...)
		// Single-flag rule: while a carrier carries or the dropped
		// flag stands, a completing steal only grounds the pole -
		// nobody becomes a second carrier (the client tracks one
		// carrier gid; two carriers desync it).
		if match.carrierID != 0 || match.flagLive {
			return out
		}
		match.carrierID = ch.characterID
		match.carrierSinceMs = nowMs
		out = append(out, match.allFrames(wire.OpFlagWarEvent,
			wire.EncodeFlagWarCarrier(ch.gid))...)
		out = append(out, match.teamFrames(ch.team, wire.OpFlagWarEvent,
			wire.EncodeFlagWarNamed(wire.FlagWarPickupOurs, ch.name))...)
		// The enemy notice carries no name natively (FlagWarClient.md).
		out = append(out, match.teamFrames(1-ch.team, wire.OpFlagWarEvent,
			wire.EncodeFlagWarEventSubtype(wire.FlagWarPickupTheirs))...)
		return out
	}
	// Score: the channeler must still be the carrier. A fall during
	// the channel resets the channel set, so this is the second lock
	// on the same door - never score a flag nobody carries home.
	if match.carrierID != ch.characterID {
		return out
	}
	match.poles[pole] = true
	out = append(out, rt.flagWarSwapPole(match, pole)...)
	match.carrierID = 0
	match.honor.creditLocked(ch.characterID)
	if rt.GachaEarnSources && !rt.FlagWar.ResultCards && !match.practice && match.participants[ch.characterID].bot == nil {
		match.pendingCards = append(match.pendingCards, flagWarCardAward{name: ch.name, count: 1})
	}
	out = append(out, match.allFrames(wire.OpFlagWarEvent,
		wire.EncodeFlagWarMissionResult(uint8(ch.team), ch.name))...)
	return out
}
