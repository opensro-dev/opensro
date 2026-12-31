/*
===========================================================================

eventprogress.go - port-only live recruitment counts and one-seat alerts for SRO_EVENT_CALLS

===========================================================================
*/

package action

import (
	"fmt"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"time"
)

const (
	eventHeaderBytes = 3
	eventSecond      = int64(time.Second / time.Millisecond)
	oneSeatText      = " - One more needed!"
	practiceHint     = " - 1v1 practice needs two accounts"
)

/*
================
eventLobby
================
*/
type eventLobby struct {
	division      string
	event, option uint8
}

/*
================
eventProgress
================
*/
type eventProgress struct {
	title    string
	closes   int64
	lastSeat bool
}

/*
================
eventProgressState
================
*/
type eventProgressState struct {
	next    int64
	last    map[eventLobby]eventProgress
	alerted map[eventLobby]bool
}

/*
================
refreshEventLinks

Run after queue drains, never under the announcement or admission locks.
Only a change or an existing invitation sends a frame. The client runs the clock.
================
*/
func (rt *Runtime) refreshEventLinks(out []simulation.DivisionFrames, nowMs int64) []simulation.DivisionFrames {
	p := &rt.eventCalls.progress
	if nowMs < p.next && len(out) == 0 {
		return out
	}
	var calls map[eventLobby]bool
	for _, b := range out {
		if len(b.Frames) != 1 {
			continue
		}
		f := b.Frames[0]
		if f.Opcode != wire.EventChatOpcode || len(f.Payload) < eventHeaderBytes || f.Payload[0] != wire.EventCallChannel {
			continue
		}
		if calls == nil {
			calls = make(map[eventLobby]bool)
		}
		calls[eventLobby{b.DivisionID, f.Payload[1], f.Payload[2]}] = true
	}
	if nowMs < p.next && len(calls) == 0 {
		return out
	}
	p.next = nowMs + eventSecond
	now := time.UnixMilli(nowMs)
	rt.flushEventLinks(nowMs)
	current := make(map[eventLobby]eventProgress)
	for _, div := range rt.admittedDivisionIDs() {
		rt.recruitmentFor(div, now, current)
	}
	if p.alerted == nil {
		p.alerted = make(map[eventLobby]bool)
	}
	for k, old := range p.last {
		if _, ok := current[k]; ok {
			continue
		}
		delete(p.alerted, k)
		rt.endInvitation(k)
		if old.closes == 0 || old.closes > nowMs {
			out = rt.appendEventProgress(out, k, "", 0, false, 0)
		}
	}
	for k, v := range current {
		if p.last[k] == v && !calls[k] {
			continue
		}
		alert := v.lastSeat && !p.alerted[k]
		if alert {
			p.alerted[k] = true
		}
		remaining := max(0, (v.closes-nowMs+eventSecond-1)/eventSecond)
		id := rt.trackInvitation(k, nowMs, alert, calls[k])
		out = rt.appendEventProgress(out, k, v.title, uint16(remaining), alert, id)
	}
	p.last = current
	return out
}

/*
================
appendEventProgress
================
*/
func (rt *Runtime) appendEventProgress(out []simulation.DivisionFrames, k eventLobby, title string, seconds uint16, alert bool, invitation uint32) []simulation.DivisionFrames {
	f, ok := wire.EventProgressFrame(k.event, k.option, seconds, alert, invitation, title)
	if !ok {
		return out
	}
	row := simulation.DivisionFrames{DivisionID: k.division, Frames: []simulation.Frame{{Opcode: f.Opcode, Payload: f.Payload}}}
	if invitation != 0 {
		row.OnQueue = rt.observeEventPush(k, invitation)
	}
	return append(out, row)
}

