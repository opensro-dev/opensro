/*
===========================================================================

engine.go - the Server Mission Engine of one division

Port-only, custom (SRO_SERVER_MISSIONS); the native game has no such
engine. One Engine runs one division (the owner's F1): one mission at a
time, its 4-hour cooldown from the success, and any number of event
instances, each on its own clock (F7).

Every change goes through a step: the step works on a copy of the state,
collects the notices and effects the change calls for, and saves the
copy (store.SaveServerMissionState, commit-or-revert). Only a kept copy
is adopted, and only then are the notices sent and the effects run; a
failed save drops the step whole and the next tick computes it again.
So a notice or an effect never goes out for a state the disk does not
hold, and a retried step never repeats one.

The tick drives everything (Tick, from a simulation hook). GM commands
are queued and applied by the tick too (gm.go), so the state has one
writer. The mutex lets the GM status line and the producers' Objective
read it from other goroutines.

The first step after the engine opens is the boot step (recovery.go): it
resets a record a feature-off boot marked (F6), then settles what the
downtime left behind, quietly (F4, F5, F8).

===========================================================================
*/
package servermission

import (
	"encoding/json"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
)

const (
	// stepIntervalMs paces the engine: a deadline is met within a second
	// (the spec's 1 s synchronisation grain), and between steps a tick
	// is one comparison.
	stepIntervalMs = 1000
	// keptTerminalEvents is how many ended event instances the state
	// keeps for the status line and the panel's last result.
	keptTerminalEvents = 8
)

/*
================
Store

The persistence the engine needs: the division's record, and a
commit-or-revert save of its state (data/store).
================
*/
type Store interface {
	ServerMissions(division string) domain.ServerMissionPlane
	SaveServerMissionState(division string, state domain.ServerMissionState) error
}

/*
================
Deps

LoadConfig reads and parses the operator file (boot and /mission
reload). Random returns a value in [0, n). Notify takes the notices of a
kept step; Publish the client sync of a kept step that changed the state
(view.go).
================
*/
type Deps struct {
	Division   string
	Store      Store
	Handlers   Handlers
	LoadConfig func() (*Config, error)
	Random     func(n int) int
	Notify     func(Notice)
	Publish    func(Sync)
}

/*
================
Engine
================
*/
type Engine struct {
	deps Deps

	mu        sync.Mutex
	state     domain.ServerMissionState
	config    *Config
	configErr error
	booted    bool
	lastStep  int64
	// lastFault and lastRuleFault are the last save failure and the last
	// rule failure, logged once each and shown by the status line.
	lastFault     string
	lastRuleFault string

	commands  chan *command
	replyWait time.Duration
	objective atomic.Pointer[Objective]
	// generation mirrors the kept state's Generation for producers,
	// which read it inside a store door (no engine lock there).
	generation atomic.Int64
	// observer hears what each kept step settled (firing.go).
	observer func(Firing)
}

/*
================
step

One change in progress: the working copy, what it emits once kept, and
whether it is the quiet boot step.
================
*/
type step struct {
	e       *Engine
	now     int64
	state   domain.ServerMissionState
	notices []Notice
	effects []func()
	boot    bool
}

/*
================
Open

Reads the division's record and the operator file. A file that does not
load leaves the engine without a configuration: the running cycle and
events go on from their snapshots, and no new cycle starts until a
reload loads one. Nothing is written before the first tick.
================
*/
func Open(deps Deps) *Engine {
	e := &Engine{deps: deps, commands: make(chan *command, gmCommandQueue), replyWait: gmReplyWait}
	e.state = deps.Store.ServerMissions(deps.Division).State
	e.config, e.configErr = deps.LoadConfig()
	if e.configErr != nil {
		log.WithError(e.configErr).WithField("division", deps.Division).Error("servermission: the file does not load; no new mission starts until /mission reload loads one")
	}
	e.publishObjectiveLocked()
	return e
}

/*
================
Engine.Configured

Only a validated file can start a new mission. The guide follows a
successful reload even when the file was missing at boot.
================
*/
func (e *Engine) Configured() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.config != nil && e.configErr == nil
}

