/*
===========================================================================

harness_test.go - Blacksmith's Blessing on a real engine and store

The harness opens a real authority store and one real engine per
division with the Blessing registered over one shared Board, as the
GameWorld boot builds them. The GM lane completes the test mission so
the next Blessing definition (in file order: the draw is pinned to the
first candidate) starts, as on a shard.

===========================================================================
*/
package blacksmithblessing

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/testsupport/wait"
)

const (
	divisionA = "division-a"
	divisionB = "division-b"
	// t0 is the first tick (2026-12-11 00:00 UTC).
	t0 = int64(1_765_411_200_000)
	// gmWait bounds a /mission command's hand-off to the tick.
	gmWait = 5 * time.Second
	// stepMs is the engine's step throttle.
	stepMs = int64(1000)
)

/*
================
blessingDef

One Blessing definition of a harness file.
================
*/
type blessingDef struct {
	prep      int
	minutes   int
	bonus     int
	exp       int
	reminders []int
}

/*
================
faultStore

The real store with its saves refused while fail is set: the engine
then reverts the step.
================
*/
type faultStore struct {
	*store.Store
	fail atomic.Bool
}

/*
================
faultStore.SaveServerMissionState
================
*/
func (s *faultStore) SaveServerMissionState(division string, state domain.ServerMissionState) error {
	if s.fail.Load() {
		return errors.New("injected save failure")
	}
	return s.Store.SaveServerMissionState(division, state)
}

/*
================
harness
================
*/
type harness struct {
	t       *testing.T
	dir     string
	defs    []blessingDef
	store   *faultStore
	board   *Board
	engines map[string]*servermission.Engine
	mu      sync.Mutex
	notices []servermission.Notice
	reports []Summary
}

/*
================
newHarness
================
*/
func newHarness(t *testing.T, defs ...blessingDef) *harness {
	h := &harness{t: t, dir: t.TempDir(), defs: defs}
	h.open()
	return h
}

/*
================
harness.config
================
*/
func (h *harness) config() string {
	var events []string
	for i, def := range h.defs {
		reminders, err := json.Marshal(def.reminders)
		if err != nil {
			h.t.Fatal(err)
		}
		events = append(events, fmt.Sprintf(`{"id": "blessing-%d", "kind": %q, "name": "Blacksmith's Blessing", "preparationMinutes": %d,
			"params": {"durationMinutes": %d, "bonusPercentagePoints": %d, "expBonusPercent": %d, "expirationReminderMinutes": %s}}`,
			i, Kind, def.prep, def.minutes, def.bonus, def.exp, reminders))
	}
	return fmt.Sprintf(`{"cooldownMinutes": 240, "missions": [{"id": "m", "kind": "test-counter", "name": "Test Mission", "target": 1}],
		"events": [%s]}`, strings.Join(events, ","))
}

/*
================
harness.open

The store and one engine per division over a fresh Board (a restart
starts the in-memory board empty, as a process does).
================
*/
func (h *harness) open() {
	h.t.Helper()
	authority, err := store.Open(h.dir, store.Options{})
	if err != nil {
		h.t.Fatal(err)
	}
	h.t.Cleanup(authority.Close)
	h.store = &faultStore{Store: authority}
	h.board = NewBoard()
	h.board.report = h.report
	handlers := servermission.TestKinds()
	handlers.Events[Kind] = Handler{Board: h.board}
	config := h.config()
	h.engines = map[string]*servermission.Engine{}
	for _, division := range []string{divisionA, divisionB} {
		h.engines[division] = servermission.Open(servermission.Deps{
			Division: division, Store: h.store, Handlers: handlers,
			LoadConfig: func() (*servermission.Config, error) { return servermission.ParseConfig([]byte(config), handlers) },
			Random:     func(int) int { return 0 }, Notify: h.notify,
		})
	}
}

/*
================
harness.restart
================
*/
func (h *harness) restart() {
	h.store.Close()
	h.open()
}

