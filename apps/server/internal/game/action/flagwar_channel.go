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

Channel completion and movement cancellation. A channeler who moved
past the leeway, died, or left (reconciliation already cleared them)
loses the channel silently, the way walking breaks a native channel.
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
		if channeler == nil || !channeler.entered {
			match.channels[pole] = nil
			continue
		}
		if nowMs < ch.deadlineMs {
			if channeler.hasPose {
				dx := channeler.lastSpawn.X - ch.startX
				dz := channeler.lastSpawn.Z - ch.startZ
				if dx*dx+dz*dz > flagWarChannelMoveLeeway*flagWarChannelMoveLeeway {
					match.channels[pole] = nil
				}
			}
			continue
		}
		match.channels[pole] = nil
		out = append(out, rt.flagWarCompleteChannel(match, pole, ch, channeler, nowMs)...)
	}
	return out
}

/*
================
flagWarCompleteChannel

Steal: the pole comes down, the channeler carries, the taker's side
cheers and the victims hear the other notice. Score: the pole flies,
the mission result names the scorer, the carry ends.
================
*/
func (rt *Runtime) flagWarCompleteChannel(match *flagWarMatch, pole int, ch *flagWarChannel, channeler *flagWarParticipant, nowMs int64) []simulation.DivisionFrames {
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
	if rt.GachaEarnSources {
		match.pendingCards = append(match.pendingCards, ch.name)
	}
	out = append(out, match.allFrames(wire.OpFlagWarEvent,
		wire.EncodeFlagWarMissionResult(uint8(ch.team), ch.name))...)
	return out
}
