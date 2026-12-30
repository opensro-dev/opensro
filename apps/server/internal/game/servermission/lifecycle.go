/*
===========================================================================

lifecycle.go - the mission cycle and the event instances

Port-only, custom (SRO_SERVER_MISSIONS). The rules (spec §1 with the
owner's F2, F7, F8):

  - a mission is drawn from the mission pool and runs until its target
    is reached or the next day reset (04:00 UTC, the shard's daily
    reset), so a mission started late in the day is shorter;
  - a success draws an event from the event pool (the cycle's snapshot),
    schedules it after its preparation delay and starts the cooldown at
    the success; the next mission starts when the cooldown ends, whatever
    the events are doing;
  - a failure draws no event and starts the next mission at once;
  - an event instance fires its reminders, starts, runs under its
    handler and ends on its own clock; several may be live at once.

Every function here changes the step's working copy only (engine.go).

===========================================================================
*/
package servermission

import (
	"encoding/json"
	"fmt"
	"slices"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
)

const (
	// dayResetHourUTC is the hour (UTC) a mission day starts: every
	// mission ends at the next one. It is the shard's daily reset, the
	// hour Activity Honor's daily caps and the unique kill tokens restart
	// (honor.EarnDayResetHour, nasrun tokenDayResetHour), so one moment
	// opens every day (owner decision 2026-12-13).
	dayResetHourUTC = 4
	msPerHour       = 60 * msPerMinute
	msPerDay        = 24 * msPerHour
	dayResetMs      = dayResetHourUTC * msPerHour
)

// The cancellation reasons an event handler and the status line read.
const (
	CancelGM          = "gm"
	CancelRestart     = "restart"
	CancelMissedStart = "missed-start"
	CancelReset       = "reset"
	CancelStartFailed = "start-failed"
)

/*
================
step.advance

One regular step: the contributions, the mission's deadlines, then
every live event.
================
*/
func (s *step) advance() {
	s.applyOutbox()
	s.settleMission()
	s.advanceEvents()
}

/*
================
step.settleMission

Completes a mission whose target is reached, fails one whose validity
ended, and starts the next mission when none is active and the cooldown
(if any) is over.
================
*/
func (s *step) settleMission() {
	m := s.state.Mission
	if m != nil && m.Status == domain.ServerMissionActive {
		switch {
		case m.Progress >= m.Target:
			s.succeed()
		case s.now >= m.ExpiresAtMs:
			s.fail(!s.boot)
		}
	}
	if s.missionDue() {
		_ = s.startMission("", false)
	}
}

/*
================
step.missionDue

No mission yet, the last one failed, or its cooldown is over.
================
*/
func (s *step) missionDue() bool {
	m := s.state.Mission
	switch {
	case m == nil:
		return true
	case m.Status == domain.ServerMissionFailed, m.Status == domain.ServerMissionReplaced:
		return true
	case m.Status == domain.ServerMissionSucceeded:
		return s.now >= m.CooldownUntilMs
	}
	return false
}

/*
================
step.startMission

Starts a mission: the definition id, or a draw from the pool when id is
empty. The engine's configuration in force becomes the cycle's frozen
snapshot. A forced start (GM) consumes the definition like a draw.
================
*/
func (s *step) startMission(id string, forced bool) error {
	config := s.e.config
	if config == nil {
		return fmt.Errorf("no configuration is loaded (%v)", s.e.configErr)
	}
	if id == "" {
		id = s.draw(&s.state.MissionPool, s.availableMissionIDs(config))
	}
	def, ok := config.mission(id)
	if !ok || def.Disabled {
		return fmt.Errorf("no enabled mission %q", id)
	}
	if !s.e.deps.Handlers.missionAvailable(def.Kind) {
		return fmt.Errorf("mission %q is unavailable: its kind %q is switched off on this shard", id, def.Kind)
	}
	consume(&s.state.MissionPool, id)
	snapshot, err := json.Marshal(config)
	if err != nil {
		return fmt.Errorf("configuration snapshot: %w", err)
	}
	if s.state.Mission != nil {
		s.state.Previous = s.state.Mission
	}
	s.state.NextMissionInstance++
	s.state.Mission = &domain.ServerMissionCycle{
		Instance: s.state.NextMissionInstance, Definition: def.ID, Kind: def.Kind, Status: domain.ServerMissionActive,
		Forced: forced, Target: def.Target, StartedAtMs: s.now,
		ExpiresAtMs: nextDayReset(s.now), Config: snapshot,
	}
	s.notify(CategoryMissionStart, textMissionStart, def.Name, def.Target, spanText(s.state.Mission.ExpiresAtMs-s.now))
	return nil
}

