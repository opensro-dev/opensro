/*
===========================================================================

harness_test.go - the Treasure Rush on a real engine and store

The harness opens a real authority store and one real engine per
division, with the Treasure Rush registered over a memory world that
plays the population: a field can hold only so many points (or none),
a spawn can be refused, and a chest destroyed (or made to be destroyed
just before its removal) by key. The engine's GM lane completes a
mission so the event starts, as on a shard.

===========================================================================
*/
package treasurerush

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/wait"
)

const (
	divisionA = "division-a"
	divisionB = "division-b"
	// t0 is the first tick (2026-12-11 00:00 UTC).
	t0 = int64(1_765_411_200_000)
	// gmWait bounds a /mission command's hand-off to the tick.
	gmWait = 5 * time.Second
	// tickMs is the harness's tick step while an event runs.
	tickMs = 10 * msPerSecond
	// engineStepMs is the engine's own step throttle.
	engineStepMs = msPerSecond
	// testStack is every test item's stack.
	testStack = 50
)

// testRegions are the owner's five regions and their fields.
var testRegions = []RegionParams{
	{Name: "Jangan", Field: "장안필드"}, {Name: "Donwhang", Field: "돈황필드"}, {Name: "Hotan", Field: "호탄필드"},
	{Name: "Constantinople", Field: "동유럽"}, {Name: "Samarkand", Field: "중앙아시아"},
}

/*
================
rushParams

The owner's nominal event: 30 minutes, 5 waves 5 minutes apart, 14
Bronze, 5 Silver and 1 Golden chest per wave, 5 HP, 1/2/3 draws, a
60-second reservation.
================
*/
func rushParams() Params {
	chest := func(perWave, draws int, model string, scale float64, loot ...string) ChestParams {
		c := ChestParams{PerWave: perWave, HP: 5, Draws: draws, Model: model, ModelScale: scale,
			Ring: &RingParams{Slot: 3, Tint: [3]float64{1, 0.6, 0.2}}}
		for i, codename := range loot {
			c.Loot = append(c.Loot, LootEntry{Codename: codename, Quantity: 1 + i, Weight: 10 * (i + 1)})
		}
		return c
	}
	return Params{
		DurationMinutes: 30, Waves: 5, WaveIntervalMinutes: 5, ReservationSeconds: 60,
		Regions: testRegions,
		Spawn:   SpawnParams{MaxAttempts: 50, RetrySeconds: 5, RetryWindowSeconds: 30, MinSpacingMetres: 15},
		Chests: ChestsParams{
			Bronze: chest(14, 1, "MOB_TREASURE_BOX_BRONZE", 1, "ITEM_B1", "ITEM_B2", "ITEM_B3"),
			Silver: chest(5, 2, "MOB_EVENT_PANDORA", 1.2, "ITEM_S1", "ITEM_S2", "ITEM_S3"),
			Golden: chest(1, 3, "MOB_TREASURE_BOX_GOLDEN", 1.5, "ITEM_G1", "ITEM_G2", "ITEM_G3", "ITEM_G4"),
		},
	}
}

/*
================
rushConfigOf

A one-mission file whose events are Treasure Rushes (rush-0, rush-1...).
================
*/
func rushConfigOf(t testing.TB, rushes int, rush Params) string {
	t.Helper()
	params, err := json.Marshal(rush)
	if err != nil {
		t.Fatal(err)
	}
	var events []string
	for i := range rushes {
		events = append(events, fmt.Sprintf(`{"id": "rush-%d", "kind": %q, "name": "Treasure Rush", "preparationMinutes": 0, "params": %s}`,
			i, Kind, params))
	}
	return fmt.Sprintf(`{"cooldownMinutes": 240, "missions": [{"id": "m", "kind": "test-counter", "name": "Test Mission", "target": 1}],
		"events": [%s]}`, strings.Join(events, ","))
}

/*
================
memoryWorld

The population as the event sees it, in memory. capacity bounds how
many points a field yields in all (absent: no bound).
================
*/
type memoryWorld struct {
	mu       sync.Mutex
	chests   []monster.TreasureChestSpec
	capacity map[string]int
	// groundRoom is the same bound for one hunting ground of a field.
	groundRoom  map[string]int
	refuseSpawn bool
	dieOnRemove map[string]bool
	requests    []SpawnRequest
	searches    []SearchRequest
	spawns      int
	fates       map[string]Fate
	removed     map[string]bool
	found       int
	// bare names the fields that hold no hunting ground.
	bare map[string]bool
}

