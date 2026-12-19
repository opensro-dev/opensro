/*
===========================================================================

eventmetrics.go - anonymous recruitment reach and signup outcomes per invitation

===========================================================================
*/
package action

import (
	"encoding/binary"
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
	"time"
)

// The first six codes are mirrored in event-progress.ts. A client cannot
// claim an admission, refusal or withdrawal through the observation lane.
const (
	eventLinkReceived = iota
	eventLinkVisible
	eventLinkHidden
	eventLinkTab
	eventLinkOffscreen
	eventLinkBackground
	eventLinkRegistered
	eventLinkExisting
	eventLinkRefused
	eventLinkCancelled
	eventLinkStaleCancel
	eventLinkQueued
	eventLinkSkipped
	eventLinkJoiner
	eventLinkViewedClick
	eventLinkViewedSignup
	eventLinkKinds
	eventMetricsInterval = int64(time.Minute / time.Millisecond)
)

/*
================
eventLinkMetrics

Keep no text or account identifiers. Object ids live only until the reminder
or registration close. Counts overlap when a hidden link becomes visible.
================
*/
type eventLinkMetrics struct {
	id                  uint32
	opened              int64
	audience            int
	lastSeat            bool
	seen                map[uint32]uint16
	unique              [eventLinkKinds]int
	clicks, withdrawals int
	unconfirmed         int
	unseen              int
	dirty               bool
}

/*
================
trackInvitation

Changing a number in place is not a new impression. Group rapid repeats
so a registration burst cannot solicit a fresh receipt from every client.
================
*/
func (rt *Runtime) trackInvitation(k eventLobby, now int64, lastSeat, call bool) uint32 {
	state := &rt.eventCalls
	rt.announcer.mu.Lock()
	current := state.metrics[k]
	if current != nil && !lastSeat && (!call || now-current.opened < eventMetricsInterval) {
		rt.announcer.mu.Unlock()
		return current.id
	}
	rt.announcer.mu.Unlock()
	audience := 0
	rt.characterAdmissions.Range(func(_, value any) bool {
		a := value.(populationAdmission)
		if a.division == k.division && !a.runtimeOnly {
			audience++
		}
		return true
	})
	rt.endInvitation(k)
	rt.announcer.mu.Lock()
	defer rt.announcer.mu.Unlock()
	if state.metrics == nil {
		state.metrics = make(map[eventLobby]*eventLinkMetrics)
	}
	state.invitation++
	state.metrics[k] = &eventLinkMetrics{id: state.invitation, opened: now, audience: audience, lastSeat: lastSeat, seen: make(map[uint32]uint16), dirty: true}
	return state.invitation
}

/*
================
endInvitation

Only the tick changes the window map. Log outside the gameplay lock.
================
*/
func (rt *Runtime) endInvitation(k eventLobby) {
	rt.announcer.mu.Lock()
	m := rt.eventCalls.metrics[k]
	delete(rt.eventCalls.metrics, k)
	rt.announcer.mu.Unlock()
	if m != nil {
		m.report(k, true)
	}
}

/*
================
record

Count each stage once per character per invitation, even after reconnect.
================
*/
func (m *eventLinkMetrics) record(gid uint32, stage int) {
	bit := uint16(1) << stage
	if m.seen[gid]&bit != 0 {
		return
	}
	// Track set differences. Late and repeated reports may arrive in any order.
	prior := m.seen[gid]
	m.seen[gid] |= bit
	m.unconfirmed += eventGap(m.seen[gid], eventLinkQueued, eventLinkReceived) - eventGap(prior, eventLinkQueued, eventLinkReceived)
	m.unseen += eventGap(m.seen[gid], eventLinkReceived, eventLinkVisible) - eventGap(prior, eventLinkReceived, eventLinkVisible)
	m.unique[stage]++
	m.dirty = true
}

/*
================
eventGap

Count only confirmed members of the earlier stage missing the next stage.
================
*/
func eventGap(bits uint16, prior, next int) int {
	if bits&(1<<prior) != 0 && bits&(1<<next) == 0 {
		return 1
	}
	return 0
}

/*
================
action

Attribute only a click that followed a visible receipt for this invitation.
Legacy joins and repeated clicks stay in the totals but do not inflate conversions.
================
*/
func (m *eventLinkMetrics) action(gid uint32, outcome int) {
	m.dirty = true
	m.record(gid, outcome)
	if outcome >= eventLinkCancelled {
		m.withdrawals++
		return
	}
	m.clicks++
	m.record(gid, eventLinkJoiner)
	if m.seen[gid]&(1<<eventLinkVisible) == 0 {
		return
	}
	m.record(gid, eventLinkViewedClick)
	if outcome == eventLinkRegistered {
		m.record(gid, eventLinkViewedSignup)
	}
}

