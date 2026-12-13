/*
===========================================================================

handler.go - what a mission or event kind plugs into the engine

Port-only, custom (SRO_SERVER_MISSIONS). The engine owns the lifecycle,
the deadlines, the pools, persistence and the notices; a kind owns only
its own rules:

  - a MissionHandler validates its definitions. Its objective is fed by
    producers (gameplay code) through the contribution outbox, with the
    deduplication key the kind chooses; the engine counts each key once
    per mission instance.
  - an EventHandler validates its definitions and runs an instance from
    its start to its end (Start, Advance) or its cancellation (Cancel).
    It keeps its own state in EventRun.State, persisted with the
    instance, and defers every outside effect (a spawn, a notice) through
    EventRun.Do and EventRun.Announce: the engine runs them only once the
    state that called for them is kept, so a failed save never repeats
    an effect.

A new kind registers its handler; the engine's lifecycle does not change.
The recipe and its rules (producers, deduplication keys, deferred
effects, rewards, tests) are in docs/features/SERVER_MISSIONS.md,
"Adding a mission or event kind".

===========================================================================
*/
package servermission

import "encoding/json"

/*
================
MissionHandler
================
*/
type MissionHandler interface {
	// Validate refuses a definition the kind cannot run (its Params).
	Validate(def MissionDef) error
}

/*
================
MissionAvailability

Optional on a MissionHandler: a kind whose gameplay is switched off on
this shard answers false, and its missions are left out of the draw,
refused by /mission start, and failed quietly at boot when one was
active (recovery.go). A kind without it is always available. The answer
must not change while the server runs (a switch read at boot).
================
*/
type MissionAvailability interface {
	Available() bool
}

/*
================
Handlers.missionAvailable

False only for a registered kind that says it is unavailable.
================
*/
func (h Handlers) missionAvailable(kind string) bool {
	availability, ok := h.Missions[kind].(MissionAvailability)
	return !ok || availability.Available()
}

/*
================
EventHandler

Every method runs on the engine's tick, inside the engine's step.
================
*/
type EventHandler interface {
	// Validate refuses a definition the kind cannot run (its Params).
	Validate(def EventDef) error
	// Start begins the instance at its start time. An error cancels it.
	Start(run *EventRun) error
	// Advance steps a running instance; true ends it.
	Advance(run *EventRun) (bool, error)
	// Cancel releases what a scheduled or running instance holds
	// (reason: CancelGM, CancelRestart, CancelMissedStart, CancelReset,
	// CancelStartFailed). It is called once per cancellation.
	Cancel(run *EventRun, reason string)
}

/*
================
EventDisplayer

An event kind that shows a running instance's progress on the client's
gauge and panel (optional; view.go). Display reads the instance's frozen
definition and its handler state and must not change either.
================
*/
type EventDisplayer interface {
	Display(def EventDef, state json.RawMessage) EventProgress
}

/*
================
EventProgress

A running instance's progress: Done of Total (a count, such as uniques
killed), and EndsAtMs when the instance ends at a known instant. Zero
fields are not shown.

Details are the kind's own lines in the client's panel, under the
event (owner, 2026-12-12): optional, at most DetailRowsMax (the view
drops the rest), never repeating the fields above. The client draws
them without knowing the kind, so a new event kind shows its own data
with no change to the engine, the sync or the client.
================
*/
type EventProgress struct {
	Done, Total, EndsAtMs int64
	Details               []DetailRow
}

/*
================
DetailRow

One line of an event's details: Label on the left, Value on the right in
Tone's colour. UntilMs, when set, is a server instant the client counts
down to on its own clock (after Value, when there is one); no sync is
sent per second.
================
*/
type DetailRow struct {
	Label   string
	Value   string
	Tone    string
	UntilMs int64
}

// The tones a detail row may take (the client's closed set); any other
// value is shown plain.
const (
	TonePlain = ""
	ToneGood  = "good"
	ToneBad   = "bad"
	ToneMuted = "muted"
)

// DetailRowsMax bounds one event's detail rows (owner, 2026-12-12).
const DetailRowsMax = 16

/*
================
Handlers

The registered kinds, by kind name.
================
*/
type Handlers struct {
	Missions map[string]MissionHandler
	Events   map[string]EventHandler
}

/*
================
EventRun

One call's view of an event instance. State is the handler's own block:
set it to change what is kept.
================
*/
type EventRun struct {
	Division    string
	Instance    int64
	Mission     int64
	Def         EventDef
	NowMs       int64
	StartAtMs   int64
	StartedAtMs int64
	State       json.RawMessage
	step        *step
}

/*
================
EventRun.Do

Defers an outside effect until the instance's new state is kept.
================
*/
func (r *EventRun) Do(effect func()) {
	r.step.effects = append(r.step.effects, effect)
}

/*
================
EventRun.Announce

Defers one event notice (its own category) until the state is kept.
================
*/
func (r *EventRun) Announce(text string, presentation Presentation) {
	r.step.notices = append(r.step.notices, Notice{Division: r.Division, Category: CategoryEvent, Text: text, Presentation: presentation})
}

/*
================
Objective

The active mission as producers see it: they tag a contribution with the
instance, so one earned for a mission that has since ended is dropped.
================
*/
type Objective struct {
	Instance    int64
	Kind        string
	Definition  string
	Target      int64
	StartedAtMs int64
	ExpiresAtMs int64
	Params      json.RawMessage
}

// Accepts rejects events timestamped before a newly published objective,
// even if their producer observes it after the reset.
func (o *Objective) Accepts(kind string, atMs int64) bool {
	return o != nil && o.Kind == kind && withinMission(atMs, o.StartedAtMs, o.ExpiresAtMs)
}

func withinMission(atMs, start, end int64) bool { return atMs >= start && atMs < end }