/*
================
newMemoryWorld
================
*/
func newMemoryWorld(params Params) *memoryWorld {
	return &memoryWorld{chests: params.bootChests(), capacity: map[string]int{}, dieOnRemove: map[string]bool{},
		fates: map[string]Fate{}, removed: map[string]bool{}}
}

func (w *memoryWorld) BootChests() []monster.TreasureChestSpec { return w.chests }

/*
================
memoryWorld.Grounds

groundsPerTestField grounds in every known field but a bare one: one
monster on two guide tiles, centred on neighbouring regions.
================
*/
func (w *memoryWorld) Grounds(field string) []Ground {
	if w.bare[field] || !w.FieldKnown(field) {
		return nil
	}
	var grounds []Ground
	for i := range groundsPerTestField {
		grounds = append(grounds, Ground{Codename: "MOB_GROUND", Tile: i, Centre: testGroundCentre + uint16(i)})
	}
	return grounds
}

/*
================
mustJSON
================
*/
func mustJSON(t testing.TB, value any) json.RawMessage {
	t.Helper()
	body, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func (w *memoryWorld) FieldKnown(field string) bool {
	for _, region := range testRegions {
		if region.Field == field {
			return true
		}
	}
	return false
}

/*
================
memoryWorld.CheckItem

Every ITEM_ codename exists, with a stack of testStack; ITEM_ELIXIR is
one the drop rules refuse.
================
*/
func (w *memoryWorld) CheckItem(codename string, quantity int) error {
	switch {
	case !strings.HasPrefix(codename, "ITEM_"):
		return errors.New("no such item")
	case codename == "ITEM_ELIXIR":
		return errors.New("this shard's drop rules refuse it")
	case quantity > testStack:
		return errors.New("over its stack")
	}
	return nil
}

/*
================
roomKey

One hunting ground of a field, for memoryWorld.groundRoom.
================
*/
func roomKey(field string, ground Ground) string {
	return fmt.Sprintf("%s/%s/%d", field, ground.Codename, ground.Tile)
}

/*
================
memoryWorld.Search

A point a hundred metres east of the last, while the field has room.
================
*/
func (w *memoryWorld) Search(_ string, request SearchRequest) (Placement, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.searches = append(w.searches, request)
	if room, bounded := w.capacity[request.Field]; bounded {
		if room == 0 {
			return Placement{}, false
		}
		w.capacity[request.Field] = room - 1
	}
	if room, bounded := w.groundRoom[roomKey(request.Field, request.Ground)]; bounded {
		if room == 0 {
			return Placement{}, false
		}
		w.groundRoom[roomKey(request.Field, request.Ground)] = room - 1
	}
	w.found++
	return Placement{RegionID: 0x60a8, X: float64(1000 * w.found), Y: 20, Z: 100}, true
}

func (w *memoryWorld) Spawn(division string, request SpawnRequest) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.spawns++
	w.requests = append(w.requests, request)
	if w.refuseSpawn {
		w.fates[division+"/"+request.Key] = Fate{State: FateRefused}
		return
	}
	w.fates[division+"/"+request.Key] = Fate{State: FatePlaced, SpawnedAtMs: request.NowMs}
}

func (w *memoryWorld) Fate(division, key string) Fate {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.fates[division+"/"+key]
}

/*
================
memoryWorld.Remove

A chest set to be destroyed on its removal was destroyed first: the
removal refuses its corpse, as the population does.
================
*/
func (w *memoryWorld) Remove(division, key string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	id := division + "/" + key
	fate, ok := w.fates[id]
	if !ok || fate.State != FatePlaced {
		return
	}
	if w.dieOnRemove[id] {
		w.fates[id] = Fate{State: FateDestroyed, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: 1, Winner: "Rebrax"}
		return
	}
	w.removed[id] = true
	w.fates[id] = Fate{State: FateRemoved, SpawnedAtMs: fate.SpawnedAtMs}
}

func (w *memoryWorld) Forget(division, key string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.fates, division+"/"+key)
}

/*
================
memoryWorld.destroy
================
*/
func (w *memoryWorld) destroy(division, key, winner string, atMs int64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	fate := w.fates[division+"/"+key]
	w.fates[division+"/"+key] = Fate{State: FateDestroyed, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: atMs, Winner: winner}
}

