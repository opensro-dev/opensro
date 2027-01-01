/*
===========================================================================

pvpduel_ready.go - a duel's warmup cut short when everyone is ready

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). Every warmup lasts 30 s,
which some builds need for their buffs and others spend waiting. Each
fighter may say they are ready, once a warmup; when all of them have, the
round begins a few seconds later. Nobody can be rushed: one fighter who
says nothing keeps the whole warmup, and in 2v2 all four must agree. The
first warmup counts only once every fighter has arrived.

The count goes to the fighters whose client asked for it with the status
ask's ready flag (wire.PvpDuelStatusReady): an older client refuses an
event kind it does not know, which ends its session.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// pvpDuelReadyLeadMs is how long the warmup still runs once everyone is
// ready, so nobody is struck the moment they press.
const pvpDuelReadyLeadMs = 5_000

/*
================
pvpDuelEvent::noteReadyAware

Remembers whether a character's client knows the ready count, as its
last status ask says. The caller holds mu.
================
*/
func (event *pvpDuelEvent) noteReadyAware(characterID int64, flags uint8) {
	if flags&wire.PvpDuelStatusReady == 0 {
		delete(event.readyAware, characterID)
		return
	}
	event.readyAware[characterID] = true
}

/*
================
pvpDuelMatch::readyCount

The fighters still here, and how many of them are ready for this round.
================
*/
func (match *pvpDuelMatch) readyCount() (ready, here int) {
	for _, f := range match.fighters {
		if f.gone {
			continue
		}
		here++
		if f.readyRound == match.round {
			ready++
		}
	}
	return ready, here
}

/*
================
pvpDuelPressReady

The ready request. Refused outside a running warmup and a second time in
one. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelPressReady(c *enterworld.Character) OpResult {
	event := rt.pvpDuel
	nowMs := rt.Now().UnixMilli()
	event.mu.Lock()
	match, f := event.matchOf(c)
	if f == nil || match.phase != wire.PvpDuelPhaseCountdown || nowMs >= match.phaseEndMs || f.readyRound == match.round {
		event.mu.Unlock()
		return OpResult{DiagnosticRefusal: "pvp-duel-ready"}
	}
	f.readyRound = match.round
	ready, here := match.readyCount()
	shortened := ready == here && match.phaseEndMs > nowMs+pvpDuelReadyLeadMs
	if shortened {
		match.phaseEndMs = nowMs + pvpDuelReadyLeadMs
	}
	event.mu.Unlock()
	rt.pvpDuelSayReady(match, ready, here)
	if shortened {
		rt.pvpDuelAnnounce(match, nowMs)
	}
	return OpResult{}
}

/*
================
pvpDuelSayReady

Tells each fighter whose client knows the event how many are ready.
================
*/
func (rt *Runtime) pvpDuelSayReady(match *pvpDuelMatch, ready, here int) {
	var told []*pvpDuelFighter
	rt.pvpDuel.mu.Lock()
	for _, f := range match.fighters {
		if !f.gone && rt.pvpDuel.readyAware[f.id] {
			told = append(told, f)
		}
	}
	rt.pvpDuel.mu.Unlock()
	for _, f := range told {
		mine := f.readyRound == match.round
		rt.pvpDuelPush(match.division, f.name, pvpDuelFrame(wire.EncodePvpDuelReady(mine, uint8(ready), uint8(here))))
	}
}
