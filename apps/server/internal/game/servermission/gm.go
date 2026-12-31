/*
===========================================================================

gm.go - /mission, the engine's GM console

Port-only, custom (SRO_SERVER_MISSIONS). The owner's F9 commands:

	/mission status                    the division's engine, one reply
	/mission start <id>                start that mission; an active one is
	                                   replaced (cancelled, no event)
	/mission complete                  complete the active mission
	/mission fail                      fail the active mission
	/mission progress <value>          add value to the active mission's progress
	/mission skipcooldown              end the cooldown: the next mission starts
	/mission reload                    read the file again (next cycle)
	/mission cancel <eventInstanceId>  cancel a scheduled or running event

There is no command that starts an event: an event is unlocked only by a
mission's success, forced or not. Every forced transition runs the same
code as the natural one: a forced start consumes its pool entry, a forced
completion draws and consumes an event, a failure draws none, and a
cancelled event is not returned to its pool. /mission progress bypasses
the objective's deduplication (it adds no key) and completes the mission
through the normal transition.

The GM lane's goroutine queues a command and waits for the tick to apply
it, so the state keeps one writer; status is read directly. A command
the tick has not taken when the wait ends is withdrawn, never applied
late. The lane (gmcommand) has checked the GM grant and logs the reply.

===========================================================================
*/
package servermission

import (
	"fmt"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"opensro.online/server/internal/domain"
)

const (
	// gmCommandQueue bounds the commands waiting for the tick.
	gmCommandQueue = 8
	// gmReplyWait bounds the lane's wait for the tick (100 ms ticks).
	gmReplyWait = 5 * time.Second
	// The command's hand-off states.
	commandPending   = 0
	commandTaken     = 1
	commandWithdrawn = 2
	// maxGMProgress bounds one /mission progress.
	maxGMProgress = maxTarget
	gmUsage       = "usage: /mission status|start <id>|complete|fail|progress <value>|skipcooldown|reload|cancel <eventInstanceId>"
)

/*
================
command
================
*/
type command struct {
	words []string
	state atomic.Int32
	reply chan commandReply
}

type commandReply struct {
	text string
	ok   bool
}

/*
================
Engine.GM

The lane's entry: the GM's text, the line to show and whether it acted.
================
*/
func (e *Engine) GM(text string) (string, bool) {
	words := strings.Fields(strings.ToLower(text))
	if len(words) == 0 || words[0] == "status" && len(words) == 1 {
		return e.Status(), true
	}
	c := &command{words: words, reply: make(chan commandReply, 1)}
	select {
	case e.commands <- c:
	default:
		return "server missions are busy; try again", false
	}
	timer := time.NewTimer(e.replyWait)
	defer timer.Stop()
	select {
	case r := <-c.reply:
		return r.text, r.ok
	case <-timer.C:
	}
	if c.state.CompareAndSwap(commandPending, commandWithdrawn) {
		return "the engine did not answer; nothing was done", false
	}
	r := <-c.reply
	return r.text, r.ok
}

/*
================
Engine.drainCommands

The tick's half: applies every queued command the lane still waits for.
================
*/
func (e *Engine) drainCommands(nowMs int64) {
	for {
		select {
		case c := <-e.commands:
			if !c.state.CompareAndSwap(commandPending, commandTaken) {
				continue
			}
			text, ok := e.applyCommand(c.words, nowMs)
			c.reply <- commandReply{text: text, ok: ok}
		default:
			return
		}
	}
}

/*
================
Engine.applyCommand

One command as one step: refused when it does not apply, kept or not
at all.
================
*/
func (e *Engine) applyCommand(words []string, nowMs int64) (string, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(words) == 0 {
		return gmUsage, false
	}
	if words[0] == "reload" && len(words) == 1 {
		return e.reloadLocked()
	}
	if !e.booted {
		return "server missions are starting; try again", false
	}
	s := e.beginLocked(nowMs)
	text, err := s.command(words)
	if err != nil {
		return err.Error(), false
	}
	if !e.commitLocked(s) {
		return "the state could not be saved; nothing was done", false
	}
	return text, true
}

/*
================
step.command
================
*/
func (s *step) command(words []string) (string, error) {
	switch {
	case words[0] == "start" && len(words) == 2:
		return s.gmStart(words[1])
	case words[0] == "complete" && len(words) == 1:
		return s.gmComplete()
	case words[0] == "fail" && len(words) == 1:
		return s.gmFail()
	case words[0] == "progress" && len(words) == 2:
		return s.gmProgress(words[1])
	case words[0] == "skipcooldown" && len(words) == 1:
		return s.gmSkipCooldown()
	case words[0] == "cancel" && len(words) == 2:
		return s.gmCancel(words[1])
	}
	return "", fmt.Errorf("%s", gmUsage)
}

/*
================
step.activeMission
================
*/
func (s *step) activeMission() (*domain.ServerMissionCycle, error) {
	m := s.state.Mission
	if m == nil || m.Status != domain.ServerMissionActive {
		return nil, fmt.Errorf("no mission is active")
	}
	return m, nil
}

/*
================
step.gmStart

An active mission is replaced: it ends as replaced, unlocks no event and
starts no cooldown, and its late contributions no longer count (they
name its instance). During a cooldown the next cycle starts early.
Scheduled and running events go on either way. The lane logs the reply,
which names the replaced mission (the GM audit).
================
*/
func (s *step) gmStart(id string) (string, error) {
	replaced := ""
	if m, err := s.activeMission(); err == nil {
		m.Status = domain.ServerMissionReplaced
		m.EndedAtMs = s.now
		replaced = fmt.Sprintf("; mission %d (%s) replaced at %d/%d", m.Instance, m.Definition, m.Progress, m.Target)
	}
	if err := s.startMission(id, true); err != nil {
		return "", err
	}
	return fmt.Sprintf("mission %d (%s) started%s", s.state.Mission.Instance, id, replaced), nil
}

