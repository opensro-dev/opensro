/*
===========================================================================

departure.go - the logout/restart countdown: request, cancel and completion

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// v1.188 explicit request: ordinary five-second delay.
// Wire identifiers and byte widths are the v1.150 client's 700020/74B2E0.
const departureSeconds = 5

// Logout/restart countdown opcodes of the v1.150 client.
const (
	// opDepartureRequest is 0x70B7 [u8 mode] (1 logout, 2 restart).
	opDepartureRequest uint16 = 0x70B7
	// opDepartureResponse is 0xB0B7 (CPSMission_OnLogoutResponse0xB0B7):
	// [1][seconds][mode] arms the countdown, [2][code] refuses.
	opDepartureResponse uint16 = 0xB0B7
	// opDepartureCancelRequest is the empty 0x731F
	// (CGameApp_SendLogoutCancelRequest0x731F), sent by a ground click
	// during the countdown (CGInterface_MoveToWorldPoint, +0x39C set).
	opDepartureCancelRequest uint16 = 0x731F
	// opDepartureCancelResponse is 0xB31F
	// (CPSMission_OnLogoutCancelResponse0xB31F): [1] ends the countdown
	// (UIIT_MSG_LOGOUT_REMAIN_TIME_CANCLE), [2][code] is a notice.
	opDepartureCancelResponse uint16 = 0xB31F
	departureResultOK         uint8  = 1
	departureResultError      uint8  = 2
	// departureRefusedInBattle and departureRefusedTeleporting are the low
	// bytes of the reference server's 0x801 / 0x802 (UIIT_MSG_LOGOUT_ERR_CANT_LOGOUT_IN_
	// BATTLE_STATE / _WHILE_TELEPORT_WORKING, client category 0xF 1 / 2).
	departureRefusedInBattle    uint8 = 1
	departureRefusedTeleporting uint8 = 2
	// departureCancelNotPending is the v1.188 logout cancel handler's
	// error code (it pushes 0) when no countdown runs.
	departureCancelNotPending uint8 = 0
)

/*
================
pendingDeparture
================
*/
type pendingDeparture struct {
	session             *transport.Session
	division, character string
	due                 int64
}

/*
================
registerDeparture

Wires the logout/restart countdown: 0x70B7 arms it, 0x731F cancels it, and
advanceDepartures completes it.
================
*/
func (rt *Runtime) registerDeparture(hub *transport.Hub) {
	hub.Handle(opDepartureCancelRequest, rt.cancelDeparture)
	hub.Handle(opDepartureRequest, func(s *transport.Session, _ uint16, p []byte) {
		c, division, bound := enterworld.SessionCharacter(rt.deps, s)
		if !bound || len(p) != 1 || (p[0] != 1 && p[0] != 2) {
			_ = s.Send(opDepartureResponse, []byte{departureResultError, 1})
			return
		}
		code, evicted := rt.armDepartureInDivision(division, s, c)
		if evicted {
			return
		}
		if code != 0 {
			_ = s.Send(opDepartureResponse, []byte{departureResultError, code})
			return
		}
		// A queue refusal can synchronously invoke both close hooks below and
		// gameplay cleanup. Neither departure nor division locks may be held.
		_ = s.Send(opDepartureResponse, []byte{departureResultOK, departureSeconds, p[0]})
	})
	hub.OnSessionClose(func(s *transport.Session, _ error) {
		rt.departureMu.Lock()
		delete(rt.departures, s.ID)
		rt.departureMu.Unlock()
	})
}

/*
================
armDepartureInDivision
================
*/
func (rt *Runtime) armDepartureInDivision(division string, s *transport.Session, c *enterworld.Character) (uint8, bool) {
	unlock := rt.lockDivision(division)
	defer unlock()
	if s.Evicted() {
		return 0, true
	}
	if !s.WorldReady() {
		return 2, false
	}
	if code := rt.departureRefusal(division, c); code != 0 {
		return code, false
	}
	// The reference server first cancels the actor's current action through vtable +6A8.
	rt.ClearCombatIntent(division, c.Name)
	rt.Pending.Clear(grounditem.PendingKey(division, c.Name))
	rt.departureMu.Lock()
	if rt.departures == nil {
		rt.departures = make(map[uint64]pendingDeparture)
	}
	rt.departures[s.ID] = pendingDeparture{session: s, division: division, character: c.Name, due: rt.Now().UnixMilli() + departureSeconds*1000}
	rt.departureMu.Unlock()
	return 0, false
}

/*
================
departureRefusal

The reference server's logout request. Ordinary battle does not stop a
logout: in battle (state+0xD) it is refused only for a PvP state of 1 or
2 (state+0xC), job mode (job class, vtable +0x11C, not 4), a worn
free-battle cape, a siege world while its war runs, or a ride. Out of
battle, or in battle with none of those, a teleport in progress (vtable
+0x120) refuses. 0 admits.
================
*/
func (rt *Runtime) departureRefusal(division string, c *enterworld.Character) uint8 {
	if _, held := rt.logoutBlocks.Load(simulation.WorldKey(division, c.Name)); held {
		// Port-only, not native: a GM's /BLOCKLOGOUT. The original names
		// the command but sends nothing for it, so no refusal code of its
		// own exists; INFERENCE: the in-battle code is the closest notice
		// the client already shows ("cannot log out in battle state").
		return departureRefusedInBattle
	}
	code := uint8(0)
	now := rt.Now().UnixMilli()
	rt.deps.Read(division, func() {
		if inBattleState(c, now) {
			_, siegeWorld := rt.activeBattleFortress(division, c)
			ride := c.MountedCOS()
			riding := ride != nil && ride.Summoned && ride.Mounted
			if pvp := c.PVPState(); pvp == 1 || pvp == 2 || enterworld.PartyJobClass(c) != enterworld.NoJobClass || rt.inFreeBattle(c) || siegeWorld || riding {
				code = departureRefusedInBattle
				return
			}
		}
		if c.NativeTeleportMode != 0 {
			code = departureRefusedTeleporting
		}
	})
	return code
}

