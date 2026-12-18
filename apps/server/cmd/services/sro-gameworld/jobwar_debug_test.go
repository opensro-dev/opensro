package main

import (
	"slices"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

func TestJobWarDebugCombat(t *testing.T) {
	game, ticker := newCaravanBenchPlane(t)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	now := clock.at.UnixMilli()
	war, _, _ := jobWarTestController(t, jobWarTestFiles(t, jobWarTestConfig), t.TempDir(), clock)
	war.debugGame = game
	if msg := jobWarGMSays(t, war, clock, jobWarOpDebug, 0); !strings.Contains(msg, "enabled") {
		t.Fatal(msg)
	}
	b := war.debug
	if b == nil {
		t.Fatal("missing debug cohort")
	}
	if msg := jobWarGMSays(t, war, clock, jobWarOpDebug, 0); !strings.Contains(msg, "Already") || b != war.debug {
		t.Fatal(msg)
	}
	assertDebugPublication(t, b, ticker, now)
	now += 200
	at := simulation.Spawn{RegionID: 0x62aa, X: 500, Z: 500}
	start := time.Now()
	for tick := range 120 {
		at.X += 3
		b.advance(ticker, at, now+int64(tick)*100)
	}
	t.Logf("elapsed=%v casts=%d imbues=%d hits=%d", time.Since(start), b.casts, b.imbues, b.hits)
	for i, c := range b.game.caravanActors {
		if !enterworld.CharacterAlive(c) || game.deps.CharacterByName(game.divisionID, c.Name) != nil || c.Job.Type != caravanJob(b.units[i].Role) {
			t.Fatalf("bad fighter %d", i)
		}
	}
	if b.hits < debugPopulation || b.imbues < debugPopulation || b.casts < debugPopulation {
		t.Fatal("insufficient combat")
	}
	jobWarGMSays(t, war, clock, jobWarOpStop, 0)
	war.tickDebug(ticker, now)
	if war.debug != nil || war.isLive() {
		t.Fatal("stop left combat running")
	}
	clock.at = clock.at.Add(time.Second)
	if msg := jobWarGMSays(t, war, clock, jobWarOpDebug, 0); !strings.Contains(msg, "enabled") || war.run.ID == b.runID || !war.known(b.runID) {
		t.Fatalf("same minute debug lost ledger or was refused: %s", msg)
	}
}

type debugViewer struct {
	emptyCaravanSessionSource
	view               simulation.SessionView
	spawned, despawned int
}

func (v *debugViewer) SnapshotSessionViews() []simulation.SessionView {
	return []simulation.SessionView{v.view}
}
func (v *debugViewer) PushToDivision(string, []simulation.Frame, string) {}
func (v *debugViewer) PushToSession(_ string, frames []simulation.Frame) {
	for _, frame := range frames {
		switch frame.Opcode {
		case wire.OpSingleObjectSpawn:
			v.spawned++
			v.view.PublishedObjects = append(v.view.PublishedObjects, frame.ScopeGID)
			slices.Sort(v.view.PublishedObjects)
		case wire.OpObjectDespawn:
			v.despawned++
		}
	}
}
func assertDebugPublication(t *testing.T, b *jobWarDebug, ticker *simulation.Ticker, now int64) {
	t.Helper()
	at := simulation.Spawn{RegionID: 0x62aa, X: 500, Z: 500}
	v := &debugViewer{view: simulation.SessionView{SessionID: "viewer", DivisionID: b.game.divisionID, WorldInstance: domain.DefaultWorldInstance, World: simulation.WorldState{Spawn: at, SpawnSet: true}}}
	ticker.Source, ticker.Push = v, v
	b.advance(ticker, at, now)
	b.advance(ticker, at, now+100)
	held := map[uint32]bool{v.view.PublishedObjects[0]: true}
	frames := b.game.appendHeldActors(nil, held, b.units[:])
	spawns := 0
	for _, f := range frames {
		if f.Opcode != wire.OpSingleObjectSpawn {
			continue
		}
		if !held[f.ScopeGID] {
			t.Fatal("unobserved fighter leaked into replay")
		}
		spawns++
	}
	if spawns != 1 {
		t.Fatalf("missing held actor in replay: %d", spawns)
	}
	b.hide(ticker)
	b.hide(ticker)
	if v.spawned != debugPopulation || v.despawned != debugPopulation {
		t.Fatalf("spawns=%d despawns=%d", v.spawned, v.despawned)
	}
	ticker.Source = emptyCaravanSessionSource{}
}