/*
================
step.gmComplete
================
*/
func (s *step) gmComplete() (string, error) {
	m, err := s.activeMission()
	if err != nil {
		return "", err
	}
	s.succeed()
	if m.Status != domain.ServerMissionSucceeded {
		return "", fmt.Errorf("mission %d could not complete (see the log)", m.Instance)
	}
	return fmt.Sprintf("mission %d completed; %s", m.Instance, unlockedText(m.Event)), nil
}

/*
================
unlockedText

What a success unlocked: nothing (0) when no event was available.
================
*/
func unlockedText(event int64) string {
	if event == 0 {
		return "no event is available, so none was scheduled"
	}
	return fmt.Sprintf("event instance %d scheduled", event)
}

/*
================
step.gmFail
================
*/
func (s *step) gmFail() (string, error) {
	m, err := s.activeMission()
	if err != nil {
		return "", err
	}
	s.fail(true)
	s.settleMission()
	return fmt.Sprintf("mission %d failed; %s", m.Instance, s.nextMissionText()), nil
}

/*
================
step.gmProgress
================
*/
func (s *step) gmProgress(word string) (string, error) {
	m, err := s.activeMission()
	if err != nil {
		return "", err
	}
	value, err := strconv.ParseInt(word, 10, 64)
	if err != nil || value < 1 || value > maxGMProgress {
		return "", fmt.Errorf("progress must be 1..%d", maxGMProgress)
	}
	m.Progress = min(m.Progress+value, m.Target)
	s.settleMission()
	if m.Status == domain.ServerMissionSucceeded {
		return fmt.Sprintf("mission %d reached %d/%d and completed; %s", m.Instance, m.Progress, m.Target, unlockedText(m.Event)), nil
	}
	return fmt.Sprintf("mission %d: %d/%d", m.Instance, m.Progress, m.Target), nil
}

/*
================
step.gmSkipCooldown
================
*/
func (s *step) gmSkipCooldown() (string, error) {
	m := s.state.Mission
	if m == nil || m.Status != domain.ServerMissionSucceeded || s.now >= m.CooldownUntilMs {
		return "", fmt.Errorf("no cooldown is running")
	}
	m.CooldownUntilMs = s.now
	s.settleMission()
	return "cooldown ended; " + s.nextMissionText(), nil
}

/*
================
step.gmCancel
================
*/
func (s *step) gmCancel(word string) (string, error) {
	instance, err := strconv.ParseInt(word, 10, 64)
	if err != nil {
		return "", fmt.Errorf("cancel needs an event instance id")
	}
	for i := range s.state.Events {
		event := &s.state.Events[i]
		if event.Instance != instance {
			continue
		}
		if event.Terminal() {
			return "", fmt.Errorf("event instance %d has already %s", instance, event.Status)
		}
		s.cancel(event, CancelGM, nil)
		return fmt.Sprintf("event instance %d (%s) cancelled", instance, event.Definition), nil
	}
	return "", fmt.Errorf("no event instance %d", instance)
}

/*
================
step.nextMissionText
================
*/
func (s *step) nextMissionText() string {
	if m := s.state.Mission; m != nil && m.Status == domain.ServerMissionActive {
		return fmt.Sprintf("mission %d (%s) started", m.Instance, m.Definition)
	}
	return "no mission could start (no configuration loaded)"
}

/*
================
Engine.reloadLocked

F3: a file that loads becomes the configuration for the next cycle; one
that does not changes nothing.
================
*/
func (e *Engine) reloadLocked() (string, bool) {
	config, err := e.deps.LoadConfig()
	if err != nil {
		return "reload refused, the configuration in force is kept: " + err.Error(), false
	}
	e.config, e.configErr = config, nil
	return fmt.Sprintf("reloaded: %d missions, %d events; they apply from the next mission", len(config.Missions), len(config.Events)), true
}

/*
================
Engine.Status

The division's engine in one reply.
================
*/
func (e *Engine) Status() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	var b strings.Builder
	nowMs := e.lastStep
	fmt.Fprintf(&b, "generation %d, revision %d", e.state.Generation, e.state.Revision)
	if m := e.state.Mission; m != nil {
		fmt.Fprintf(&b, "; mission %d %s %s %d/%d", m.Instance, m.Definition, m.Status, m.Progress, m.Target)
		switch m.Status {
		case domain.ServerMissionActive:
			fmt.Fprintf(&b, " ends in %s", spanText(max(m.ExpiresAtMs-nowMs, 0)))
		case domain.ServerMissionSucceeded:
			fmt.Fprintf(&b, " next in %s", spanText(max(m.CooldownUntilMs-nowMs, 0)))
		}
	}
	for _, event := range e.state.Events {
		if event.Terminal() {
			continue
		}
		fmt.Fprintf(&b, "; event %d %s %s", event.Instance, event.Definition, event.Status)
		if event.Status == domain.ServerEventScheduled {
			fmt.Fprintf(&b, " in %s", spanText(max(event.StartAtMs-nowMs, 0)))
		}
	}
	if e.configErr != nil {
		b.WriteString("; file error: " + e.configErr.Error())
	}
	if e.lastFault != "" {
		b.WriteString("; save failing: " + e.lastFault)
	}
	if e.lastRuleFault != "" {
		b.WriteString("; last fault: " + e.lastRuleFault)
	}
	return b.String()
}
