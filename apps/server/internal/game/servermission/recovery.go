/*
===========================================================================

recovery.go - the boot step: reset after a disabled period, settle the
downtime

Port-only, custom (SRO_SERVER_MISSIONS). The first step after the engine
opens (owner decisions of 2026-12-11):

  - F6: a record a feature-off boot marked (Enabled false), or none at
    all, is reset whole - mission, progress, events, cooldown, both
    pools - and a fresh mission starts. The instance counters carry on,
    so no instance id is ever reused; the rewards already paid live in
    their own ledgers and are not touched. A restart with the feature on
    all along resets nothing.
  - F4: an event that was running is cancelled for good: its monsters
    did not survive the restart and its remaining waves never run. It
    stays consumed and the mission's cooldown keeps its deadline. A kind
    that lost nothing with the process (EventResumer) goes on instead,
    to the end it already had.
  - An event whose kind is switched off (EventAvailability) is cancelled,
    running or scheduled.
  - An event whose start passed while the server was down is cancelled
    the same way (spec §1).
  - F8: a reminder whose time passed is skipped, never sent late.
  - F5: a mission whose validity ended is failed silently and a new one
    starts with its full validity; missed cycles are not replayed.
  - A mission whose kind is no longer available (MissionAvailability,
    a gameplay switch turned off across the restart) is failed silently
    the same way, with a log line naming why: no event, no cooldown, and
    a new available mission starts until the next day reset, or none
    when no mission is available.

Contributions committed before the stop still count when they were
earned in time.

===========================================================================
*/
package servermission

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
)

/*
================
step.recover
================
*/
func (s *step) recover() {
	if !s.state.Enabled {
		s.reset()
	}
	s.applyOutbox()
	for i := range s.state.Events {
		event := &s.state.Events[i]
		if !event.Terminal() && !s.e.deps.Handlers.eventAvailable(event.Kind) {
			s.cancel(event, CancelRestart, nil)
			continue
		}
		switch event.Status {
		case domain.ServerEventRunning:
			s.recoverRunning(event)
		case domain.ServerEventScheduled:
			s.recoverScheduled(event)
		}
	}
	s.failUnavailable()
	s.settleMission()
}

/*
================
step.recoverRunning
================
*/
func (s *step) recoverRunning(event *domain.ServerEvent) {
	if !s.resume(event) {
		s.cancel(event, CancelRestart, nil)
	}
}

/*
================
step.resume

False when the instance's kind cannot go on (EventResumer).
================
*/
func (s *step) resume(event *domain.ServerEvent) bool {
	handler, ok := s.e.deps.Handlers.Events[event.Kind].(EventResumer)
	if !ok {
		return false
	}
	def, err := eventDefOf(*event)
	if err != nil {
		return false
	}
	run := s.runOf(event, def)
	if !handler.Resume(run) {
		return false
	}
	event.Handler = run.State
	return true
}

/*
================
step.failUnavailable

The boot's F5 for a kind switched off across the restart: the active
mission can no longer progress, so it fails without a notice (no event,
no cooldown) and settleMission draws an available one. A mission whose
target the outbox reached (contributions kept before the stop) is not
failed: its success comes first, and settleMission completes it.
================
*/
func (s *step) failUnavailable() {
	m := s.state.Mission
	if m == nil || m.Status != domain.ServerMissionActive || m.Progress >= m.Target || s.e.deps.Handlers.missionAvailable(m.Kind) {
		return
	}
	fields := log.Fields{"division": s.e.deps.Division, "instance": m.Instance, "mission": m.Definition, "kind": m.Kind}
	// Logged once the failure is kept: a step whose save fails is retried.
	s.effects = append(s.effects, func() {
		log.WithFields(fields).Warn("servermission: the active mission's kind is unavailable after the restart; failed quietly, no event, no cooldown")
	})
	s.fail(false)
}

/*
================
step.recoverScheduled
================
*/
func (s *step) recoverScheduled(event *domain.ServerEvent) {
	if s.now >= event.StartAtMs {
		s.cancel(event, CancelMissedStart, nil)
		return
	}
	for i, reminder := range event.Reminders {
		if reminder.Status == domain.ServerReminderPending && s.now >= event.StartAtMs-reminder.LeadMs {
			event.Reminders[i].Status = domain.ServerReminderSkipped
		}
	}
}

/*
================
step.reset

The F6 reset. Live instances are released through their handlers first.
================
*/
func (s *step) reset() {
	for i := range s.state.Events {
		if !s.state.Events[i].Terminal() {
			s.cancel(&s.state.Events[i], CancelReset, nil)
		}
	}
	s.state = domain.ServerMissionState{
		Enabled:             true,
		Generation:          s.state.Generation + 1,
		Revision:            s.state.Revision,
		NextMissionInstance: s.state.NextMissionInstance,
		NextEventInstance:   s.state.NextEventInstance,
		// Contributions queued before the reset belonged to the old
		// missions: they are dropped with them.
		AppliedSeq: s.e.deps.Store.ServerMissions(s.e.deps.Division).OutboxSeq,
	}
}
