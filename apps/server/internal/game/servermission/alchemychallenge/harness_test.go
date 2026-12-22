/*
===========================================================================

harness_test.go - the alchemy-success kind on a real authority store

The harness opens a real store (synchronous or asynchronous commits), a
real engine per division with the Alchemy kind and the test kinds, and
the reinforcement observer. A reinforcement is the door the alchemy
action runs (store.UpdateCharacter): the item leaves the door with the
plus the native outcome gave it, the observer runs inside the door, and
the bag row is written from the item, so its identity rides the commit.

===========================================================================
*/
package alchemychallenge

import (
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/testsupport/wait"
)

const (
	divisionA = "division-a"
	divisionB = "division-b"
	// t0 is the first tick (2025-12-11 04:00 UTC). It sits on the
	// engine's day reset (#6352), so a mission started at t0 lasts dayMs
	// under either rule, the 24 h default or the reset.
	t0 = int64(1_765_425_600_000)
	// dayMs is a mission started at t0's length.
	dayMs = int64(24 * 60 * 60 * 1000)
	// shortConfig is Legendary Blacksmith scaled down so the cases stay
	// short: 3 distinct items to +3 in a day, test-timer events.
	shortConfig = `{
		"missions": [{"id": "legendary-blacksmith", "kind": "alchemy-success", "name": "Legendary Blacksmith",
			"description": "Successfully enhance 3 distinct equipment items to +3.",
			"target": 3, "params": {"targetPlus": 3}}],
		"events": [{"id": "e1", "kind": "test-timer", "name": "Short", "params": {"durationSeconds": 600}},
			{"id": "e2", "kind": "test-timer", "name": "Long", "params": {"durationSeconds": 1800}}]
	}`
	// nominalConfig is the owner's nominal Legendary Blacksmith: 20
	// distinct items to +9 or higher in a day (servermissions.dev.json).
	nominalConfig = `{
		"missions": [{"id": "legendary-blacksmith", "kind": "alchemy-success", "name": "Legendary Blacksmith",
			"target": 20, "params": {"targetPlus": 9}}],
		"events": [{"id": "e1", "kind": "test-timer", "name": "Short", "params": {"durationSeconds": 600}}]
	}`
	// nominalTarget and nominalPlus are nominalConfig's numbers.
	nominalTarget = 20
	nominalPlus   = 9
	// baseSlot is the first bag slot the harness gives an item.
	baseSlot = 13
	// gmWait bounds a /mission command's hand-off to the tick.
	gmWait = 5 * time.Second
)

var (
	// weaponFlags, armorFlags, shieldFlags and accessoryFlags are one
	// item of each eligible family; spiritFlags is the Devil's Spirit.
	weaponFlags    = wire.PackTypeFlags(3, 1, 6, 2)
	armorFlags     = wire.PackTypeFlags(3, 1, 1, 1)
	shieldFlags    = wire.PackTypeFlags(3, 1, 4, 1)
	accessoryFlags = wire.PackTypeFlags(3, 1, 5, 1)
	spiritFlags    = wire.PackTypeFlags(3, 1, 14, 1)
)

/*
================
world
================
*/
type world struct {
	t        *testing.T
	dir      string
	async    bool
	config   string
	store    *store.Store
	engines  map[string]*servermission.Engine
	watchers map[string]*Observer
	mu       sync.Mutex
	notices  []servermission.Notice
	draws    int
}

/*
================
newWorld
================
*/
func newWorld(t *testing.T, async bool) *world {
	return newWorldWith(t, async, shortConfig)
}

/*
================
newWorldWith

A world whose engines read config.
================
*/
func newWorldWith(t *testing.T, async bool, config string) *world {
	w := &world{t: t, dir: t.TempDir(), async: async, config: config}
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
				return servermission.ParseConfig([]byte(w.config), handlers)
			},
			Random: w.random,
			Notify: w.notify,
		})
		w.engines[division] = engine
		w.watchers[division] = &Observer{Division: division, Door: authority, Objectives: engine}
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

func (w *world) notify(n servermission.Notice) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.notices = append(w.notices, n)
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
world.character

A character with eligible items at the given pluses, one per slot from
baseSlot, of the given families.
================
*/
func (w *world) character(division, name string, flags []uint16, plus []uint8) *domain.Character {
	w.t.Helper()
	gold := int64(1)
	c := &domain.Character{Name: name, Gold: &gold}
	for i := range flags {
		c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{
			Slot: int64(baseSlot + i), RefObjID: uint32(1000 + i), Codename: name + "_item", TypeFlags: flags[i], Plus: int64(plus[i]), StackCount: 1,
		})
	}
	if err := w.store.CreateCharacter(division, "acct-"+name, c); err != nil {
		w.t.Fatal(err)
	}
	return c
}

/*
================
world.reinforce

One reinforcement door on the item in slot: a success raises the plus
by one (the native rule) and runs the observer inside the door; a
failure resets it to zero (the observer never sees it, as in the action).
================
*/
func (w *world) reinforce(division string, c *domain.Character, slot int64, success bool, nowMs int64) {
	w.t.Helper()
	ok := w.store.UpdateCharacter(c, "alchemy", func() bool {
		for i := range c.MissionInventory {
			row := &c.MissionInventory[i]
			if row.Slot != slot {
				continue
			}
			item := itemOf(*row)
			from := item.Plus
			if !success {
				row.Plus = 0
				return true
			}
			item.Plus++
			w.watchers[division].ReinforcedInDoor(division, from, &item, nowMs)
			row.Plus, row.RecordID = int64(item.Plus), item.RecordID
			return true
		}
		return false
	})
	if !ok {
		w.t.Fatalf("no item in slot %d", slot)
	}
}

/*
================
world.row
================
*/
func (w *world) row(c *domain.Character, slot int64) domain.InventoryRow {
	w.t.Helper()
	for _, row := range c.MissionInventory {
		if row.Slot == slot {
			return row
		}
	}
	w.t.Fatalf("no item in slot %d", slot)
	return domain.InventoryRow{}
}

/*
================
world.successes

The mission-success notices sent so far, per division.
================
*/
func (w *world) successes(division string) int {
	w.mu.Lock()
	defer w.mu.Unlock()
	n := 0
	for _, notice := range w.notices {
		if notice.Division == division && notice.Category == servermission.CategoryMissionSuccess {
			n++
		}
	}
	return n
}

/*
================
itemOf
================
*/
func itemOf(row domain.InventoryRow) inventory.Item {
	return inventory.Item{Slot: uint8(row.Slot), RefObjID: row.RefObjID, TypeFlags: row.TypeFlags, Plus: uint8(row.Plus), RecordID: row.RecordID, Quantity: 1}
}

/*
================
world.gm

A /mission command as the GM lane sends it: queued from another
goroutine and applied by the division's tick.
================
*/
func (w *world) gm(division, text string, nowMs int64) (string, bool) {
	w.t.Helper()
	type reply struct {
		text string
		ok   bool
	}
	done := make(chan reply, 1)
	go func() {
		text, ok := w.engines[division].GM(text)
		done <- reply{text, ok}
	}()
	var got reply
	wait.Eventually(w.t, gmWait, "the tick applies the /mission command", func() bool {
		w.engines[division].Tick(nowMs)
		select {
		case got = <-done:
			return true
		default:
			return false
		}
	})
	return got.text, got.ok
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
