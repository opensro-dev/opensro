/*
===========================================================================

harness_test.go - the engine's test harness: a memory store with the
data store's save rules, a fixed-seed draw, a notice recorder

===========================================================================
*/
package servermission

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	testDivision = "test-division"
	// t0 is the harness's first tick (2025-12-11 04:00 UTC), a day
	// reset: a mission started at t0 ends a day later.
	t0 = int64(1_765_425_600_000)
	// msHour is an hour in ms.
	msHour = 60 * msPerMinute
)

/*
================
memoryStore

store.SaveServerMissionState's rules: commit-or-revert, applied outbox
entries dropped, the outbox sequence never going back.
================
*/
type memoryStore struct {
	mu     sync.Mutex
	planes map[string]domain.ServerMissionPlane
	fail   error
	saves  int
}

func newMemoryStore() *memoryStore {
	return &memoryStore{planes: map[string]domain.ServerMissionPlane{}}
}

func (m *memoryStore) ServerMissions(division string) domain.ServerMissionPlane {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := m.planes[division]
	return domain.ServerMissionPlane{State: domain.CloneServerMissionState(kept.State),
		Outbox: append([]domain.ServerMissionContribution(nil), kept.Outbox...), OutboxSeq: kept.OutboxSeq}
}

func (m *memoryStore) SaveServerMissionState(division string, state domain.ServerMissionState) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail != nil {
		return m.fail
	}
	plane := m.planes[division]
	if state.AppliedSeq > plane.OutboxSeq {
		return errors.New("applied sequence ahead of the outbox")
	}
	var outbox []domain.ServerMissionContribution
	for _, c := range plane.Outbox {
		if c.Seq > state.AppliedSeq {
			outbox = append(outbox, c)
		}
	}
	m.planes[division] = domain.ServerMissionPlane{State: domain.CloneServerMissionState(state), Outbox: outbox, OutboxSeq: plane.OutboxSeq}
	m.saves++
	return nil
}

func (m *memoryStore) append(c domain.ServerMissionContribution) {
	m.mu.Lock()
	defer m.mu.Unlock()
	plane := m.planes[testDivision]
	plane.OutboxSeq++
	c.Seq = plane.OutboxSeq
	plane.Outbox = append(plane.Outbox, c)
	m.planes[testDivision] = plane
}

func (m *memoryStore) markDisabled() {
	m.mu.Lock()
	defer m.mu.Unlock()
	plane := m.planes[testDivision]
	plane.State.Enabled = false
	m.planes[testDivision] = plane
}

/*
================
harness
================
*/
type harness struct {
	t       *testing.T
	store   *memoryStore
	config  string
	notices []Notice
	syncs   []Sync
	cancels []string
	engine  *Engine
	// adjust, when set, changes the registry before each open (a kind
	// switched on or off across a restart).
	adjust func(Handlers)
}

// testConfig is one test-counter mission (target 3, 24 h) and one
// test-timer event (10 min preparation, 60 min long): the nominal
// scenario's shape with single-entry pools.
const testConfig = `{
	"missions": [{"id": "m1", "kind": "test-counter", "name": "Alchemy Challenge", "target": 3}],
	"events": [{"id": "e1", "kind": "test-timer", "name": "Enraged Unique Hunt", "params": {"durationSeconds": 3600}}]
}`

func newHarness(t *testing.T, config string) *harness {
	t.Helper()
	h := &harness{t: t, store: newMemoryStore(), config: config}
	h.open()
	return h
}

/*
================
harness.open

Opens a fresh engine on the harness's store: a server start.
================
*/
func (h *harness) open() {
	handlers := TestKinds()
	handlers.Events[KindTestTimer] = recordingTimer{h: h}
	if h.adjust != nil {
		h.adjust(handlers)
	}
	draws := 0
	h.engine = Open(Deps{
		Division: testDivision, Store: h.store, Handlers: handlers,
		LoadConfig: func() (*Config, error) { return ParseConfig([]byte(h.config), handlers) },
		// A fixed sequence: the draw is reproducible.
		Random:  func(n int) int { draws++; return draws % n },
		Notify:  func(n Notice) { h.notices = append(h.notices, n) },
		Publish: func(s Sync) { h.syncs = append(h.syncs, s) },
	})
}

/*
================
harness.tick

One step at the time (the pacing is bypassed by stepping a second on).
================
*/
func (h *harness) tick(nowMs int64) {
	h.engine.Tick(nowMs)
}

func (h *harness) contribute(instance int64, key string, atMs int64) {
	h.store.append(domain.ServerMissionContribution{Instance: instance, Kind: KindTestCounter, Key: key, Amount: 1, AtMs: atMs})
}

func (h *harness) state() domain.ServerMissionState {
	return h.store.ServerMissions(testDivision).State
}

func (h *harness) mission() *domain.ServerMissionCycle {
	h.t.Helper()
	m := h.state().Mission
	if m == nil {
		h.t.Fatal("no mission cycle")
	}
	return m
}

/*
================
harness.takeNotices

The notices since the last call, as "category:text" lines.
================
*/
func (h *harness) takeNotices() []string {
	var out []string
	for _, n := range h.notices {
		out = append(out, fmt.Sprintf("%d:%s", n.Category, n.Text))
	}
	h.notices = nil
	return out
}

func (h *harness) expectNotices(want ...Category) {
	h.t.Helper()
	got := h.takeNotices()
	if len(got) != len(want) {
		h.t.Fatalf("notices = %q, want categories %v", got, want)
	}
	for i, category := range want {
		if !strings.HasPrefix(got[i], fmt.Sprintf("%d:", category)) {
			h.t.Fatalf("notice %d = %q, want category %d", i, got[i], category)
		}
	}
}

func (h *harness) gm(nowMs int64, text string) (string, bool) {
	return h.engine.applyCommand(strings.Fields(text), nowMs)
}

/*
================
recordingTimer

The test-timer kind, recording each cancellation it is asked for.
================
*/
type recordingTimer struct {
	testTimer
	h *harness
}

func (r recordingTimer) Cancel(run *EventRun, reason string) {
	r.h.cancels = append(r.h.cancels, fmt.Sprintf("%d:%s", run.Instance, reason))
}