/*
================
recruitmentFor
================
*/
func (rt *Runtime) recruitmentFor(division string, now time.Time, rows map[eventLobby]eventProgress) {
	settings := rt.flagWarSettings()
	if open, closeAt := settings.NextMatch(now); !now.Before(open) {
		count := waitingInDivision(&rt.flagWar.mu, &rt.flagWar.registrants, division, func(e FlagWarRegistrant) string { return e.Division })
		text, missing := settings.recruitment(count)
		rows[eventLobby{division, wire.EventCallFlagWar, 0}] = newEventProgress(text, closeAt.UnixMilli(), missing)
	}
	if rt.battleArena != nil {
		rt.recruitArena(division, now, rows)
	}
	if rt.styria != nil {
		rt.recruitStyria(division, now, rows)
	}
}

/*
================
FlagWarSettings.recruitment

The live line and how many sign-ups the match still needs. With AI
teammates a quorum of one, or one already met, is no goal to count
towards: the line says how many joined and asks for nobody.
================
*/
func (s FlagWarSettings) recruitment(count int) (text string, missing int) {
	if s.AI && (s.MinPlayers == 1 || count >= s.MinPlayers) {
		return fmt.Sprintf("%s · %d joined · AI fills both teams", flagWarCallName, count), 0
	}
	text = fmt.Sprintf("%s · %d/%d ready", flagWarCallName, count, s.MinPlayers)
	if s.AI {
		text += " · AI fills open slots"
	}
	if s.Practice && count == flagWarPracticePlayers && s.MinPlayers > count {
		text += practiceHint
	}
	return text, s.MinPlayers - count
}

/*
================
newEventProgress
================
*/
func newEventProgress(text string, deadline int64, missing int) eventProgress {
	if missing == 1 {
		text += oneSeatText
	}
	return eventProgress{text, deadline, missing == 1}
}

/*
================
recruitArena
================
*/
func (rt *Runtime) recruitArena(division string, now time.Time, rows map[eventLobby]eventProgress) {
	if rt.battleArena.draining.Load() {
		return
	}
	slots := rt.battleArenaSlots()
	slot, ok := battlearena.OpenSlot(slots, now)
	if !ok || slot.Mode == battlearena.ModeGuild {
		return
	}
	stats := rt.battleArena.book.Recruitment(division, slot.Mode, battleArenaFirstRule(slot.RuleMask))
	unit := "ready"
	if stats.Parties {
		unit = "parties"
	}
	title := fmt.Sprintf("%s (%s) · %d/%d %s", arenaCallName, slot.Describe(), stats.Count, stats.Goal, unit)
	if slot.Mode == battlearena.ModeJob {
		side := stats.Goal / 2
		title = fmt.Sprintf("%s (Job) \u00b7 Hunters %d/%d \u00b7 Thieves %d/%d", arenaCallName, stats.Hunters, side, stats.Thieves, side)
	}
	deadline := battlearena.UpcomingWindows([]battlearena.Slot{slot}, now)[0].Close
	rows[eventLobby{division, wire.EventCallBattleArena, uint8(slot.Mode)}] = newEventProgress(title, deadline.UnixMilli(), stats.Missing)
}

/*
================
recruitStyria

An open queue has no clock until both sides fill. Count each side separately.
================
*/
func (rt *Runtime) recruitStyria(division string, now time.Time, rows map[eventLobby]eventProgress) {
	settings := rt.styriaSettings()
	event := rt.styria
	event.mu.Lock()
	deadline := event.gatherUntil[division]
	hunters, thieves := 0, 0
	for _, entry := range event.registrants {
		if entry.Division != division {
			continue
		}
		if entry.Side == styriaSideThieves {
			thieves++
		} else {
			hunters++
		}
	}
	event.mu.Unlock()
	if open, closeAt, daily := settings.NextStart(now); daily {
		if now.Before(open) {
			return
		}
		deadline = closeAt.UnixMilli()
	} else if hunters+thieves == 0 {
		return
	}
	n := settings.MinPerSide
	title := fmt.Sprintf("%s · Hunters %d/%d · Thieves %d/%d", styriaCallName, hunters, n, thieves, n)
	rows[eventLobby{division, wire.EventCallStyria, 0}] = newEventProgress(title, deadline, max(0, n-hunters)+max(0, n-thieves))
}
