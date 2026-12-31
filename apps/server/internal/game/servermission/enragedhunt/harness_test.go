/*
===========================================================================

harness_test.go - the Enraged Unique Hunt on a real engine and store

The harness opens a real authority store and one real engine per
division, with the hunt registered over a memory world that plays the
population: its search can be blocked per build, its spawn refused, and
a unique killed (or made to die just before its removal) by key. The
engine's GM lane completes a mission so a hunt starts, as on a shard.

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
	"slices"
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
	// tickMs is the harness's tick step while a hunt runs.
	tickMs = 10 * msPerSecond
	// engineStepMs is the engine's own step throttle: a tick sooner than
	// this after the last one does nothing.
	engineStepMs = msPerSecond
	// testRefBase is the first variant id the memory world gives.
	testRefBase = 5002000
	// testZone is the region name memoryWorld.Search gives every point.
	testZone = "Test Plains"
	// testField is the one #FIELD section the memory world knows, and
	// testGround the ground its searches over fields name;
	// testGroundsPerField how many grounds each field holds.
	testField  = "장안필드"
	testGround = "MOB_TEST_GROUND"
	// testGroundCentre the middle of testGround's guide tile, a region
	// apart from the point its searches find (0x60a8).
	testGroundCentre    = 0x62aa
	testGroundsPerField = 3
)

// testPool is the seven announced uniques of v1.150, in both pools.
var testPool = []string{"MOB_CH_TIGERWOMAN", "MOB_EU_KERBEROS", "MOB_AM_IVY", "MOB_OA_URUCHI",
	"MOB_KK_ISYUTARU", "MOB_TK_BONELORD", "MOB_RM_TAHOMET"}

/*
================
huntParams

The owner's nominal hunt (§2): two waves 15 minutes apart, one STR and
one INT each, 60 minutes of life, a 30 s retry for 5 minutes.
================
*/
func huntParams() Params {
	return Params{
		LifetimeMinutes: 60,
		Waves:           []Wave{{AtMinutes: 0, Str: 1, Int: 1}, {AtMinutes: 15, Str: 1, Int: 1}},
		StrPool:         testPool, IntPool: testPool,
		Scaling: ScalingParams{References: map[string]string{"90": "MOB_RM_TAHOMET"},
			HP: 3, PhysicalAttack: 1.5, MagicalAttack: 1.5, Defense: 1, ModelScale: 1.2},
		Spawn: SpawnParams{MaxAttempts: 100, RetrySeconds: 30, RetryWindowMinutes: 5},
		Leash: LeashParams{RadiusMetres: 200, ReturnSeconds: 30, ReturnAttempts: 3},
		Auras: AuraParams{StrSkillID: 133, IntSkillID: 93},
	}
}

/*
================
huntConfig

A one-mission file whose events are hunts (ids hunt-0, hunt-1, ...).
================
*/
func huntConfig(t testing.TB, hunts int) string {
	t.Helper()
	return huntConfigOf(t, hunts, huntParams())
}

/*
================
huntConfigOf

huntConfig with the hunts' params given.
================
*/
func huntConfigOf(t testing.TB, hunts int, hunt Params) string {
	t.Helper()
	params, err := json.Marshal(hunt)
	if err != nil {
		t.Fatal(err)
	}
	var events []string
	for i := range hunts {
		events = append(events, fmt.Sprintf(`{"id": "hunt-%d", "kind": %q, "name": "Enraged Unique Hunt", "preparationMinutes": 0, "params": %s}`,
			i, Kind, params))
	}
	return fmt.Sprintf(`{"cooldownMinutes": 240, "missions": [{"id": "m", "kind": "test-counter", "name": "Test Mission", "target": 1}],
		"events": [%s]}`, strings.Join(events, ","))
}

/*
================
memoryWorld

The population as the hunt sees it, in memory.
================
*/
type memoryWorld struct {
	mu          sync.Mutex
	scaling     *monster.EnragedScaling
	blocked     map[string]bool
	refuseSpawn bool
	dieOnRemove map[string]bool
	searches    map[string]int
	found       int
	spawnPoints []string
	fields      []string
	requests    []SpawnRequest
	spawns      int
	fates       map[string]Fate
	removed     map[string]bool
	gid         uint32
}

/*
================
newMemoryWorld
================
*/
func newMemoryWorld(t testing.TB) *memoryWorld {
	t.Helper()
	scaling, err := huntParams().Scaling.monsterScaling()
	if err != nil {
		t.Fatal(err)
	}
	return &memoryWorld{scaling: scaling, blocked: map[string]bool{}, dieOnRemove: map[string]bool{},
		searches: map[string]int{}, fates: map[string]Fate{}, removed: map[string]bool{}}
}

/*
================
memoryWorld.Variant
================
*/
func (w *memoryWorld) Variant(base, build string) (Variant, bool) {
	for i, codename := range testPool {
		if codename != base {
			continue
		}
		id := uint32(testRefBase + 2*i)
		if build == buildINT {
			id++
		}
		return Variant{RefObjID: id, Name: "[" + build + "] Enraged " + base}, true
	}
	return Variant{}, false
}

/*
================
memoryWorld.BootScaling
================
*/
func (w *memoryWorld) BootScaling() *monster.EnragedScaling { return w.scaling }

/*
================
memoryWorld.Search

A point per request, a kilometre east of the last, unless the build of
the reference is blocked.
================
*/
func (w *memoryWorld) Search(division string, request SearchRequest) (Placement, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	build := buildSTR
	if (request.RefObjID-testRefBase)%2 == 1 {
		build = buildINT
	}
	w.searches[build]++
	w.spawnPoints, w.fields = request.SpawnPoints, request.Fields
	if w.blocked[build] || request.LeashUnits != 2000 || request.Attempts != 100 {
		return Placement{}, false
	}
	w.found++
	at := Placement{RegionID: 0x60a8, X: float64(100 + 10000*w.found), Y: 20, Z: 100, Zone: testZone}
	if len(request.Fields) > 0 {
		at.Ground, at.GroundCentre = testGround, testGroundCentre
	}
	return at, true
}

