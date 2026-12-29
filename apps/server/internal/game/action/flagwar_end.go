/*
===========================================================================

flagwar_end.go - the Capture the Flag clock's end

The verdict on the poles, the win notice and the match rewards.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
flagWarEndMatch

The clock ends. The side whose team pole flies wins (both or neither
flying is a draw - PORT CHOICE where the native is silent, and so is a
match every player left, flagwar_deserted.go): winners
take the win notice and one trophy each (contributors only when the
exchange is enabled), everyone's timer stops, and
the world closes a minute later onto the return anchors.
================
*/
func (rt *Runtime) flagWarEndMatch(match *flagWarMatch, nowMs int64) []simulation.DivisionFrames {
	match.closeMs = nowMs + flagWarCloseAfterEndMs
	side0, side1 := match.poles[1], match.poles[2]
	match.winner = -1
	if side0 != side1 && !match.deserted {
		if side0 {
			match.winner = 0
		} else {
			match.winner = 1
		}
	}
	match.pendingHonor = match.flagWarHonorDuesLocked()
	rt.recordEventRun(EventRun{Event: EventRunCaptureTheFlag, Phase: EventRunEnd, Division: match.division,
		Ref: eventRunRef(match.lease), Players: match.enteredCount(), Result: sideRunResult(match.winner)})
	out := match.allFrames(wire.OpFlagWarEvent, wire.EncodeFlagWarEventType(wire.FlagWarTimerStop))
	if match.winner >= 0 {
		out = append(out, match.teamFrames(match.winner, wire.OpFlagWarEvent,
			wire.EncodeFlagWarEventSubtype(wire.FlagWarGameWin))...)
	}
	if match.practice {
		return out
	}
	for _, id := range match.order {
		p := match.participants[id]
		if p == nil || !p.entered || p.bot != nil || (rt.FlagWar.TrophyExchange && !match.honor.contributed[id]) {
			continue
		}
		count := 1
		if p.team == match.winner {
			match.pendingMints = append(match.pendingMints, p.registrant.Name)
			count = 3
		}
		if rt.GachaEarnSources && rt.FlagWar.ResultCards && match.honor.contributed[id] {
			match.pendingCards = append(match.pendingCards, flagWarCardAward{name: p.registrant.Name, count: count})
		}
	}
	return out
}

/*
================
flagWarGrantTrophy

One trophy, through the operator grant lane (the quest-shaped mint). A
full bag, a stall or a trade keeps it until it fits (heldreward.go, owner
2026-12-25). Called only from the match tick's drain, with no lane held:
the grant lane takes the division lock itself, which is exactly why the
death hook queues its mint instead of granting inline.
================
*/
func (rt *Runtime) flagWarGrantTrophy(division, name string, limit earnLimit) {
	trophy := []inventory.ItemAmount{{Codename: flagWarTrophyCodename, Count: 1}}
	rt.grantOrHoldReward(division, name, matchReward{limit: limit, grants: trophy, source: "flagwar", label: "Capture the Flag trophy"})
}
