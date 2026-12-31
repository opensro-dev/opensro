/*
===========================================================================

firing.go - the mission and event changes a kept step made

Port-only, custom (SRO_SERVER_MISSIONS): the operator history's record.
A firing is read from the state before and after a save, so a step the
store refused leaves none and every way to an outcome (a deadline, a
boot, a GM) leaves the same one.

===========================================================================
*/
package servermission

import "opensro.online/server/internal/domain"

const (
	FiringMission = "server-mission"
	FiringEvent   = "server-event"
)

/*
================
Firing

Outcome is the status the instance reached; Reason is a cancelled
event's.
================
*/
type Firing struct {
	Division, Timer, Name string
	Instance              int64
	Outcome, Reason       string
}

/*
================
Engine.Observe

Sends every later firing to observer, which runs under the engine's
lock: it must not block or call back into the engine.
================
*/
func (e *Engine) Observe(observer func(Firing)) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.observer = observer
}

/*
================
Engine.reportLocked

A mission's end comes before the next one's start: a step that rotates
moves the ended mission to Previous.
================
*/
func (e *Engine) reportLocked(before domain.ServerMissionState) {
	if e.observer == nil {
		return
	}
	known := map[int64]string{}
	for _, m := range []*domain.ServerMissionCycle{before.Previous, before.Mission} {
		if m != nil {
			known[m.Instance] = string(m.Status)
		}
	}
	for _, m := range []*domain.ServerMissionCycle{e.state.Previous, e.state.Mission} {
		if m != nil && known[m.Instance] != string(m.Status) {
			e.observer(Firing{Division: e.deps.Division, Timer: FiringMission, Name: m.Definition, Instance: m.Instance, Outcome: string(m.Status)})
		}
	}
	e.reportEventsLocked(before.Events)
}

/*
================
Engine.reportEventsLocked
================
*/
func (e *Engine) reportEventsLocked(before []domain.ServerEvent) {
	known := map[int64]string{}
	for _, event := range before {
		known[event.Instance] = string(event.Status)
	}
	for _, event := range e.state.Events {
		if known[event.Instance] != string(event.Status) {
			e.observer(Firing{Division: e.deps.Division, Timer: FiringEvent, Name: event.Definition, Instance: event.Instance,
				Outcome: string(event.Status), Reason: event.CancelReason})
		}
	}
}
