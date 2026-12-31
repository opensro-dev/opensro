/*
===========================================================================

server_missions.go - a division's Server Mission Engine record

Port-only, custom (SRO_SERVER_MISSIONS): the native game has no such
engine. The record is the engine's whole durable state for one division
(game/servermission), plus the contribution outbox the objective
producers append to. The store keeps it as a meta plane, so a restart
resumes the mission, its deadlines, the shuffle pools and every event
instance exactly where they stood.

The engine owns State and rewrites it whole; producers only append to
Outbox, under the store lock, so an objective counted inside a gameplay
door commits in the same transaction as the change that earned it. The
engine applies outbox entries in sequence and records the last applied
sequence (State.AppliedSeq); the store drops applied entries when the
state is saved.

===========================================================================
*/
package domain

import "encoding/json"

// The mission cycle's statuses.
const (
	ServerMissionActive    = "active"
	ServerMissionSucceeded = "succeeded"
	ServerMissionFailed    = "failed"
	// ServerMissionReplaced ends a mission a GM replaced (/mission start
	// over an active one): no event, no cooldown.
	ServerMissionReplaced = "replaced"
)

// The event instance's statuses.
const (
	ServerEventScheduled = "scheduled"
	ServerEventRunning   = "running"
	ServerEventFinished  = "finished"
	ServerEventCancelled = "cancelled"
)

// The reminder's statuses.
const (
	ServerReminderPending = "pending"
	ServerReminderSent    = "sent"
	ServerReminderSkipped = "skipped"
)

/*
================
ServerMissionPlane

One division's record: the engine's state and the contributions not yet
applied to it.
================
*/
type ServerMissionPlane struct {
	State  ServerMissionState          `json:"state"`
	Outbox []ServerMissionContribution `json:"outbox,omitempty"`
	// OutboxSeq is the last sequence handed to a contribution; it never
	// goes back, so an applied sequence is never reused.
	OutboxSeq int64 `json:"outboxSeq,omitempty"`
}

/*
================
ServerMissionContribution

One objective contribution waiting for the engine: the mission instance
it was earned for, the objective kind, the deduplication key the
objective handler chose (an item identity, say) and the amount.
================
*/
type ServerMissionContribution struct {
	Seq      int64  `json:"seq"`
	Instance int64  `json:"instance"`
	Kind     string `json:"kind"`
	Key      string `json:"key"`
	Amount   int64  `json:"amount"`
	AtMs     int64  `json:"atMs"`
}

/*
================
ServerMissionState

The engine's durable state. Enabled is false when a boot with the
feature off marked the record, so the next enabled boot resets it
(Generation counts those resets). The instance counters only grow,
across resets too, so an instance id is never reused. Revision moves on
every save.
================
*/
type ServerMissionState struct {
	Enabled             bool                `json:"enabled"`
	Generation          int64               `json:"generation"`
	Revision            int64               `json:"revision"`
	NextMissionInstance int64               `json:"nextMissionInstance"`
	NextEventInstance   int64               `json:"nextEventInstance"`
	AppliedSeq          int64               `json:"appliedSeq"`
	MissionPool         ServerMissionPool   `json:"missionPool"`
	EventPool           ServerMissionPool   `json:"eventPool"`
	Mission             *ServerMissionCycle `json:"mission,omitempty"`
	Previous            *ServerMissionCycle `json:"previous,omitempty"`
	Events              []ServerEvent       `json:"events,omitempty"`
}

/*
================
ServerMissionPool

A shuffle pool's round: the definitions already drawn since the last
refill. The candidates are the enabled definitions not in Consumed;
when none is left the round starts over.
================
*/
type ServerMissionPool struct {
	Consumed []string `json:"consumed,omitempty"`
}

/*
================
ServerMissionCycle

One mission and its cooldown. Config is the configuration snapshot the
cycle was started with (frozen for the whole cycle); Counted holds the
contribution keys already counted. Event is the instance the success
unlocked (0 when none).
================
*/
type ServerMissionCycle struct {
	Instance        int64           `json:"instance"`
	Definition      string          `json:"definition"`
	Kind            string          `json:"kind"`
	Status          string          `json:"status"`
	Forced          bool            `json:"forced,omitempty"`
	Target          int64           `json:"target"`
	Progress        int64           `json:"progress"`
	Counted         []string        `json:"counted,omitempty"`
	StartedAtMs     int64           `json:"startedAtMs"`
	ExpiresAtMs     int64           `json:"expiresAtMs"`
	EndedAtMs       int64           `json:"endedAtMs,omitempty"`
	CooldownUntilMs int64           `json:"cooldownUntilMs,omitempty"`
	Event           int64           `json:"event,omitempty"`
	Config          json.RawMessage `json:"config"`
}

