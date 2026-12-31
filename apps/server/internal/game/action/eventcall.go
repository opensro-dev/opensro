/*
===========================================================================

eventcall.go - the event calls: chat lines that join an event anywhere

Port-only, custom (SRO_EVENT_CALLS, off by default; owner request
2026-12-17: "the same mechanism for CTF registration, as in PVP kings.
at 10 minutes, it sends to the chat with click here to enter, 5 minute,
etc... and you don't have to be in town to do it ... same for battle
arena, and other events, that are town registrations usually", and "if
a player registered, it should send a message"). The ranked duel's
invitations (pvpduel_announce.go) are the model.

Three events register at a town NPC: Capture the Flag (Event So-Ok,
flagwar.go), the Battle Arena (the arena manager, battlearena.go) and
Styria Clash (the arena manager, styria.go). With the switch on:

  - each event's countdown posts a call to every division with players:
    Capture the Flag at its -10/-5/-1 minute standby notices, a Battle
    Arena window at its open and its 5 and 1 minute alarms, Styria Clash
    when its applications open (daily) or its gathering countdown starts
    (queue);
  - a registration by any path posts "<name> registered for <event>!",
    at most once a minute per account, so a cancel-and-apply loop cannot
    flood the chat;
  - a call's "Click here" sends the join request (wire/eventcall.go),
    which registers - never toggles, so a second click cannot cancel -
    through the event's own admission, from wherever the player stands.
    The private answer links to a separate withdrawal for that application.
    Capture the Flag drops its town condition (flagWarReady); the arena
    and Styria never had one, only their NPC's dialog.

A Guild window of the arena posts no call: its application names the
guild's entrants, which only the manager's window can pick.

Off, nothing here runs: no call, no line, and the join request is
refused silently, as v1.150 has no such request.

===========================================================================
*/

package action

