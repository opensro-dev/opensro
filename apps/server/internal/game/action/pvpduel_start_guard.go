/*
===========================================================================

pvpduel_start_guard.go - protected arena arrivals and rated early exits

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

/*
================
pvpDuelProtectedBoundary

Forget a fight warning at the round break. Return a runner once per
warmup. Repeated movement cannot restart the timer or cause a teleport
every tick. Still outside at the bell means the round cannot open.
================
*/
func (rt *Runtime) pvpDuelProtectedBoundary(match *pvpDuelMatch, f *pvpDuelFighter, c *enterworld.Character, nowMs int64) bool {
	if f.outsideMs != 0 {
		f.outsideMs = 0
		rt.pvpDuelPush(match.division, f.name, pvpDuelFrame(wire.EncodePvpDuelLeash(false, 0)))
	}
	if match.phase != wire.PvpDuelPhaseCountdown || !rt.pvpDuelOutside(match, f, c) {
		return false
	}
	if f.correctedRound == match.round {
		if nowMs < match.phaseEndMs {
			return false
		}
		rt.pvpDuelStopEarly(match, 1-f.side, "repeat_boundary", nowMs)
		return true
	}
	f.correctedRound = match.round
	if !rt.pvpDuelReturnToMark(match, f, c) {
		rt.pvpDuelStopEarly(match, pvpDuelVoid, "return_failed", nowMs)
		return true
	}
	log.WithFields(log.Fields{"match": match.id, "round": match.round, "side": f.side}).Info("pvp: warmup boundary return")
	rt.pvpDuelPush(match.division, f.name, duelNotice("PvP warmup: back at your mark. Stay within 50 m of the center. Check auto-move."))
	return false
}

/*
================
duelNotice

Leave an explanation in the chat log even after the result HUD closes.
================
*/
func duelNotice(text string) wire.Frame {
	return wire.Frame{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(text)}
}

/*
================
pvpDuelStopEarly

Before the first fight there is no contest to rate. Later rounds keep
the normal disconnect and forfeit rules, including the pause between
rounds. Infrastructure failures carry the explicit void verdict.
================
*/
func (rt *Runtime) pvpDuelStopEarly(match *pvpDuelMatch, winner int, reason string, nowMs int64) {
	if match.phase == wire.PvpDuelPhaseOver {
		return
	}
	if match.beforeFirstFight() {
		winner = pvpDuelVoid
	}
	log.WithFields(log.Fields{"match": match.id, "mode": match.mode, "phase": match.phase, "round": match.round, "reason": reason, "winner": winner}).Info("pvp: match stopped early")
	text := "PvP ended by forfeit. A fighter disconnected."
	switch {
	case reason == "repeat_boundary" && winner == pvpDuelVoid:
		text = "PvP cancelled. A fighter left the arena again during warmup. Ratings unchanged."
	case reason == "return_failed":
		text = "PvP cancelled. The server could not return a fighter to the arena. Ratings unchanged."
	case reason == "arrival_timeout" && winner == pvpDuelVoid:
		text = "PvP cancelled. The arena did not load for all fighters within 60 seconds. Ratings unchanged."
	case reason == "arrival_timeout":
		text = "PvP ended by forfeit. A fighter did not finish loading the arena."
	case winner == pvpDuelVoid:
		text = "PvP cancelled. A fighter could not stay connected and ready. Ratings unchanged."
	case reason == pvpDuelSurrendered:
		text = "PvP ended. A fighter surrendered."
	case reason == "boundary" || reason == "repeat_boundary":
		text = "PvP ended by forfeit. A fighter stayed outside the 50 m arena."
	}
	for _, f := range match.fighters {
		if !f.gone {
			rt.pvpDuelPush(match.division, f.name, duelNotice(text))
		}
	}
	rt.pvpDuelFinish(match, winner, nowMs)
}

/*
================
pvpDuelReady

Wait for a live scene newer than the one before the transfer. Neither
side can erase a started match by stalling a later reload. A timeout
on both sides or before the first fight carries no winner.
================
*/
func (rt *Runtime) pvpDuelReady(match *pvpDuelMatch, nowMs, deadline int64) bool {
	if rt.CharacterScene == nil {
		return true
	}
	var waiting [pvpDuelSides]bool
	for _, f := range match.fighters {
		revision, live, ok := rt.CharacterScene(match.division, f.name)
		if !f.gone && (!ok || !live || revision <= f.scene) {
			waiting[f.side] = true
		}
	}
	if !waiting[0] && !waiting[1] {
		return true
	}
	if nowMs < deadline {
		return false
	}
	winner := pvpDuelVoid
	if waiting[0] != waiting[1] {
		winner = 0
		if waiting[0] {
			winner = 1
		}
	}
	rt.pvpDuelStopEarly(match, winner, "arrival_timeout", nowMs)
	return false
}