/*
================
nextDayReset

The first day reset strictly after nowMs: a mission started exactly at
the reset runs a full day. Floor division keeps instants before the
epoch's first reset on the right day.
================
*/
func nextDayReset(nowMs int64) int64 {
	day := (nowMs - dayResetMs) / msPerDay
	if (nowMs-dayResetMs)%msPerDay < 0 {
		day--
	}
	return (day+1)*msPerDay + dayResetMs
}

/*
================
step.succeed

Completes the active mission once: the cooldown starts now, an event is
drawn from the cycle's snapshot and scheduled after its preparation.
================
*/
func (s *step) succeed() {
	m := s.state.Mission
	config, err := s.cycleConfig()
	if err != nil {
		s.e.fault(err)
		return
	}
	def, _ := config.mission(m.Definition)
	m.Status = domain.ServerMissionSucceeded
	m.EndedAtMs = s.now
	m.CooldownUntilMs = s.now + int64(config.CooldownMinutes)*msPerMinute
	id := s.draw(&s.state.EventPool, s.availableEventIDs(config))
	event, ok := config.event(id)
	if !ok {
		s.e.fault(fmt.Errorf("mission %d: the snapshot has no available event", m.Instance))
		return
	}
	consume(&s.state.EventPool, id)
	instance, err := s.scheduleEvent(event, config.ReminderMinutes, m.Instance)
	if err != nil {
		s.e.fault(err)
		return
	}
	m.Event = instance.Instance
	s.notify(CategoryMissionSuccess, textMissionSuccess, def.Name, event.Name, spanText(instance.StartAtMs-s.now))
}

/*
================
step.fail

Fails the active mission (quietly at boot: F5). The next mission starts
in the same step (settleMission).
================
*/
func (s *step) fail(announce bool) {
	m := s.state.Mission
	m.Status = domain.ServerMissionFailed
	m.EndedAtMs = s.now
	if !announce {
		return
	}
	name := m.Definition
	if config, err := s.cycleConfig(); err == nil {
		if def, ok := config.mission(m.Definition); ok {
			name = def.Name
		}
	}
	s.notify(CategoryMissionFailed, textMissionFailed, name, m.Progress, m.Target)
}

/*
================
step.scheduleEvent

Creates an event instance after its preparation delay. A reminder whose
lead is not shorter than the preparation could not be sent before the
start, so it is skipped from the outset (F8).
================
*/
func (s *step) scheduleEvent(def EventDef, reminderMinutes []int, mission int64) (domain.ServerEvent, error) {
	snapshot, err := json.Marshal(eventSnapshot{Def: def, ReminderMinutes: reminderMinutes})
	if err != nil {
		return domain.ServerEvent{}, fmt.Errorf("event snapshot: %w", err)
	}
	preparationMs := int64(*def.PreparationMinutes) * msPerMinute
	s.state.NextEventInstance++
	event := domain.ServerEvent{
		Instance: s.state.NextEventInstance, Mission: mission, Definition: def.ID, Kind: def.Kind,
		Status: domain.ServerEventScheduled, CreatedAtMs: s.now, StartAtMs: s.now + preparationMs, Config: snapshot,
	}
	for _, minutes := range reminderMinutes {
		lead := int64(minutes) * msPerMinute
		status := domain.ServerReminderPending
		if lead >= preparationMs {
			status = domain.ServerReminderSkipped
		}
		event.Reminders = append(event.Reminders, domain.ServerEventReminder{LeadMs: lead, Status: status})
	}
	s.state.Events = append(s.state.Events, event)
	return event, nil
}

/*
================
step.advanceEvents

Each live instance in instance order: reminders, start, run.
================
*/
func (s *step) advanceEvents() {
	for i := range s.state.Events {
		event := &s.state.Events[i]
		switch event.Status {
		case domain.ServerEventScheduled:
			s.advanceScheduled(event)
		case domain.ServerEventRunning:
			s.advanceRunning(event)
		}
	}
	s.pruneEvents()
}

