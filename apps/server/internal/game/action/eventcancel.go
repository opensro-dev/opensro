/*
===========================================================================

eventcancel.go - private, application-specific event chat actions

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
cancelEventCall

Never toggle on replay. A stale cancellation cannot register the player
or withdraw a later application.
================
*/
func (rt *Runtime) cancelEventCall(division string, c *enterworld.Character, payload []byte) OpResult {
	event, option, expected, ok := wire.DecodeEventCancel(payload)
	if !ok {
		return OpResult{DiagnosticRefusal: "invalid event cancellation"}
	}
	name, seq := rt.eventApplication(division, c, event, option, expected)
	outcome := eventLinkCancelled
	if seq == 0 {
		outcome = eventLinkStaleCancel
	}
	rt.countEventAction(eventLobby{division, event, option}, enterworld.ObjectIDForCharacter(c), outcome)
	if seq == 0 {
		return OpResult{Frames: []wire.Frame{wire.NotificationFrame("That event registration is no longer available to cancel.")}}
	}
	var out OpResult
	if event == wire.EventCallBattleArena {
		out = battleArenaAnswer(wire.EncodeBattleArenaAccepted(option, battlearena.ActionCancel))
	}
	if frame, ok := wire.EventCallFrame(event, option, name+": registration cancelled. Click here to join!"); ok {
		out.Frames = append(out.Frames, frame)
	}
	return out
}

/*
================
eventApplication

Read the current application when expected is zero, otherwise withdraw
only that exact entry under the queue lock. Admission is for joining.
================
*/
func (rt *Runtime) eventApplication(division string, c *enterworld.Character, event, option uint8, expected int64) (string, int64) {
	unlock := rt.lockDivision(division)
	defer unlock()
	switch {
	case event == wire.EventCallFlagWar && option == 0:
		return flagWarCallName, rt.flagApplication(division, c, expected)
	case event == wire.EventCallStyria && option == 0 && rt.styria != nil:
		return styriaCallName, rt.styriaApplication(division, c, expected)
	case event == wire.EventCallBattleArena && rt.battleArena != nil:
		return arenaCallName, rt.arenaApplication(division, c, int(option), expected)
	}
	return "", 0
}

/*
================
flagApplication
================
*/
func (rt *Runtime) flagApplication(division string, c *enterworld.Character, expected int64) int64 {
	event := &rt.flagWar
	event.mu.Lock()
	defer event.mu.Unlock()
	entry, ok := event.registrants[flagWarKey(division, c.Name)]
	if !ok || entry.CharacterID != c.ID || !rt.flagWarSettings().signupOpen(rt.Now()) {
		return 0
	}
	if expected == 0 {
		return entry.Seq
	}
	if entry.Seq != expected {
		return 0
	}
	rt.flagWarToggleLocked(division, c)
	return entry.Seq
}

/*
================
styriaApplication
================
*/
func (rt *Runtime) styriaApplication(division string, c *enterworld.Character, expected int64) int64 {
	rt.styria.mu.Lock()
	defer rt.styria.mu.Unlock()
	key := styriaKey(division, c.Name)
	entry, ok := rt.styria.registrants[key]
	if !ok || entry.CharacterID != c.ID {
		return 0
	}
	if expected == 0 {
		return entry.Seq
	}
	if entry.Seq != expected {
		return 0
	}
	delete(rt.styria.registrants, key)
	return entry.Seq
}

/*
================
arenaApplication
================
*/
func (rt *Runtime) arenaApplication(division string, c *enterworld.Character, mode int, expected int64) int64 {
	window, open := battlearena.OpenSlot(rt.battleArenaSlots(), rt.Now())
	if !open || window.Mode != mode || mode == battlearena.ModeGuild || rt.battleArena.draining.Load() {
		return 0
	}
	book := rt.battleArena.book
	entry, ok := book.Application(division, c.Name)
	if !ok || entry.Mode != mode || entry.CharacterID != c.ID {
		return 0
	}
	if expected == 0 {
		return entry.Seq
	}
	if entry.Seq != expected || !book.Withdraw(entry) {
		return 0
	}
	return entry.Seq
}