/*
================
harness.notify
================
*/
func (h *harness) notify(n servermission.Notice) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.notices = append(h.notices, n)
}

/*
================
harness.report
================
*/
func (h *harness) report(s Summary) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.reports = append(h.reports, s)
}

/*
================
harness.tick
================
*/
func (h *harness) tick(division string, nowMs int64) {
	h.engines[division].Tick(nowMs)
}

/*
================
harness.gm
================
*/
func (h *harness) gm(division, text string, nowMs int64) string {
	h.t.Helper()
	type reply struct {
		text string
		ok   bool
	}
	done := make(chan reply, 1)
	go func() {
		text, ok := h.engines[division].GM(text)
		done <- reply{text, ok}
	}()
	var got reply
	wait.Eventually(h.t, gmWait, "the tick applies the /mission command", func() bool {
		h.engines[division].Tick(nowMs)
		select {
		case got = <-done:
			return true
		default:
			return false
		}
	})
	if !got.ok {
		h.t.Fatalf("/mission %s: %s", text, got.text)
	}
	return got.text
}

/*
================
harness.start

Completes the division's mission at nowMs (ending a cooldown first when
one runs) so the next Blessing starts; returns it as kept. The engine
may start it in the command's own step or the next one.
================
*/
func (h *harness) start(division string, nowMs int64) domain.ServerEvent {
	h.t.Helper()
	h.tick(division, nowMs)
	if m := h.store.ServerMissions(division).State.Mission; m != nil && m.Status == domain.ServerMissionSucceeded {
		h.gm(division, "skipcooldown", nowMs)
	}
	h.gm(division, "complete", nowMs)
	h.tick(division, nowMs+stepMs)
	events := h.events(division)
	last := events[len(events)-1]
	if last.Status != domain.ServerEventRunning || last.Kind != Kind {
		h.t.Fatalf("the Blessing did not start: %+v", last)
	}
	return last
}

/*
================
harness.events
================
*/
func (h *harness) events(division string) []domain.ServerEvent {
	return h.store.ServerMissions(division).State.Events
}

/*
================
harness.event
================
*/
func (h *harness) event(division string, instance int64) domain.ServerEvent {
	h.t.Helper()
	for _, event := range h.events(division) {
		if event.Instance == instance {
			return event
		}
	}
	h.t.Fatalf("no event %d in %s", instance, division)
	return domain.ServerEvent{}
}

/*
================
harness.texts

The event notice texts of division, in order (the test mission's own
lines left out).
================
*/
func (h *harness) texts(division string) []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []string
	for _, n := range h.notices {
		if n.Division == division && n.Category >= servermission.CategoryEventReminder {
			out = append(out, n.Text)
		}
	}
	return out
}

/*
================
harness.countWith
================
*/
func (h *harness) countWith(division, text string) int {
	n := 0
	for _, got := range h.texts(division) {
		if strings.Contains(got, text) {
			n++
		}
	}
	return n
}

/*
================
harness.clearNotices
================
*/
func (h *harness) clearNotices() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.notices = nil
}

/*
================
harness.summaries
================
*/
func (h *harness) summaries() []Summary {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]Summary(nil), h.reports...)
}

/*
================
harness.view

The division's state sync as the client decodes it.
================
*/
func (h *harness) view(division string, nowMs int64) servermission.View {
	h.t.Helper()
	var v servermission.View
	if err := json.Unmarshal(h.engines[division].Snapshot(nowMs), &v); err != nil {
		h.t.Fatal(err)
	}
	return v
}

/*
================
harness.buffs

The buffs of the division's sync, by instance.
================
*/
func (h *harness) buffs(division string, nowMs int64) map[int64]servermission.BuffView {
	out := map[int64]servermission.BuffView{}
	for _, event := range h.view(division, nowMs).Events {
		if event.Buff != nil {
			out[event.Instance] = *event.Buff
		}
	}
	return out
}

/*
================
minutes
================
*/
func minutes(n int) int64 { return int64(n) * msPerMinute }
