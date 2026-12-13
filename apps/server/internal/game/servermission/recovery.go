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
    stays consumed and the mission's cooldown keeps its deadline.
  - An event whose start passed while the server was down is cancelled
    the same way (spec §1).
  - F8: a reminder whose time passed is skipped, never sent late.
  - F5: a mission whose validity ended is failed silently and a new one
    starts with its full validity; missed cycles are not replayed.

Contributions committed before the stop still count when they were
earned in time.

===========================================================================
*/
package servermission

import "opensro.online/server/internal/domain"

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
		switch event.Status {
		case domain.ServerEventRunning:
			s.cancel(event, CancelRestart, nil)
		case domain.ServerEventScheduled:
			s.recoverScheduled(event)
		}
	}
	s.settleMission()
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