/*
================
step.advanceScheduled

Sends the reminder that is due (only the latest one when the step came
late, the earlier ones are stale), and starts the instance at its start
time.
================
*/
func (s *step) advanceScheduled(event *domain.ServerEvent) {
	def, err := eventDefOf(*event)
	if err != nil {
		s.cancel(event, CancelStartFailed, err)
		return
	}
	if s.now >= event.StartAtMs {
		skipPending(event)
		s.start(event, def)
		return
	}
	due := -1
	for i, reminder := range event.Reminders {
		if reminder.Status == domain.ServerReminderPending && s.now >= event.StartAtMs-reminder.LeadMs {
			if due >= 0 {
				event.Reminders[due].Status = domain.ServerReminderSkipped
			}
			due = i
		}
	}
	if due < 0 {
		return
	}
	event.Reminders[due].Status = domain.ServerReminderSent
	s.notify(CategoryEventReminder, textEventReminder, def.Name, spanText(event.StartAtMs-s.now))
}

/*
================
step.start
================
*/
func (s *step) start(event *domain.ServerEvent, def EventDef) {
	handler, ok := s.e.deps.Handlers.Events[event.Kind]
	if !ok {
		s.cancel(event, CancelStartFailed, fmt.Errorf("unknown event kind %q", event.Kind))
		return
	}
	event.Status = domain.ServerEventRunning
	event.StartedAtMs = s.now
	run := s.runOf(event, def)
	if err := handler.Start(run); err != nil {
		s.cancel(event, CancelStartFailed, err)
		return
	}
	event.Handler = run.State
	if !ownsLifecycleNotices(handler) {
		s.notify(CategoryEventStart, textEventStart, def.Name)
	}
}

/*
================
step.advanceRunning
================
*/
func (s *step) advanceRunning(event *domain.ServerEvent) {
	def, err := eventDefOf(*event)
	if err != nil {
		s.cancel(event, CancelStartFailed, err)
		return
	}
	handler, ok := s.e.deps.Handlers.Events[event.Kind]
	if !ok {
		s.cancel(event, CancelStartFailed, fmt.Errorf("unknown event kind %q", event.Kind))
		return
	}
	run := s.runOf(event, def)
	done, err := handler.Advance(run)
	if err != nil {
		s.e.fault(fmt.Errorf("event %d: %w", event.Instance, err))
		return
	}
	event.Handler = run.State
	if !done {
		return
	}
	event.Status = domain.ServerEventFinished
	event.EndedAtMs = s.now
	if !ownsLifecycleNotices(handler) {
		s.notify(CategoryEventEnd, textEventEnd, def.Name)
	}
}

/*
================
step.cancel

Ends a scheduled or running instance for good: it is not returned to its
pool (F9), its handler releases what it holds, and no notice goes out.
================
*/
func (s *step) cancel(event *domain.ServerEvent, reason string, cause error) {
	if cause != nil {
		s.e.fault(fmt.Errorf("event %d cancelled (%s): %w", event.Instance, reason, cause))
	}
	event.Status = domain.ServerEventCancelled
	event.CancelReason = reason
	event.EndedAtMs = s.now
	skipPending(event)
	handler, ok := s.e.deps.Handlers.Events[event.Kind]
	if !ok {
		return
	}
	def, _ := eventDefOf(*event)
	run := s.runOf(event, def)
	handler.Cancel(run, reason)
	event.Handler = run.State
}

/*
================
step.runOf
================
*/
func (s *step) runOf(event *domain.ServerEvent, def EventDef) *EventRun {
	return &EventRun{Division: s.e.deps.Division, Instance: event.Instance, Mission: event.Mission, Def: def,
		NowMs: s.now, StartAtMs: event.StartAtMs, StartedAtMs: event.StartedAtMs,
		State: append(json.RawMessage(nil), event.Handler...), step: s}
}

/*
================
step.pruneEvents

Keeps every live instance and the last keptTerminalEvents ended ones.
================
*/
func (s *step) pruneEvents() {
	terminal := 0
	for _, event := range s.state.Events {
		if event.Terminal() {
			terminal++
		}
	}
	if terminal <= keptTerminalEvents {
		return
	}
	drop := terminal - keptTerminalEvents
	kept := s.state.Events[:0]
	for _, event := range s.state.Events {
		if event.Terminal() && drop > 0 {
			drop--
			continue
		}
		kept = append(kept, event)
	}
	s.state.Events = kept
}

