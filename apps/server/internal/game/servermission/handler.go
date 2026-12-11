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
	ExpiresAtMs int64
	Params      json.RawMessage
}