/*
================
countEventAction

The server knows whether a click changed a registration or repeated it.
================
*/
func (rt *Runtime) countEventAction(k eventLobby, gid uint32, outcome int) {
	rt.announcer.mu.Lock()
	defer rt.announcer.mu.Unlock()
	m := rt.eventCalls.metrics[k]
	if m == nil {
		return
	}
	m.action(gid, outcome)
}

/*
================
report

Cumulative snapshots. Use the final row per id for totals. Audience is
an admission estimate. A missing receipt is not evidence that a player read it.
================
*/
func (m eventLinkMetrics) report(k eventLobby, final bool) {
	n := m.unique
	log.WithFields(log.Fields{
		"division": k.division, "event": k.event, "option": k.option, "invitation": m.id, "opened_ms": m.opened, "final": final,
		"queued_no_receipt": m.unconfirmed, "received_no_view": m.unseen,
		"queued": n[eventLinkQueued], "skipped": n[eventLinkSkipped],
		"last_seat": m.lastSeat, "admitted": m.audience, "received": n[eventLinkReceived], "visible": n[eventLinkVisible],
		"chat_hidden": n[eventLinkHidden], "other_tab": n[eventLinkTab], "offscreen": n[eventLinkOffscreen], "background": n[eventLinkBackground],
		"joiners": n[eventLinkJoiner], "viewed_then_clicked": n[eventLinkViewedClick], "viewed_then_registered": n[eventLinkViewedSignup],
		"join_clicks": m.clicks, "registered": n[eventLinkRegistered], "already_joined": n[eventLinkExisting], "refused": n[eventLinkRefused],
		"cancel_clicks": m.withdrawals, "cancelled": n[eventLinkCancelled], "stale_cancel": n[eventLinkStaleCancel],
	}).Info("event calls: recruitment")
}

/*
================
flushEventLinks
================
*/
func (rt *Runtime) flushEventLinks(nowMs int64) {
	state := &rt.eventCalls
	if nowMs < state.nextLog {
		return
	}
	state.nextLog = nowMs + eventMetricsInterval
	for k, m := range state.metrics {
		rt.announcer.mu.Lock()
		copy := *m
		m.dirty = false
		rt.announcer.mu.Unlock()
		if copy.dirty {
			copy.report(k, false)
		}
	}
}

/*
================
observeEventPush

Only queue results for the current invitation count. Never hold a session lock here.
================
*/
func (rt *Runtime) observeEventPush(k eventLobby, id uint32) func(uint32, bool) {
	return func(gid uint32, queued bool) {
		stage := eventLinkSkipped
		if queued {
			stage = eventLinkQueued
		}
		rt.recordEventStage(k, id, gid, stage)
	}
}

/*
================
recordEventReceipt

Ignore malformed, forged server outcomes and late packets from an older window.
================
*/
func (rt *Runtime) recordEventReceipt(division string, gid uint32, payload []byte) {
	stage := int(payload[wire.EventViewStageOffset])
	if gid == 0 || stage >= eventLinkRegistered {
		return
	}
	id := binary.LittleEndian.Uint32(payload[wire.EventViewIDOffset:])
	rt.recordEventStage(eventLobby{division, payload[0], payload[1]}, id, gid, stage)
}

/*
================
recordEventStage
================
*/
func (rt *Runtime) recordEventStage(k eventLobby, id, gid uint32, stage int) {
	rt.announcer.mu.Lock()
	defer rt.announcer.mu.Unlock()
	m := rt.eventCalls.metrics[k]
	if m != nil && m.id == id {
		m.record(gid, stage)
	}
}

/*
================
eventLinkHandler

Observations never acquire the world publication lock or mutate gameplay.
================
*/
func (rt *Runtime) eventLinkHandler(hub *transport.Hub) transport.HandlerFunc {
	join := rt.hubHandler(hub, rt.HandleEventJoin)
	return func(s *transport.Session, opcode uint16, payload []byte) {
		if len(payload) != wire.EventViewBytes || payload[2] != wire.EventViewMarker {
			join(s, opcode, payload)
			return
		}
		if !rt.EventCalls || !s.WorldReady() {
			return
		}
		division, _, ok := s.CharacterBinding()
		gid, bound := s.CharacterObjectID()
		if ok && bound {
			rt.recordEventReceipt(division, gid, payload)
		}
	}
}
