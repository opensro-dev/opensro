/*
===========================================================================

harness_test.go - the trade-delivery kind on a real authority store

The harness opens a real store (synchronous or asynchronous commits), a
real engine per division with the trade-delivery kind and the test
kinds, and the trade observer. A load and a sale are the door the
commerce action runs (store.UpdateTrade): the observer runs inside it,
so the character's run and the contribution ride the trade's commit.
The stars are a stand-in for the caravan's (action covers the real
caravanTierRows read): one star per starGoods goods sold, at most five.

===========================================================================
*/
package tradefestival

import (
	"sync"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

const (
	divisionA = "division-a"
	divisionB = "division-b"
	// t0 is the first tick (2025-12-11 04:00 UTC), on the engine's day
	// reset (#6352): a mission started at t0 lasts dayMs.
	t0 = int64(1_765_425_600_000)
	// dayMs is a mission started at t0's length.
	dayMs = int64(24 * 60 * 60 * 1000)
	// step is one engine step's spacing.
	step = int64(1000)
	// shortConfig is the Trade Festival scaled down: 5 deliveries of 5
	// stars in a day, test-timer events.
	shortConfig = `{
		"missions": [{"id": "trade-festival", "kind": "trade-delivery", "name": "Trade Festival",
			"description": "Deliver 5-star cargo between cities.", "target": 5, "params": {"stars": 5}}],
		"events": [{"id": "e1", "kind": "test-timer", "name": "Short", "params": {"durationSeconds": 600}}]
	}`
	// shortTarget is shortConfig's delivery count.
	shortTarget = 5
	// starGoods is the stand-in rating's goods per star: 50 goods sold
	// are five stars.
	starGoods = 10
	// maxStars is the rating's ceiling.
	maxTier = 5
	// bigTransport and smallTransport are two transport models.
	bigTransport   = uint32(3914)
	smallTransport = uint32(3911)
	// goodA and goodB are two trade goods.
	goodA = "ITEM_ETC_TRADE_CH_01"
	goodB = "ITEM_ETC_TRADE_CH_02"
)

/*
================
goodsTiers

The stand-in star rating: one star per starGoods goods of the run, at
most five.
================
*/
type goodsTiers struct{}

func (goodsTiers) TradeDeliveryTier(_ *domain.Character, goods []domain.TradeDeliveryGoods) uint8 {
	total := int64(0)
	for _, good := range goods {
		total += good.Count
	}
	return uint8(min(total/starGoods, maxTier))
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
	store    *store.Store
	engines  map[string]*servermission.Engine
	watchers map[string]*Observer
	mu       sync.Mutex
	draws    int
}

/*
================
newWorld
================
*/
func newWorld(t *testing.T, async bool) *world {
	w := &world{t: t, dir: t.TempDir(), async: async}
	w.open()
	return w
}

/*
================
started

A world whose divisions run the short configuration from t0.
================
*/
func started(t *testing.T, async bool) *world {
	w := newWorld(t, async)
	w.tick(t0)
	for _, division := range []string{divisionA, divisionB} {
		if m := w.mission(division); m.Kind != Kind || m.Target != shortTarget {
			t.Fatalf("%s mission = %+v", division, m)
		}
	}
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
	authority, err := store.Open(w.dir, store.Options{AsyncCommit: w.async, DefaultSkills: baseSkills})
	if err != nil {
		w.t.Fatal(err)
	}
	w.t.Cleanup(authority.Close)
	w.store = authority
	w.engines = map[string]*servermission.Engine{}
	w.watchers = map[string]*Observer{}
	handlers := servermission.TestKinds()
	handlers.Missions[Kind] = Mission{}
	for _, division := range []string{divisionA, divisionB} {
		engine := servermission.Open(servermission.Deps{
			Division: division,
			Store:    authority,
			Handlers: handlers,
			LoadConfig: func() (*servermission.Config, error) {
				return servermission.ParseConfig([]byte(shortConfig), handlers)
			},
			Random: w.random,
		})
		w.engines[division] = engine
		w.watchers[division] = &Observer{Division: division, Door: authority, Objectives: engine, Tiers: goodsTiers{}}
	}
}

/*
================
world.restart

A process restart: the store closes (an asynchronous writer drains) and
everything is opened again from disk.
================
*/
func (w *world) restart() {
	w.store.Close()
	w.open()
}

func (w *world) random(n int) int {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.draws++
	return w.draws % n
}

/*
================
world.tick
================
*/
func (w *world) tick(nowMs int64) {
	for _, engine := range w.engines {
		engine.Tick(nowMs)
	}
}

/*
================
world.mission
================
*/
func (w *world) mission(division string) *domain.ServerMissionCycle {
	w.t.Helper()
	m := w.store.ServerMissions(division).State.Mission
	if m == nil {
		w.t.Fatalf("%s has no mission", division)
	}
	return m
}

/*
================
world.trader

A trader with its transport of the given model summoned.
================
*/
func (w *world) trader(division, name string, transport uint32) *domain.Character {
	w.t.Helper()
	gold := int64(1)
	c := &domain.Character{Name: name, Gold: &gold}
	if err := w.store.CreateCharacter(division, "acct-"+name, c); err != nil {
		w.t.Fatal(err)
	}
	c.ActiveCOS = &domain.CharacterCOS{RefObjID: transport, Summoned: true}
	return c
}

/*
================
world.reloaded

The division's character by name, as a restart read it back, with its
transport of the given model summoned again.
================
*/
func (w *world) reloaded(division, name string, transport uint32) *domain.Character {
	w.t.Helper()
	for _, c := range w.store.Characters().CharactersForDivision(division) {
		if c.Name == name {
			c.ActiveCOS = &domain.CharacterCOS{RefObjID: transport, Summoned: true}
			return c
		}
	}
	w.t.Fatalf("%s has no character %s", division, name)
	return nil
}

/*
================
world.load

One goods purchase into the transport: the settlement door with the
observer's load.
================
*/
func (w *world) load(division string, c *domain.Character, atMs int64) {
	w.t.Helper()
	w.trade(c, "trade-load", func() { w.watchers[division].LoadedInDoor(division, c, atMs) })
}

/*
================
world.steal

One thief's goods pickup into the transport: the pickup door with the
observer's verdicts.
================
*/
func (w *world) steal(division string, c *domain.Character, fresh, theft bool, atMs int64) {
	w.t.Helper()
	w.trade(c, "trade-goods-pickup", func() { w.watchers[division].StolenInDoor(division, c, fresh, theft, atMs) })
}

/*
================
world.sell

One intercity sale of count goods: the settlement door with the
observer's sale.
================
*/
func (w *world) sell(division string, c *domain.Character, good string, count int64, atMs int64) {
	w.t.Helper()
	w.trade(c, "trade-sale", func() {
		w.watchers[division].SoldInDoor(division, c, domain.TradeDeliveryGoods{Codename: good, Count: count}, atMs)
	})
}

/*
================
world.trade
================
*/
func (w *world) trade(c *domain.Character, label string, observe func()) {
	w.t.Helper()
	if !w.store.UpdateTrade([]*domain.Character{c}, label, func(*domain.TradeRewardPool) bool {
		observe()
		return true
	}) {
		w.t.Fatalf("the %s door was refused", label)
	}
}

/*
================
baseSkills

A creation seeder (Options.DefaultSkills) with one base skill: the
store refuses to create a character without one.
================
*/
func baseSkills(string, []uint32) ([]uint32, error) {
	return []uint32{1}, nil
}