/*
================
memoryWorld.FieldKnown

The test fields are known.
================
*/
func (w *memoryWorld) FieldKnown(field string) bool { return slices.Contains(testFields, field) }

/*
================
memoryWorld.fieldsSearched

The fields the last search drew in.
================
*/
func (w *memoryWorld) fieldsSearched() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.fields
}

/*
================
memoryWorld.HuntingGrounds

The test field holds a few grounds.
================
*/
func (w *memoryWorld) HuntingGrounds(fields []string) int { return len(fields) * testGroundsPerField }

/*
================
memoryWorld.SpawnPoints

The test pool's uniques stand somewhere; nothing else does.
================
*/
func (w *memoryWorld) SpawnPoints(codename string) int {
	for _, c := range testPool {
		if c == codename {
			return 1
		}
	}
	return 0
}

/*
================
memoryWorld.CheckItem

Every item passes but testBadItem.
================
*/
func (w *memoryWorld) CheckItem(codename string, quantity int) error {
	if codename == testBadItem {
		return fmt.Errorf("%s is refused", codename)
	}
	return nil
}

/*
================
memoryWorld.Spawn
================
*/
func (w *memoryWorld) Spawn(division string, request SpawnRequest) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.spawns++
	w.requests = append(w.requests, request)
	if w.refuseSpawn {
		w.fates[division+"/"+request.Key] = Fate{State: FateRefused}
		return
	}
	w.gid++
	w.fates[division+"/"+request.Key] = Fate{State: FatePlaced, Gid: w.gid, SpawnedAtMs: request.NowMs}
}

/*
================
memoryWorld.Fate
================
*/
func (w *memoryWorld) Fate(division, key string) Fate {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.fates[division+"/"+key]
}

/*
================
memoryWorld.Remove

A unique set to die on its removal died first: the removal refuses its
corpse, as the population does.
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
		w.fates[id] = Fate{State: FateKilled, Gid: fate.Gid, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: 1}
		return
	}
	w.removed[id] = true
	w.fates[id] = Fate{State: FateRemoved, Gid: fate.Gid, SpawnedAtMs: fate.SpawnedAtMs}
}

/*
================
memoryWorld.Forget
================
*/
func (w *memoryWorld) Forget(division, key string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.fates, division+"/"+key)
}

/*
================
memoryWorld.kill
================
*/
func (w *memoryWorld) kill(division, key string, atMs int64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	fate := w.fates[division+"/"+key]
	w.fates[division+"/"+key] = Fate{State: FateKilled, Gid: fate.Gid, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: atMs}
}

/*
================
memoryWorld.killRanked

A kill whose settlement ranked lines.
================
*/
func (w *memoryWorld) killRanked(division, key string, atMs int64, lines []string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	fate := w.fates[division+"/"+key]
	w.fates[division+"/"+key] = Fate{State: FateKilled, Gid: fate.Gid, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: atMs, Ranking: lines}
}

/*
================
memoryWorld.block
================
*/
func (w *memoryWorld) block(build string, blocked bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.blocked[build] = blocked
}

/*
================
memoryWorld.searchesOf
================
*/
func (w *memoryWorld) searchesOf(build string) int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.searches[build]
}

/*
================
harness
================
*/
type harness struct {
	t       *testing.T
	dir     string
	hunts   int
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
newHarness
================
*/
func newHarness(t *testing.T, hunts int) *harness {
	return newHarnessOf(t, hunts, huntParams())
}

/*
================
newHarnessOf

newHarness with the hunts' params given.
================
*/
func newHarnessOf(t *testing.T, hunts int, params Params) *harness {
	h := &harness{t: t, dir: t.TempDir(), hunts: hunts, params: params, world: newMemoryWorld(t)}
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
	handlers.Events[Kind] = Handler{World: h.world, Random: h.random, MapZones: true}
	config := huntConfigOf(h.t, h.hunts, h.params)
	h.engines = map[string]*servermission.Engine{}
	for _, division := range []string{divisionA, divisionB} {
		h.engines[division] = servermission.Open(servermission.Deps{
			Division: division, Store: authority, Handlers: handlers,
			LoadConfig: func() (*servermission.Config, error) { return servermission.ParseConfig([]byte(config), handlers) },
			Random:     h.random, Notify: h.notify,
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
harness.startHunt

A mission opens and completes at nowMs; its hunt starts on the next
engine step. Returns the hunt's instance id.
================
*/
func (h *harness) startHunt(division string, nowMs int64) int64 {
	h.t.Helper()
	h.tick(division, nowMs)
	h.gm(division, "complete", nowMs)
	h.tick(division, nowMs+engineStepMs)
	events := h.events(division)
	last := events[len(events)-1]
	if last.Status != domain.ServerEventRunning || last.Kind != Kind {
		h.t.Fatalf("the hunt did not start: %+v", last)
	}
	return last.Instance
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
harness.uniques
================
*/
func (h *harness) uniques(division string, instance int64) []uniqueState {
	h.t.Helper()
	var state eventState
	if err := json.Unmarshal(h.event(division, instance).Handler, &state); err != nil {
		h.t.Fatal(err)
	}
	return state.Uniques
}

/*
================
harness.noticesWith
================
*/
func (h *harness) noticesWith(division, text string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, notice := range h.notices {
		if notice.Division == division && strings.Contains(notice.Text, text) {
			n++
		}
	}
	return n
}