/*
================
Engine.Tick

The simulation hook's call: the queued GM commands at every call, a step
once a second.
================
*/
func (e *Engine) Tick(nowMs int64) {
	e.drainCommands(nowMs)
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.booted && nowMs-e.lastStep < stepIntervalMs {
		return
	}
	e.lastStep = nowMs
	s := e.beginLocked(nowMs)
	if !e.booted {
		s.boot = true
		s.recover()
	} else {
		s.advance()
	}
	if e.commitLocked(s) && s.boot {
		e.booted = true
	}
}

/*
================
Engine.Objective

The active mission for producers; nil when none is active.
================
*/
func (e *Engine) Objective() *Objective {
	return e.objective.Load()
}

/*
================
Engine.Generation

The generation producers stamp their own records with: the kept
state's, or the one its pending boot reset will reach (the first enabled
boot, and one after a disabled boot, F6). It moves only at that reset,
so a record stamped with it can tell state left from before a reset.
================
*/
func (e *Engine) Generation() int64 {
	return e.generation.Load()
}

/*
================
Engine.beginLocked
================
*/
func (e *Engine) beginLocked(nowMs int64) *step {
	return &step{e: e, now: nowMs, state: domain.CloneServerMissionState(e.state)}
}

/*
================
Engine.commitLocked

Saves the step's copy when it differs from the kept state, adopts it,
then sends its notices and runs its effects. False when the save failed:
the step is dropped whole.
================
*/
func (e *Engine) commitLocked(s *step) bool {
	if !e.changed(s) {
		e.emitLocked(s)
		return true
	}
	s.state.Revision++
	if err := e.deps.Store.SaveServerMissionState(e.deps.Division, s.state); err != nil {
		fault := err.Error()
		if fault != e.lastFault {
			log.WithError(err).WithField("division", e.deps.Division).Error("servermission: the state was not kept; the step is retried")
		}
		e.lastFault = fault
		return false
	}
	e.lastFault = ""
	before := e.state
	e.state = s.state
	e.publishObjectiveLocked()
	e.publishLocked(before, s.now)
	e.reportLocked(before)
	e.emitLocked(s)
	return true
}

/*
================
Engine.changed

Whether the step changed the state (its JSON differs). A step that only
read keeps the revision where it is.
================
*/
func (e *Engine) changed(s *step) bool {
	before, errBefore := json.Marshal(e.state)
	after, errAfter := json.Marshal(s.state)
	return errBefore != nil || errAfter != nil || string(before) != string(after)
}

/*
================
Engine.emitLocked
================
*/
func (e *Engine) emitLocked(s *step) {
	for _, notice := range s.notices {
		if e.deps.Notify != nil {
			e.deps.Notify(notice)
		}
	}
	for _, effect := range s.effects {
		effect()
	}
}

/*
================
Engine.publishObjectiveLocked
================
*/
func (e *Engine) publishObjectiveLocked() {
	// A division never run, or marked by a disabled boot, is reset by
	// its boot step (step.recover, F6), which moves the generation by
	// one. Producers read that generation from Open on, so a run loaded
	// before the first tick is not left behind by the reset.
	generation := e.state.Generation
	if !e.state.Enabled {
		generation++
	}
	e.generation.Store(generation)
	m := e.state.Mission
	if m == nil || m.Status != domain.ServerMissionActive || !e.state.Enabled {
		e.objective.Store(nil)
		return
	}
	objective := &Objective{Instance: m.Instance, Kind: m.Kind, Definition: m.Definition, Target: m.Target, StartedAtMs: m.StartedAtMs, ExpiresAtMs: m.ExpiresAtMs}
	var snapshot Config
	if err := json.Unmarshal(m.Config, &snapshot); err == nil {
		if def, ok := snapshot.mission(m.Definition); ok {
			objective.Params = def.Params
		}
	}
	e.objective.Store(objective)
}

/*
================
step.cycleConfig

The configuration snapshot the current cycle was started with.
================
*/
func (s *step) cycleConfig() (*Config, error) {
	m := s.state.Mission
	if m == nil {
		return nil, fmt.Errorf("no mission cycle")
	}
	var config Config
	if err := json.Unmarshal(m.Config, &config); err != nil {
		return nil, fmt.Errorf("mission %d: configuration snapshot: %w", m.Instance, err)
	}
	return &config, nil
}