/*
================
memoryWorld.standing

The keys of the division's standing chests.
================
*/
func (w *memoryWorld) standing(division string) []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	var keys []string
	for id, fate := range w.fates {
		if key, ok := strings.CutPrefix(id, division+"/"); ok && fate.State == FatePlaced {
			keys = append(keys, key)
		}
	}
	return keys
}

/*
================
harness
================
*/
type harness struct {
	t       *testing.T
	dir     string
	rushes  int
	params  Params
	world   *memoryWorld
	store   *store.Store
	engines map[string]*servermission.Engine
	mu      sync.Mutex
	notices []servermission.Notice
	draws   int
}

/*
================
newHarnessOf
================
*/
func newHarnessOf(t *testing.T, rushes int, params Params) *harness {
	h := &harness{t: t, dir: t.TempDir(), rushes: rushes, params: params, world: newMemoryWorld(params)}
	h.open()
	return h
}

/*
================
harness.open

The store and one engine per division over the one world, as a
GameWorld boot builds them.
================
*/
func (h *harness) open() {
	h.t.Helper()
	authority, err := store.Open(h.dir, store.Options{})
	if err != nil {
		h.t.Fatal(err)
	}
	h.t.Cleanup(authority.Close)
	h.store = authority
	handlers := servermission.TestKinds()
	handlers.Events[Kind] = Handler{World: h.world, Random: h.random}
	config := rushConfigOf(h.t, h.rushes, h.params)
	h.engines = map[string]*servermission.Engine{}
	for _, division := range []string{divisionA, divisionB} {
		h.engines[division] = servermission.Open(servermission.Deps{
			Division: division, Store: authority, Handlers: handlers,
			LoadConfig: func() (*servermission.Config, error) { return servermission.ParseConfig([]byte(config), handlers) },
			Random:     h.random, Notify: h.notify,
		})
	}
}

func (h *harness) restart() {
	h.store.Close()
	h.open()
}

func (h *harness) random(n int) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.draws++
	return h.draws % n
}

func (h *harness) notify(n servermission.Notice) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.notices = append(h.notices, n)
}

func (h *harness) tick(division string, nowMs int64) {
	h.engines[division].Tick(nowMs)
}

/*
================
harness.run

Ticks the division every tickMs from from to to, inclusive.
================
*/
func (h *harness) run(division string, from, to int64) {
	for now := from; now <= to; now += tickMs {
		h.tick(division, now)
	}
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
harness.startRush

A mission opens and completes at nowMs; the event starts on the next
engine step. Returns its instance id.
================
*/
func (h *harness) startRush(division string, nowMs int64) int64 {
	h.t.Helper()
	h.tick(division, nowMs)
	h.gm(division, "complete", nowMs)
	h.tick(division, nowMs+engineStepMs)
	events := h.store.ServerMissions(division).State.Events
	last := events[len(events)-1]
	if last.Status != domain.ServerEventRunning || last.Kind != Kind {
		h.t.Fatalf("the Treasure Rush did not start: %+v", last)
	}
	return last.Instance
}

/*
================
harness.event
================
*/
func (h *harness) event(division string, instance int64) domain.ServerEvent {
	h.t.Helper()
	for _, event := range h.store.ServerMissions(division).State.Events {
		if event.Instance == instance {
			return event
		}
	}
	h.t.Fatalf("no event %d in %s", instance, division)
	return domain.ServerEvent{}
}

/*
================
harness.state
================
*/
func (h *harness) state(division string, instance int64) eventState {
	h.t.Helper()
	state, err := decodeState(h.event(division, instance).Handler)
	if err != nil {
		h.t.Fatal(err)
	}
	return state
}

/*
================
harness.display
================
*/
func (h *harness) display(division string, instance int64) servermission.EventProgress {
	h.t.Helper()
	event := h.event(division, instance)
	def := servermission.EventDef{ID: "rush-0", Kind: Kind, Name: "Treasure Rush"}
	params, err := json.Marshal(h.params)
	if err != nil {
		h.t.Fatal(err)
	}
	def.Params = params
	return Handler{World: h.world}.Display(def, event.Handler)
}

/*
================
harness.noticeTexts

The division's notices of the event's own category, in order.
================
*/
func (h *harness) noticeTexts(division string) []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []string
	for _, notice := range h.notices {
		if notice.Division == division && notice.Category == servermission.CategoryEvent {
			out = append(out, notice.Text)
		}
	}
	return out
}