/*
================
step.applyOutbox

Applies the contributions queued since the last kept state, in order.
One counts when it was earned for the active mission, of its kind,
before its validity ended, and its key was not counted yet (an empty key
always counts) while the target is not reached. Every entry read is
applied, counted or not.
================
*/
func (s *step) applyOutbox() {
	for _, c := range s.e.deps.Store.ServerMissions(s.e.deps.Division).Outbox {
		if c.Seq <= s.state.AppliedSeq {
			continue
		}
		s.state.AppliedSeq = c.Seq
		m := s.state.Mission
		if m == nil || m.Status != domain.ServerMissionActive || c.Instance != m.Instance || c.Kind != m.Kind || !withinMission(c.AtMs, m.StartedAtMs, m.ExpiresAtMs) {
			continue
		}
		// A reached target takes no more keys: the mission completes in
		// this step, and Counted stays bounded by the target.
		if m.Progress >= m.Target {
			continue
		}
		if c.Key != "" && slices.Contains(m.Counted, c.Key) {
			continue
		}
		if c.Key != "" {
			m.Counted = append(m.Counted, c.Key)
		}
		m.Progress = min(m.Progress+c.Amount, m.Target)
	}
}

/*
================
step.availableMissionIDs

The enabled missions whose kind is available (MissionAvailability): the
draw's candidates.
================
*/
func (s *step) availableMissionIDs(config *Config) []string {
	var ids []string
	for _, id := range config.enabledMissionIDs() {
		if def, _ := config.mission(id); s.e.deps.Handlers.missionAvailable(def.Kind) {
			ids = append(ids, id)
		}
	}
	return ids
}

/*
================
step.availableEventIDs

The enabled events whose kind is available (EventAvailability).
================
*/
func (s *step) availableEventIDs(config *Config) []string {
	var ids []string
	for _, id := range config.enabledEventIDs() {
		if def, _ := config.event(id); s.e.deps.Handlers.eventAvailable(def.Kind) {
			ids = append(ids, id)
		}
	}
	return ids
}

/*
================
step.draw

A random candidate of the pool's round: the enabled ids not drawn since
the last refill. When none is left the round starts over (F2: a repeat
across the refill is allowed). The caller consumes the id.
================
*/
func (s *step) draw(pool *domain.ServerMissionPool, enabled []string) string {
	// Nothing to draw (every mission unavailable): the round is kept as it
	// is, so an idle engine saves nothing and waits.
	if len(enabled) == 0 {
		return ""
	}
	var candidates []string
	for _, id := range enabled {
		if !slices.Contains(pool.Consumed, id) {
			candidates = append(candidates, id)
		}
	}
	if len(candidates) == 0 {
		pool.Consumed = nil
		candidates = enabled
	}
	return candidates[s.e.deps.Random(len(candidates))]
}

/*
================
consume
================
*/
func consume(pool *domain.ServerMissionPool, id string) {
	if !slices.Contains(pool.Consumed, id) {
		pool.Consumed = append(pool.Consumed, id)
	}
}

/*
================
skipPending
================
*/
func skipPending(event *domain.ServerEvent) {
	for i := range event.Reminders {
		if event.Reminders[i].Status == domain.ServerReminderPending {
			event.Reminders[i].Status = domain.ServerReminderSkipped
		}
	}
}

/*
================
eventDefOf

The instance's frozen definition.
================
*/
func eventDefOf(event domain.ServerEvent) (EventDef, error) {
	var snapshot eventSnapshot
	if err := json.Unmarshal(event.Config, &snapshot); err != nil {
		return EventDef{}, fmt.Errorf("event %d: definition snapshot: %w", event.Instance, err)
	}
	return snapshot.Def, nil
}

/*
================
Engine.fault

A rule that could not run (a broken snapshot, a handler error): logged,
kept for the status line. Called inside a step, under e.mu.
================
*/
func (e *Engine) fault(err error) {
	if err.Error() != e.lastRuleFault {
		log.WithError(err).WithField("division", e.deps.Division).Error("servermission: a rule could not run")
	}
	e.lastRuleFault = err.Error()
}