import (
	"fmt"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvEventCalls turns the event calls on ("on", "1", "true").
const EnvEventCalls = "SRO_EVENT_CALLS"

const (
	// eventCallCooldown is how often one account's registrations post a
	// line (the duel invitation's inviteCooldown).
	eventCallCooldown = time.Minute
	// eventCallJoin is every call's link text and its end.
	eventCallJoin = " Click here to join!"
	// The events' names in the calls.
	flagWarCallName = "Capture the Flag"
	styriaCallName  = "Styria Clash"
	arenaCallName   = "Battle Arena"
)

/*
================
EventCallsFromEnv
================
*/
func EventCallsFromEnv() bool {
	return transportSwitch(EnvEventCalls)
}

/*
================
eventCallState

The per-account registration lines' cooldowns.
================
*/
type eventCallState struct {
	// The tick owns the snapshots. Only the diagnostic counters share the announcer lock.
	nextLog    int64
	progress   eventProgressState
	invitation uint32
	metrics    map[eventLobby]*eventLinkMetrics
	invited    map[string]int64
}

/*
================
callAll

One call to every division with admitted players.
================
*/
func (rt *Runtime) callAll(event, option uint8, text string) {
	for _, division := range rt.admittedDivisionIDs() {
		rt.callDivision(division, event, option, text)
	}
}

/*
================
callDivision

One call to one division, delivered by the division drain outside the
gameplay lock (queueDuelInvite's path). A text over the notice budget
is dropped.
================
*/
func (rt *Runtime) callDivision(division string, event, option uint8, text string) {
	if !rt.EventCalls || division == "" {
		return
	}
	frame, ok := wire.EventCallFrame(event, option, text+eventCallJoin)
	if !ok {
		return
	}
	a := &rt.announcer
	a.mu.Lock()
	a.queued = append(a.queued, simulation.DivisionFrames{DivisionID: division, Frames: []simulation.Frame{{Opcode: frame.Opcode, Payload: frame.Payload}}})
	a.mu.Unlock()
}

/*
================
callRegistration

"<name> registered for <event>!" to the registrant's division, once a
minute per account. Use the public name captured under the admission
read, including the job alias when suited.
================
*/
func (rt *Runtime) callRegistration(division, account, publicName string, event, option uint8, name string) {
	if !rt.EventCalls || !rt.eventCallDue(account) {
		return
	}
	rt.callDivision(division, event, option, fmt.Sprintf("%s registered for %s!", publicName, name))
}

/*
================
eventCallDue

Whether the account may post a registration line now, starting its
cooldown when it may.
================
*/
func (rt *Runtime) eventCallDue(account string) bool {
	if account == "" {
		return false
	}
	now := rt.Now().UnixMilli()
	state := &rt.eventCalls
	rt.announcer.mu.Lock()
	defer rt.announcer.mu.Unlock()
	if state.invited[account] > now {
		return false
	}
	if state.invited == nil {
		state.invited = make(map[string]int64)
	}
	for key, until := range state.invited {
		if until <= now {
			delete(state.invited, key)
		}
	}
	state.invited[account] = now + eventCallCooldown.Milliseconds()
	return true
}

/*
================
callFlagWar

Capture the Flag's call at a standby notice, minutes before the start.
================
*/
func (rt *Runtime) callFlagWar(minutes int) {
	rt.callAll(wire.EventCallFlagWar, 0, fmt.Sprintf("%s starts in %s!", flagWarCallName, minutesText(minutes)))
}

/*
================
callBattleArena

A Battle Arena window's call at its open or an alarm. A Guild window
has none (the header).
================
*/
func (rt *Runtime) callBattleArena(edge battlearena.Edge) {
	if edge.Slot.Mode == battlearena.ModeGuild {
		return
	}
	title := fmt.Sprintf("%s (%s)", arenaCallName, edge.Slot.Describe())
	var text string
	switch edge.Notice {
	case battlearena.NoticeOpen:
		text = title + " is open!"
	case battlearena.NoticeAlarm5:
		text = fmt.Sprintf("%s closes in %s!", title, minutesText(int(battlearena.FirstAlarmBefore/time.Minute)))
	case battlearena.NoticeAlarm1:
		text = fmt.Sprintf("%s closes in %s!", title, minutesText(int(battlearena.LastAlarmBefore/time.Minute)))
	default:
		return
	}
	rt.callAll(wire.EventCallBattleArena, uint8(edge.Slot.Mode), text)
}

/*
================
minutesText

"1 minute", "5 minutes".
================
*/
func minutesText(minutes int) string {
	if minutes == 1 {
		return "1 minute"
	}
	return fmt.Sprintf("%d minutes", minutes)
}

/*
================
HandleEventJoin

Answers C->S 0x7FE2, a call's link: registers the talker for the
event through its own admission. Off, or for an event that is not
running, the request is refused silently (diagnostic only).
================
*/
func (rt *Runtime) HandleEventJoin(divisionID string, character *enterworld.Character, payload []byte) OpResult {
	if !rt.EventCalls {
		return OpResult{DiagnosticRefusal: "event calls are off"}
	}
	if character == nil {
		return OpResult{DiagnosticRefusal: "characterNotFound"}
	}
	if len(payload) == wire.EventCancelBody {
		return rt.cancelEventCall(divisionID, character, payload)
	}
	event, option, err := wire.DecodeEventJoin(payload)
	if err != nil {
		return OpResult{DiagnosticRefusal: err.Error()}
	}
	if event != wire.EventCallBattleArena && option != 0 {
		return OpResult{DiagnosticRefusal: "unknown event option"}
	}
	key := eventLobby{divisionID, event, option}
	_, before := rt.eventApplication(divisionID, character, event, option, 0)
	outcome := eventLinkRefused
	defer func() { rt.countEventAction(key, enterworld.ObjectIDForCharacter(character), outcome) }()
	result := rt.applyEventCall(divisionID, character, event, option)
	if result.DiagnosticRefusal != "" {
		return result
	}
	name, seq := rt.eventApplication(divisionID, character, event, option, 0)
	if frame, ok := wire.EventCancelFrame(event, option, seq, name+": registered. Click here to cancel!"); ok {
		outcome = eventLinkRegistered
		if before == seq {
			outcome = eventLinkExisting
		}
		result.Frames = append(result.Frames, frame)
	}
	return result
}

/*
================
applyEventCall
================
*/
func (rt *Runtime) applyEventCall(divisionID string, character *enterworld.Character, event, option uint8) OpResult {
	switch event {
	case wire.EventCallFlagWar:
		return rt.flagWarJoin(divisionID, character)
	case wire.EventCallBattleArena:
		return rt.battleArenaJoin(divisionID, character, int(option))
	case wire.EventCallStyria:
		if rt.styria == nil {
			return OpResult{DiagnosticRefusal: "styria clash is off"}
		}
		return OpResult{Frames: []wire.Frame{wire.NotificationFrame(rt.styriaApplyText(divisionID, character))}}
	}
	return OpResult{DiagnosticRefusal: "event join names no event"}
}

/*
================
battleArenaJoin

A Battle Arena call's link: an application for the open window's
mode, which must still be the mode the call named, under the window's
first rule. Everything else is the manager's own admission
(HandleBattleArenaRequest), so its refusals are the native answers.
================
*/
func (rt *Runtime) battleArenaJoin(divisionID string, character *enterworld.Character, mode int) OpResult {
	if rt.battleArena == nil {
		return OpResult{DiagnosticRefusal: "battle arena is off"}
	}
	window, open := battlearena.OpenSlot(rt.battleArenaSlots(), rt.Now())
	if !open || window.Mode != mode || mode == battlearena.ModeGuild {
		return battleArenaAnswer(wire.EncodeBattleArenaRefusal(battlearena.RefuseClosed))
	}
	if rt.battleArena.draining.Load() {
		return OpResult{DiagnosticRefusal: "battle arena is stopping with the server"}
	}
	rule := battleArenaFirstRule(window.RuleMask)
	return rt.battleArenaApply(divisionID, character, wire.BattleArenaRequest{Action: battlearena.ActionApply, Mode: uint8(mode), Rule: uint8(rule)})
}

/*
================
battleArenaFirstRule

The lowest rule a window's mask offers (Score before Flag); Occupy,
which no window offers, for an empty mask, so the admission refuses it.
================
*/
func battleArenaFirstRule(mask uint16) int {
	for rule := battlearena.RuleScore; rule <= battlearena.RuleFlag; rule++ {
		if mask&battlearena.RuleMask(rule) != 0 {
			return rule
		}
	}
	return battlearena.RuleOccupy
}