/*
================
SetLogoutBlockGM

The GM's /BLOCKLOGOUT (blocked) and /ALLOWLOGOUT (gmcommand/moderation.go):
holds or releases the character's logout and restart requests. It
reports whether the hold changed. A countdown already running is ended,
so a player who asked a moment before cannot slip out. The hold lives in
memory: a GameWorld restart lifts it, and closing the client is a
disconnect this cannot stop.
================
*/
func (rt *Runtime) SetLogoutBlockGM(division, name string, blocked bool) bool {
	key := simulation.WorldKey(division, name)
	if !blocked {
		_, held := rt.logoutBlocks.LoadAndDelete(key)
		return held
	}
	if _, held := rt.logoutBlocks.LoadOrStore(key, struct{}{}); held {
		return false
	}
	var cancelled []*transport.Session
	rt.departureMu.Lock()
	for id, job := range rt.departures {
		if job.division == division && job.character == name {
			cancelled = append(cancelled, job.session)
			delete(rt.departures, id)
		}
	}
	rt.departureMu.Unlock()
	for _, s := range cancelled {
		// The cancel answer the client already handles: the countdown ends.
		_ = s.Send(opDepartureCancelResponse, []byte{departureResultOK})
	}
	return true
}

/*
================
cancelDeparture

The v1.188 logout cancel handler (its 0x7006): a countdown in
progress ends and the client gets [1]; without one the answer is the error
[2][0], which the v1.150 client shows no notice for. The request has no
body; a non-empty one is treated as having nothing to cancel.
================
*/
func (rt *Runtime) cancelDeparture(s *transport.Session, _ uint16, p []byte) {
	_, division, bound := enterworld.SessionCharacter(rt.deps, s)
	if !bound {
		return
	}
	pending := false
	if len(p) == 0 {
		pending = rt.clearPendingDepartureInDivision(division, s.ID)
	}
	if !pending {
		_ = s.Send(opDepartureCancelResponse, []byte{departureResultError, departureCancelNotPending})
		return
	}
	_ = s.Send(opDepartureCancelResponse, []byte{departureResultOK})
}

/*
================
departureCountdownPending

Whether a logout or restart countdown is running for the character:
the native expendable door's interaction state is not the ordinary one
while it runs, so a vehicle summon is refused (vehiclesummon.go).
================
*/
func (rt *Runtime) departureCountdownPending(division, name string) bool {
	rt.departureMu.Lock()
	defer rt.departureMu.Unlock()
	for _, job := range rt.departures {
		if job.division == division && job.character == name {
			return true
		}
	}
	return false
}

/*
================
clearPendingDepartureInDivision
================
*/
func (rt *Runtime) clearPendingDepartureInDivision(division string, sessionID uint64) bool {
	unlock := rt.lockDivision(division)
	defer unlock()
	rt.departureMu.Lock()
	defer rt.departureMu.Unlock()
	_, pending := rt.departures[sessionID]
	delete(rt.departures, sessionID)
	return pending
}

/*
================
advanceDepartures
================
*/
func (rt *Runtime) advanceDepartures(now int64) {
	rt.departureMu.Lock()
	var due []pendingDeparture
	for id, job := range rt.departures {
		select {
		case <-job.session.Done():
			delete(rt.departures, id)
			continue
		default:
		}
		if job.session.Evicted() {
			delete(rt.departures, id)
			continue
		}
		if now >= job.due {
			due = append(due, job)
		}
	}
	rt.departureMu.Unlock()
	for _, job := range due {
		closeSession := rt.completeDepartureInDivision(job, now)
		// Detached closure AND send-overflow invoke teardown synchronously.
		// Publish outside the transaction; Send still rejects an evicted owner.
		if closeSession && job.session.Send(0x315a, nil) == nil {
			job.session.CloseWhenDrained(transport.ByeReasonNormal)
		}
	}
}

/*
================
completeDepartureInDivision
================
*/
func (rt *Runtime) completeDepartureInDivision(job pendingDeparture, now int64) bool {
	unlock := rt.lockDivision(job.division)
	defer unlock()
	rt.departureMu.Lock()
	current, pending := rt.departures[job.session.ID]
	if !pending || current.due > now {
		rt.departureMu.Unlock()
		return false
	}
	delete(rt.departures, job.session.ID)
	rt.departureMu.Unlock()
	division, name, bound := job.session.CharacterBinding()
	if bound && !job.session.Evicted() && division == job.division && name == job.character {
		// Queue completion before orderly transport closure. The normal close hook
		// owns presence, companions, effects and character-world retirement.
		return true
	}
	return false
}