/*
================
ServerEvent

One event instance, scheduled by a mission success and living on its
own clock. Config is the event's definition snapshot; Handler is the
event handler's own state.
================
*/
type ServerEvent struct {
	Instance     int64                 `json:"instance"`
	Mission      int64                 `json:"mission"`
	Definition   string                `json:"definition"`
	Kind         string                `json:"kind"`
	Status       string                `json:"status"`
	CancelReason string                `json:"cancelReason,omitempty"`
	CreatedAtMs  int64                 `json:"createdAtMs"`
	StartAtMs    int64                 `json:"startAtMs"`
	StartedAtMs  int64                 `json:"startedAtMs,omitempty"`
	EndedAtMs    int64                 `json:"endedAtMs,omitempty"`
	Reminders    []ServerEventReminder `json:"reminders,omitempty"`
	Config       json.RawMessage       `json:"config"`
	Handler      json.RawMessage       `json:"handler,omitempty"`
}

/*
================
ServerEventReminder

A reminder LeadMs before the event's start, and whether it went out.
================
*/
type ServerEventReminder struct {
	LeadMs int64  `json:"leadMs"`
	Status string `json:"status"`
}

/*
================
ServerEvent.Terminal
================
*/
func (e ServerEvent) Terminal() bool {
	return e.Status == ServerEventFinished || e.Status == ServerEventCancelled
}

/*
================
ServerMissionPlane.Valid

Sequences and counters never negative, the applied sequence not ahead of
the outbox's, statuses known, and every outbox entry above the applied
sequence in increasing order.
================
*/
func (p ServerMissionPlane) Valid() bool {
	s := p.State
	if p.OutboxSeq < 0 || s.AppliedSeq < 0 || s.AppliedSeq > p.OutboxSeq || s.Generation < 0 || s.Revision < 0 ||
		s.NextMissionInstance < 0 || s.NextEventInstance < 0 {
		return false
	}
	last := s.AppliedSeq
	for _, c := range p.Outbox {
		if c.Seq <= last || c.Seq > p.OutboxSeq || c.Amount <= 0 {
			return false
		}
		last = c.Seq
	}
	for _, cycle := range []*ServerMissionCycle{s.Mission, s.Previous} {
		if cycle == nil {
			continue
		}
		switch cycle.Status {
		case ServerMissionActive, ServerMissionSucceeded, ServerMissionFailed, ServerMissionReplaced:
		default:
			return false
		}
		if cycle.Instance <= 0 || cycle.Instance > s.NextMissionInstance || cycle.Target <= 0 || cycle.Progress < 0 {
			return false
		}
	}
	for _, event := range s.Events {
		switch event.Status {
		case ServerEventScheduled, ServerEventRunning, ServerEventFinished, ServerEventCancelled:
		default:
			return false
		}
		if event.Instance <= 0 || event.Instance > s.NextEventInstance {
			return false
		}
	}
	return true
}

/*
================
CloneServerMissionState

A deep copy: the engine mutates a copy and adopts it only once the store
kept it.
================
*/
func CloneServerMissionState(s ServerMissionState) ServerMissionState {
	out := s
	out.MissionPool.Consumed = append([]string(nil), s.MissionPool.Consumed...)
	out.EventPool.Consumed = append([]string(nil), s.EventPool.Consumed...)
	out.Mission = cloneServerMissionCycle(s.Mission)
	out.Previous = cloneServerMissionCycle(s.Previous)
	if s.Events != nil {
		out.Events = make([]ServerEvent, len(s.Events))
		for i, event := range s.Events {
			event.Reminders = append([]ServerEventReminder(nil), event.Reminders...)
			event.Config = append(json.RawMessage(nil), event.Config...)
			event.Handler = append(json.RawMessage(nil), event.Handler...)
			out.Events[i] = event
		}
	}
	return out
}

/*
================
cloneServerMissionCycle
================
*/
func cloneServerMissionCycle(c *ServerMissionCycle) *ServerMissionCycle {
	if c == nil {
		return nil
	}
	out := *c
	out.Counted = append([]string(nil), c.Counted...)
	out.Config = append(json.RawMessage(nil), c.Config...)
	return &out
}
