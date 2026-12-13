/*
===========================================================================

pvpchampionship_test.go - the pvp-match-completed kind on a real store

A real authority store (synchronous and asynchronous commits) and a
real engine per division with this kind and the test kinds; the duel's
verdict is the observer's call. Covers the definition, the kind's
availability, one point per match, the deduplication across restarts,
the deadline, concurrent verdicts and the single reward at the target.

===========================================================================
*/
package pvpchampionship

import (
	"fmt"
	"strings"
	"sync"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

const (
	divisionA = "division-a"
	divisionB = "division-b"
	// t0 is the first tick (2025-12-11 04:00 UTC), on the day reset: a
	// mission started at t0 lasts dayMs.
	t0    = int64(1_765_425_600_000)
	dayMs = int64(24 * 60 * 60 * 1000)
	// stepMs steps the engine past its one-second pacing.
	stepMs = int64(1000)
	// nominalTarget is the owner's PvP Championship target.
	nominalTarget = 100
	// concurrentMatches is how many verdicts race in the concurrency case.
	concurrentMatches = 32
)

// configWithTarget is PvP Championship with the given target and one
// test-timer event.
func configWithTarget(target int) string {
	return fmt.Sprintf(`{
		"missions": [{"id": "pvp-championship", "kind": "pvp-match-completed", "name": "PvP Championship",
			"description": "Warriors of the Silk Road, prove your strength on the battlefield! Complete ranked PvP matches together to unlock a mysterious server-wide event.",
			"target": %d}],
		"events": [{"id": "e1", "kind": "test-timer", "name": "Short", "params": {"durationSeconds": 600}}]
	}`, target)
}

/*
================
world
================
*/
type world struct {
	t        *testing.T
	dir      string
	async    bool
	queue    bool
	config   string
	store    *store.Store
	engines  map[string]*servermission.Engine
	watchers map[string]*Observer
}

/*
================
newWorld

A world whose engines read config, with the PvP Queue on.
================
*/
func newWorld(t *testing.T, async bool, config string) *world {
	w := &world{t: t, dir: t.TempDir(), async: async, queue: true, config: config}
	w.open()
	return w
}

/*
================
world.open

The store and one engine and observer per division, as a GameWorld boot
builds them.
================
*/
func (w *world) open() {
	w.t.Helper()
	authority, err := store.Open(w.dir, store.Options{AsyncCommit: w.async})
	if err != nil {
		w.t.Fatal(err)
	}
	w.t.Cleanup(authority.Close)
	w.store = authority
	w.engines = map[string]*servermission.Engine{}
	w.watchers = map[string]*Observer{}
	handlers := servermission.TestKinds()
	handlers.Missions[Kind] = Mission{Queue: w.queue}
	draws := 0
	for _, division := range []string{divisionA, divisionB} {
		engine := servermission.Open(servermission.Deps{
			Division: division,
			Store:    authority,
			Handlers: handlers,
			LoadConfig: func() (*servermission.Config, error) {
				return servermission.ParseConfig([]byte(w.config), handlers)
			},
			Random: func(n int) int { draws++; return draws % n },
			Notify: func(servermission.Notice) {},
		})
		w.engines[division] = engine
		w.watchers[division] = &Observer{Division: division, Store: authority, Objectives: engine}
	}
}

/*
================
world.restart

A process restart: the store closes (an asynchronous writer drains) and
everything opens again from disk.
================
*/
func (w *world) restart() {
	w.store.Close()
	w.open()
}

func (w *world) tick(nowMs int64) {
	for _, engine := range w.engines {
		engine.Tick(nowMs)
	}
}

func (w *world) state(division string) domain.ServerMissionState {
	return w.store.ServerMissions(division).State
}

func (w *world) mission(division string) *domain.ServerMissionCycle {
	w.t.Helper()
	m := w.state(division).Mission
	if m == nil {
		w.t.Fatalf("%s has no mission", division)
	}
	return m
}

// verdict is a completed match's verdict in division A.
func (w *world) verdict(key string, atMs int64) {
	w.watchers[divisionA].PvpMatchCompleted(divisionA, key, atMs)
}

// forEachCommitMode runs a case on synchronous and asynchronous commits.
func forEachCommitMode(t *testing.T, run func(t *testing.T, async bool)) {
	for _, async := range []bool{false, true} {
		t.Run(fmt.Sprintf("async=%v", async), func(t *testing.T) { run(t, async) })
	}
}

/*
================
TestValidate

No params, or an empty object; anything else is refused. The target is
the definition's, so another one needs no code.
================
*/
func TestValidate(t *testing.T) {
	handlers := servermission.TestKinds()
	handlers.Missions[Kind] = Mission{Queue: true}
	for _, target := range []int{2, nominalTarget, 250} {
		config, err := servermission.ParseConfig([]byte(configWithTarget(target)), handlers)
		if err != nil || len(config.Missions) != 1 || config.Missions[0].Target != int64(target) {
			t.Fatalf("target %d: %v %+v", target, err, config)
		}
	}
	for params, ok := range map[string]bool{`{}`: true, `null`: true, `{"mode": 1}`: false, `[]`: false} {
		err := Mission{}.Validate(servermission.MissionDef{ID: "pvp", Kind: Kind, Params: []byte(params)})
		if (err == nil) != ok {
			t.Fatalf("params %s: %v, want ok %v", params, err, ok)
		}
	}
}

/*
================
TestAvailableFollowsTheQueue
================
*/
func TestAvailableFollowsTheQueue(t *testing.T) {
	if !(Mission{Queue: true}).Available() || (Mission{}).Available() {
		t.Fatal("availability does not follow the PvP Queue")
	}
}

/*
================
TestQueueOffNeverDraws

With the PvP Queue off the mission is never started, /mission start
refuses it, and a verdict (none can happen) would add nothing.
================
*/
func TestQueueOffNeverDraws(t *testing.T) {
	w := &world{t: t, dir: t.TempDir(), config: configWithTarget(2)}
	w.open()
	w.tick(t0)
	w.tick(t0 + stepMs)
	if m := w.state(divisionA).Mission; m != nil {
		t.Fatalf("mission %+v started with the PvP Queue off", m)
	}
	w.verdict("1/1", t0+stepMs)
	if len(w.store.ServerMissions(divisionA).Outbox) != 0 {
		t.Fatal("a verdict queued a contribution with no mission active")
	}
}

/*
================
TestOneMatchOnePoint

A verdict counts one; the same match settled twice counts once; another
division's verdict and a mismatched division never reach division A.
================
*/
func TestOneMatchOnePoint(t *testing.T) {
	forEachCommitMode(t, func(t *testing.T, async bool) {
		w := newWorld(t, async, configWithTarget(3))
		w.tick(t0)
		w.verdict("100/1", t0+1)
		w.verdict("100/1", t0+2)
		w.watchers[divisionA].PvpMatchCompleted(divisionB, "100/2", t0+3)
		w.watchers[divisionB].PvpMatchCompleted(divisionB, "100/3", t0+3)
		w.tick(t0 + stepMs)
		if m := w.mission(divisionA); m.Progress != 1 {
			t.Fatalf("division A progress %d, want 1", m.Progress)
		}
		if m := w.mission(divisionB); m.Progress != 1 {
			t.Fatalf("division B progress %d, want its own match only", m.Progress)
		}
	})
}

/*
================
TestRestartKeepsTheCountedMatches

A match counted before a restart is not counted again after it; a match
whose id the new boot gives again (another verdict instant) counts.
================
*/
func TestRestartKeepsTheCountedMatches(t *testing.T) {
	forEachCommitMode(t, func(t *testing.T, async bool) {
		w := newWorld(t, async, configWithTarget(5))
		w.tick(t0)
		w.verdict("1000/1", t0+1)
		w.restart()
		w.tick(t0 + stepMs)
		w.verdict("1000/1", t0+stepMs+1)
		w.verdict("2000/1", t0+stepMs+2)
		w.tick(t0 + 2*stepMs)
		m := w.mission(divisionA)
		if m.Instance != 1 || m.Progress != 2 {
			t.Fatalf("after the restart: instance %d progress %d, want 1 and 2", m.Instance, m.Progress)
		}
	})
}

/*
================
TestDeadline

A verdict before the deadline counts, even when the engine applies it
past the deadline; one at the deadline adds nothing, and the next
mission does not take it either.
================
*/
func TestDeadline(t *testing.T) {
	w := newWorld(t, false, configWithTarget(5))
	w.tick(t0)
	deadline := w.mission(divisionA).ExpiresAtMs
	if deadline != t0+dayMs {
		t.Fatalf("deadline %d, want the day reset %d", deadline, t0+dayMs)
	}
	w.verdict("early", deadline-1)
	w.verdict("late", deadline)
	w.tick(deadline)
	state := w.state(divisionA)
	if state.Previous == nil || state.Previous.Instance != 1 || state.Previous.Progress != 1 {
		t.Fatalf("previous %+v, want instance 1 failed at 1", state.Previous)
	}
	if state.Mission == nil || state.Mission.Instance != 2 || state.Mission.Progress != 0 {
		t.Fatalf("mission %+v, want a fresh instance 2", state.Mission)
	}
}

/*
================
TestOtherKindActive

With another kind's mission active, a verdict adds nothing.
================
*/
func TestOtherKindActive(t *testing.T) {
	config := `{
		"missions": [{"id": "m1", "kind": "test-counter", "name": "Counter", "target": 3}],
		"events": [{"id": "e1", "kind": "test-timer", "name": "Short", "params": {"durationSeconds": 600}}]
	}`
	w := newWorld(t, false, config)
	w.tick(t0)
	w.verdict("1/1", t0+1)
	if len(w.store.ServerMissions(divisionA).Outbox) != 0 {
		t.Fatal("a verdict counted for a test-counter mission")
	}
}

/*
================
TestConcurrentVerdicts

Verdicts racing in from several goroutines, each match settled twice:
every distinct match counts once.
================
*/
func TestConcurrentVerdicts(t *testing.T) {
	forEachCommitMode(t, func(t *testing.T, async bool) {
		w := newWorld(t, async, configWithTarget(nominalTarget))
		w.tick(t0)
		var group sync.WaitGroup
		for i := 0; i < concurrentMatches; i++ {
			for range 2 {
				group.Add(1)
				go func(i int) {
					defer group.Done()
					w.verdict(fmt.Sprintf("%d/%d", t0+int64(i), i+1), t0+1)
				}(i)
			}
		}
		group.Wait()
		w.tick(t0 + stepMs)
		if m := w.mission(divisionA); m.Progress != concurrentMatches {
			t.Fatalf("progress %d, want %d", m.Progress, concurrentMatches)
		}
	})
}

/*
================
TestNominalTargetUnlocksOneEvent

The owner's 100 matches complete the mission once and draw one event;
the 101st match adds nothing and draws no second one.
================
*/
func TestNominalTargetUnlocksOneEvent(t *testing.T) {
	w := newWorld(t, false, configWithTarget(nominalTarget))
	w.tick(t0)
	for i := 1; i <= nominalTarget; i++ {
		w.verdict(fmt.Sprintf("%d/%d", t0+int64(i), i), t0+int64(i))
	}
	w.tick(t0 + stepMs)
	m := w.mission(divisionA)
	if m.Status != domain.ServerMissionSucceeded || m.Progress != nominalTarget || m.Event == 0 {
		t.Fatalf("mission %+v, want succeeded at %d with an event", m, nominalTarget)
	}
	w.verdict("extra/1", t0+stepMs+1)
	w.tick(t0 + 2*stepMs)
	state := w.state(divisionA)
	if len(state.Events) != 1 || state.Mission.Progress != nominalTarget {
		t.Fatalf("events %d progress %d, want one event and %d", len(state.Events), state.Mission.Progress, nominalTarget)
	}
}

/*
================
TestQueueSwitchedOffAcrossARestart

An active PvP Championship whose PvP Queue is off at the next boot fails
quietly, unlocks nothing and no mission takes its place (it is the only
one).
================
*/
func TestQueueSwitchedOffAcrossARestart(t *testing.T) {
	w := newWorld(t, false, configWithTarget(5))
	w.tick(t0)
	w.verdict("1/1", t0+1)
	w.tick(t0 + stepMs)
	w.queue = false
	w.restart()
	w.tick(t0 + 2*stepMs)
	m := w.mission(divisionA)
	if m.Status != domain.ServerMissionFailed || m.Event != 0 || m.CooldownUntilMs != 0 || len(w.state(divisionA).Events) != 0 {
		t.Fatalf("mission %+v, want failed without event or cooldown", m)
	}
	if !strings.HasPrefix(m.Definition, "pvp-") {
		t.Fatalf("mission %+v, want the PvP mission", m)
	}
}

/*
================
TestQueueOffAfterTheLastMatchSucceeds

99/100, the 100th match's contribution kept before the stop, the PvP
Queue off at the next boot: the mission succeeds and unlocks one event,
it is not abandoned.
================
*/
func TestQueueOffAfterTheLastMatchSucceeds(t *testing.T) {
	forEachCommitMode(t, func(t *testing.T, async bool) {
		w := newWorld(t, async, configWithTarget(nominalTarget))
		w.tick(t0)
		for i := 1; i < nominalTarget; i++ {
			w.verdict(fmt.Sprintf("%d/%d", t0+int64(i), i), t0+int64(i))
		}
		w.tick(t0 + stepMs)
		if m := w.mission(divisionA); m.Progress != nominalTarget-1 {
			t.Fatalf("progress %d before the stop, want %d", m.Progress, nominalTarget-1)
		}
		w.verdict("last/100", t0+stepMs+1)
		w.queue = false
		w.restart()
		w.tick(t0 + 2*stepMs)
		m := w.mission(divisionA)
		if m.Instance != 1 || m.Status != domain.ServerMissionSucceeded || m.Progress != nominalTarget || m.Event == 0 {
			t.Fatalf("mission %+v, want instance 1 succeeded at %d with an event", m, nominalTarget)
		}
		if events := w.state(divisionA).Events; len(events) != 1 {
			t.Fatalf("events %+v, want one", events)
		}
	})
}

// A verdict can be timestamped immediately before the mission owner
// publishes a new objective, and observed immediately afterwards.
func TestVerdictMustBelongToCurrentWindow(t *testing.T) {
	w := newWorld(t, false, configWithTarget(5))
	w.tick(t0)
	deadline := w.mission(divisionA).ExpiresAtMs
	w.tick(deadline)
	w.verdict("stale", deadline-1)
	w.verdict("opening", deadline)
	if out := w.store.ServerMissions(divisionA).Outbox; len(out) != 1 || out[0].Key != "opening" {
		t.Fatalf("outbox %+v", out)
	}
	_, err := w.store.AppendServerMissionContribution(divisionA, domain.ServerMissionContribution{Instance: w.mission(divisionA).Instance, Kind: Kind, Key: "recovered", AtMs: deadline - 1, Amount: 1})
	if err != nil {
		t.Fatal(err)
	}
	w.tick(deadline + stepMs)
	m := w.mission(divisionA)
	if m.Progress != 1 || len(m.Counted) != 1 || m.Counted[0] != "opening" {
		t.Fatalf("new mission counted %v, want only opening", m.Counted)
	}
}
