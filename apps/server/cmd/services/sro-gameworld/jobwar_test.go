/*
===========================================================================

jobwar_test.go - the Job War controller: install, boot, a run, the hooks

The GM console's tests are in jobwar_gm_test.go, the boot and restart
ones in jobwar_boot_test.go; the fakes and helpers here serve all.

The controller is driven with a fake simulation actor and a fake world
(jobWarActor, jobWarWorld) on an injected clock: each tick is one call
with the time the test chooses, and the store lives in a temp dir. No
server, no shared world state.

===========================================================================
*/
package main

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	pjobwar "opensro.online/server/internal/platform/jobwar"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	jobWarTestDivision = "jobwar-division"
	jobWarTestRoute    = "test"
	jobWarTestHunter   = int64(7)
	jobWarTestGM       = int64(42)
	jobWarTestGMName   = "Warden"
	jobWarTestFullHP   = 1000
	jobWarTestThief    = int64(8)
	// jobWarTestLiveOffset puts the fake's live pose off its waypoint.
	jobWarTestLiveOffset = 0.5
)

// jobWarTestRouteFile is a three-point road with one ferry: the start,
// the departure dock and the arrival dock, which is the destination.
const jobWarTestRouteFile = `[
 {"name":"Start","region":100,"x":0,"y":0,"z":0},
 {"name":"Dock","region":100,"x":50,"y":0,"z":0,"ferry":true},
 {"name":"End","region":101,"x":0,"y":0,"z":0}
]`

// jobWarTestCleanRouteFile is a second road, two plain points.
const jobWarTestCleanRouteFile = `[
 {"name":"West","region":200,"x":0,"y":0,"z":0},
 {"name":"East","region":200,"x":80,"y":0,"z":0}
]`

// jobWarTestConfig runs the test route daily at 20:00, with a one-minute
// hunter base and a 100 gold base reward.
const jobWarTestConfig = `{
 "schedule": [{"at": "20:00", "route": "test"}],
 "announceMinutes": [10, 5, 1],
 "radius": 600,
 "routes": {"test": {"file": "routes/test.json", "speed": 35, "ferryWaitS": 90,
  "ferryGraceS": 60, "arrivalS": 30, "hunterBaseMinutes": 1, "hunterBonusMinutes": 2}},
 "rewards": {"hunterBase": {"gold": 100, "jobExp": 0, "honor": 0}}
}`

//============================================================================

/*
================
fakeJobWarActor

The simulation as a map of Behemoths: a leg takes one tick, the HP read
answers the floor once after the first spawn (one load), and every
switch is recorded.
================
*/
type fakeJobWarActor struct {
	next       uint32
	pos        map[uint32]jobwar.Waypoint
	hp         map[uint32]uint32
	spawns     int
	floorOnce  bool
	immune     bool
	area       bool
	damagePct  int
	minContrib int
	windowS    int
	accountOf  func(uint32) (string, bool)
	forced     uint32
	stuns      int
}

// jobWarTestAnimal is the animal the fake caravan always draws.
const jobWarTestAnimal = "Rhinoceros"

/*
================
fakeJobWarActor.Animal
================
*/
func (f *fakeJobWarActor) Animal() string { return jobWarTestAnimal }

/*
================
newFakeJobWarActor
================
*/
func newFakeJobWarActor() *fakeJobWarActor {
	return &fakeJobWarActor{pos: map[uint32]jobwar.Waypoint{}, hp: map[uint32]uint32{}}
}

/*
================
fakeJobWarActor.Spawn
================
*/
func (a *fakeJobWarActor) Spawn(at jobwar.Waypoint, _ float64) (uint32, bool) {
	a.spawns++
	a.next++
	a.pos[a.next], a.hp[a.next] = at, jobWarTestFullHP
	if a.spawns == 1 {
		a.floorOnce = true
	}
	return a.next, true
}

/*
================
fakeJobWarActor.Move

Standing on to: arrived. Otherwise the leg starts and lands at once, so
the next call arrives.
================
*/
func (a *fakeJobWarActor) Move(gid uint32, to jobwar.Waypoint) (bool, bool) {
	p, ok := a.pos[gid]
	if !ok {
		return false, true
	}
	if p.Region == to.Region && p.X == to.X && p.Z == to.Z {
		return true, false
	}
	a.pos[gid] = to
	return false, false
}

/*
================
fakeJobWarActor.HP
================
*/
func (a *fakeJobWarActor) HP(gid uint32) (uint32, uint32, bool) {
	hp, ok := a.hp[gid]
	if ok && a.floorOnce {
		a.floorOnce = false
		return simulation.JobWarHPFloor, jobWarTestFullHP, true
	}
	return hp, jobWarTestFullHP, ok
}

/*
================
fakeJobWarActor.SetHP
================
*/
func (a *fakeJobWarActor) SetHP(gid uint32, hp uint32) bool {
	if _, ok := a.hp[gid]; !ok {
		return false
	}
	a.hp[gid] = hp
	return true
}

/*
================
fakeJobWarActor.Heal
================
*/
func (a *fakeJobWarActor) Heal(gid uint32) {
	if _, ok := a.hp[gid]; ok {
		a.hp[gid] = jobWarTestFullHP
	}
}

/*
================
fakeJobWarActor.SetImmune
================
*/
func (a *fakeJobWarActor) SetImmune(on bool) { a.immune = on }

/*
================
fakeJobWarActor.Attackers
================
*/
func (a *fakeJobWarActor) Attackers() int { return 0 }

/*
================
fakeJobWarActor.Despawn
================
*/
func (a *fakeJobWarActor) Despawn(gid uint32) {
	delete(a.pos, gid)
	delete(a.hp, gid)
}

/*
================
fakeJobWarActor.Where
================
*/
func (a *fakeJobWarActor) Where(gid uint32, _ int64) (simulation.Spawn, bool) {
	p, ok := a.pos[gid]
	if !ok {
		return simulation.Spawn{}, false
	}
	// Off the waypoint: the live pose of a walker is never exactly one.
	return simulation.Spawn{RegionID: p.Region, X: float64(p.X) + jobWarTestLiveOffset, Y: float64(p.Y), Z: float64(p.Z)}, true
}

/*
================
fakeJobWarActor.TakeFrames
================
*/
func (a *fakeJobWarActor) TakeFrames() []simulation.DivisionFrames { return nil }

/*
================
fakeJobWarActor.SetDamagePercent
================
*/
func (a *fakeJobWarActor) SetDamagePercent(pct int) { a.damagePct = pct }

/*
================
fakeJobWarActor.SetAttackerWindow
================
*/
func (a *fakeJobWarActor) SetAttackerWindow(seconds int) { a.windowS = seconds }

/*
================
fakeJobWarActor.SetMinContribution
================
*/
func (a *fakeJobWarActor) SetMinContribution(pct int) { a.minContrib = pct }

/*
================
fakeJobWarActor.SetArea
================
*/
func (a *fakeJobWarActor) SetArea(on bool) { a.area = on }

/*
================
fakeJobWarActor.SetAnimal
================
*/
func (a *fakeJobWarActor) SetAnimal(ref uint32) { a.forced = ref }

/*
================
fakeJobWarActor.Stun
================
*/
func (a *fakeJobWarActor) Stun(gid uint32, ms uint32) { a.stuns++ }

/*
================
fakeJobWarActor.SetAccountOf
================
*/
func (a *fakeJobWarActor) SetAccountOf(fn func(uint32) (string, bool)) { a.accountOf = fn }

//============================================================================

/*
================
fakeJobWarWorld

One online hunter standing on the Behemoth, one GM, and a record of
every notice, drop and payment.
================
*/
type fakeJobWarWorld struct {
	ambushes  []uint8
	samples   []jobwar.Sample
	announced []string
	drops     []jobWarDrop
	paid      []jobwar.Payout
	// actor reads the shedder's live pose at each drop (dropLive).
	actor    *fakeJobWarActor
	dropLive []simulation.Spawn
	// online names the characters besides the test hunter that Online finds.
	online map[int64]bool
	// lifetime is the goods' ground life the controller last set.
	lifetime time.Duration
}

/*
================
fakeJobWarWorld.SetGoodsLifetime
================
*/
func (w *fakeJobWarWorld) SetGoodsLifetime(life time.Duration) { w.lifetime = life }

/*
================
newFakeJobWarWorld
================
*/
func newFakeJobWarWorld() *fakeJobWarWorld {
	return &fakeJobWarWorld{samples: []jobwar.Sample{{
		CharID: jobWarTestHunter, Gid: 9, Account: "hunter-account", Role: jobwar.RoleHunter,
		Alive: true, OpenWorld: true,
	}}}
}

/*
================
fakeJobWarWorld.Ambush
================
*/
func (w *fakeJobWarWorld) Ambush(_ simulation.Spawn, tier uint8, _ int64) (int, error) {
	w.ambushes = append(w.ambushes, tier)
	return 1, nil
}

// Sample supplies the existing escort presence check.
func (w *fakeJobWarWorld) Sample(simulation.Spawn) []jobwar.Sample { return w.samples }

/*
================
fakeJobWarWorld.DropGoods
================
*/
func (w *fakeJobWarWorld) DropGoods(d jobWarDrop) []wire.Frame {
	w.drops = append(w.drops, d)
	if w.actor != nil {
		live, _ := w.actor.Where(d.gid, d.nowMs)
		w.dropLive = append(w.dropLive, live)
	}
	return nil
}

/*
================
fakeJobWarWorld.Announce
================
*/
func (w *fakeJobWarWorld) Announce(text string, _ int64) { w.announced = append(w.announced, text) }

/*
================
fakeJobWarWorld.Online
================
*/
func (w *fakeJobWarWorld) Online(charID int64) (*enterworld.Character, bool) {
	if charID != jobWarTestHunter && !w.online[charID] {
		return nil, false
	}
	return &enterworld.Character{}, true
}

/*
================
fakeJobWarWorld.Pay
================
*/
func (w *fakeJobWarWorld) Pay(_ *enterworld.Character, p jobwar.Payout) []wire.Frame {
	w.paid = append(w.paid, p)
	return nil
}

/*
================
fakeJobWarWorld.Locate
================
*/
func (w *fakeJobWarWorld) Locate(name string) (int64, simulation.Spawn, bool) {
	if name != jobWarTestGMName {
		return 0, simulation.Spawn{}, false
	}
	return jobWarTestGM, simulation.Spawn{RegionID: 100, X: 10, Z: 0}, true
}

/*
================
fakeJobWarWorld.Name
================
*/
func (w *fakeJobWarWorld) Name(charID int64) string {
	if charID == jobWarTestHunter {
		return "Hunter"
	}
	return ""
}

//============================================================================

/*
================
jobWarTestFiles

Writes the config and the route under a temp dir; returns the config
path.
================
*/
func jobWarTestFiles(t *testing.T, config string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "routes"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "routes", "test.json"), []byte(jobWarTestRouteFile), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "routes", "clean.json"), []byte(jobWarTestCleanRouteFile), 0o644); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "jobwar.json")
	if err := os.WriteFile(path, []byte(config), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

/*
================
jobWarTestClock

The injected wall clock: the store and the schedule read it.
================
*/
type jobWarTestClock struct {
	at time.Time
}

/*
================
jobWarTestController

A controller over the test files with fakes, at the given clock; the
store lives in its own temp dir.
================
*/
func jobWarTestController(t *testing.T, file, storeDir string, clock *jobWarTestClock) (*jobWar, *fakeJobWarActor, *fakeJobWarWorld) {
	t.Helper()
	return jobWarTestOpen(t, jobWarTestSetup(t, file, storeDir, clock))
}

/*
================
jobWarTestSetup

The test controller's setup, for a test to amend before jobWarTestOpen.
================
*/
func jobWarTestSetup(t *testing.T, file, storeDir string, clock *jobWarTestClock) jobWarSetup {
	t.Helper()
	return jobWarSetup{
		division: jobWarTestDivision, file: file, dir: storeDir,
		record: filepath.Join(t.TempDir(), "record.txt"), marks: filepath.Join(t.TempDir(), "marks.txt"),
		loc: time.UTC, now: func() time.Time { return clock.at },
	}
}

/*
================
jobWarTestOpen

Opens the controller of setup with the fakes attached.
================
*/
func jobWarTestOpen(t *testing.T, setup jobWarSetup) (*jobWar, *fakeJobWarActor, *fakeJobWarWorld) {
	t.Helper()
	war, err := openJobWar(setup)
	if err != nil {
		t.Fatalf("openJobWar: %v", err)
	}
	t.Cleanup(func() { _ = war.store.Close() })
	actor, world := newFakeJobWarActor(), newFakeJobWarWorld()
	world.actor = actor
	war.attach(actor, world)
	return war, actor, world
}

/*
================
jobWarTickAt

One controller tick at the clock's time.
================
*/
func jobWarTickAt(war *jobWar, clock *jobWarTestClock) []simulation.DivisionFrames {
	return war.tick(clock.at.UnixMilli())
}

/*
================
jobWarReplies

The text of every private notice to charID in frames (channel 7:
{u8 7, u16 units, UTF-16LE}).
================
*/
func jobWarReplies(frames []simulation.DivisionFrames, charID int64) []string {
	var out []string
	for _, routed := range frames {
		if routed.OnlyCharacterID != charID {
			continue
		}
		for _, frame := range routed.Frames {
			body := frame.Payload
			if len(body) < 3 {
				continue
			}
			units := make([]uint16, binary.LittleEndian.Uint16(body[1:3]))
			for i := range units {
				units[i] = binary.LittleEndian.Uint16(body[3+2*i:])
			}
			out = append(out, string(utf16.Decode(units)))
		}
	}
	return out
}

/*
================
jobWarGMSays

Sends one /jobwar op through the GM carrier and returns the GM's replies
from the next tick.
================
*/
func jobWarGMSays(t *testing.T, war *jobWar, clock *jobWarTestClock, op jobWarOp, value uint8) string {
	t.Helper()
	gm := jobWarGM{war: war}
	if !gm.LoadGMMonsters(jobWarTestDivision, jobWarTestGMName, monster.JobWarActorRef, value, uint8(op)) {
		t.Fatalf("op %d was not queued", op)
	}
	replies := jobWarReplies(jobWarTickAt(war, clock), jobWarTestGM)
	if len(replies) == 0 {
		t.Fatalf("op %d: no reply to the GM", op)
	}
	// The reply's lines were cut at spaces: a space joins them back.
	return strings.Join(replies, " ")
}

//============================================================================

/*
================
TestJobWarOffInstallsNothing

SRO_JOB_WAR off: no controller, no hooks (Runtime.JobWar nil), no tick
hook, no teleport handler (a nil hub would panic on a registration), the
GM lane untouched, and no ledger file opened.
================
*/
func TestJobWarOffInstallsNothing(t *testing.T) {
	t.Setenv(monster.EnvJobWar, "")
	dir := t.TempDir()
	t.Setenv(EnvJobWarDir, dir)
	application := &gameWorldApplication{}
	game := &gameplayPlane{divisionID: jobWarTestDivision, items: &action.Runtime{}, deps: &enterworld.Deps{}}
	if err := installJobWar(application, game, jobWarTestDivision); err != nil {
		t.Fatalf("installJobWar: %v", err)
	}
	ticker := &simulation.Ticker{Monsters: &simulation.MonsterMoverOps{}}
	game.installJobWarTick(ticker)
	game.registerJobWarTeleport(nil)
	owner := gmLaneOwner{Runtime: game.items}
	if _, wrapped := game.jobWarGMPort(owner).(gmLaneOwner); !wrapped {
		t.Fatal("the GM lane is wrapped with the event off")
	}
	if game.jobWar != nil || application.ledgers.jobWar != nil {
		t.Fatal("a controller exists with the event off")
	}
	if game.items.JobWar != nil {
		t.Fatal("Runtime.JobWar is set with the event off")
	}
	if len(ticker.Hooks) != 0 {
		t.Fatalf("tick hooks installed: %d", len(ticker.Hooks))
	}
	if _, err := os.Stat(filepath.Join(dir, pjobwar.FileName)); !os.IsNotExist(err) {
		t.Fatalf("the ledger was opened: %v", err)
	}
}

/*
================
TestJobWarFullRunFakeActor

A scheduled run from its first announcement to its settlement on a
three-point road with one ferry: the notices, the departure, one load
of goods, the crossing, the arrival, and the hunter's base payout
written and paid (online).
================
*/
func TestJobWarFullRunFakeActor(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	war, actor, world := jobWarTestController(t, file, t.TempDir(), clock)
	runID := jobWarRunToEnd(t, war, clock)
	war.work()

	notices := strings.Join(world.announced, "\n")
	for _, want := range []string{"in 10 min", "in 5 min", "in 1 min", "has left", "ferry", "reached"} {
		if !strings.Contains(notices, want) {
			t.Errorf("no notice with %q in:\n%s", want, notices)
		}
	}
	if actor.spawns != 2 {
		t.Errorf("spawns = %d, want the departure and the crossing", actor.spawns)
	}
	lc := war.config().Load
	if len(world.drops) != lc.Heaps {
		t.Fatalf("drops = %d, want one load of %d heaps", len(world.drops), lc.Heaps)
	}
	for i, d := range world.drops {
		if d.runID != runID || d.codename != lc.Goods[i] || int(d.qty) != lc.GoodsQty {
			t.Errorf("drop %d = %+v", i, d)
		}
		// The goods fall at the shedder's live pose, not on a waypoint.
		if d.at != world.dropLive[i] || d.at.X != float64(int(d.at.X))+jobWarTestLiveOffset {
			t.Errorf("drop %d at %+v, want the shedder's live pose %+v", i, d.at, world.dropLive[i])
		}
	}
	rows := war.store.Unpaid(jobWarTestHunter)
	if len(rows) != 1 || rows[0].Kind != jobwar.PayoutHunterBase || rows[0].RunID != runID {
		t.Fatalf("unpaid rows = %+v", rows)
	}
	if len(world.paid) != 1 || world.paid[0].Kind != jobwar.PayoutHunterBase {
		t.Fatalf("paid = %+v, want the online hunter's base", world.paid)
	}
}

//============================================================================

/*
================
failingJobWarStore

The real store whose next failAdds payout writes fail and are lost (a
crash or a full disk before the rows reached the database).
================
*/
type failingJobWarStore struct {
	jobWarStore
	failAdds int
}

/*
================
failingJobWarStore.AddPayouts
================
*/
func (s *failingJobWarStore) AddPayouts(p []jobwar.Payout) error {
	if s.failAdds > 0 && len(p) > 0 {
		s.failAdds--
		return errors.New("disk full")
	}
	return s.jobWarStore.AddPayouts(p)
}

/*
================
jobWarFailingStore

An openStore whose payout writes fail failAdds times.
================
*/
func jobWarFailingStore(failAdds int) func(string, func() time.Time) (jobWarStore, error) {
	return func(dir string, now func() time.Time) (jobWarStore, error) {
		st, err := pjobwar.Open(dir, now)
		if err != nil {
			return nil, err
		}
		return &failingJobWarStore{jobWarStore: st, failAdds: failAdds}, nil
	}
}

/*
================
jobWarRunToEnd

Ticks the scheduled 20:00 run from clock (19:49:30) until it is done;
returns its id.
================
*/
func jobWarRunToEnd(t *testing.T, war *jobWar, clock *jobWarTestClock) string {
	t.Helper()
	for i := 0; i < 30*60; i++ {
		jobWarTickAt(war, clock)
		if war.run != nil && war.run.Phase == jobwar.PhaseDone {
			return war.run.ID
		}
		clock.at = clock.at.Add(time.Second)
	}
	t.Fatal("the run never ended")
	return ""
}

/*
================
jobWarStoredOpen

Whether the store holds run id open (not settled).
================
*/
func jobWarStoredOpen(t *testing.T, war *jobWar, id string) bool {
	t.Helper()
	open, err := war.store.OpenRuns()
	if err != nil {
		t.Fatal(err)
	}
	for _, rec := range open {
		if rec.ID == id {
			return true
		}
	}
	return false
}

/*
================
jobWarSuitFlags

The type word of a job suit of job (enterworld.JobSuitJob's fields:
TID 3/1/7/job).
================
*/
func jobWarSuitFlags(job uint8) uint16 {
	return 3<<2 | 1<<5 | 7<<7 | uint16(job)<<11
}

/*
================
jobWarTestThiefEngaged

The test thief (account "thief-account", the thief suit worn), engaged
in the run in force.
================
*/
func jobWarTestThiefEngaged(t *testing.T, war *jobWar) *enterworld.Character {
	t.Helper()
	thief := &enterworld.Character{ID: jobWarTestThief, AccountID: "thief-account", Name: "Thief"}
	thief.MissionInventory = append(thief.MissionInventory, enterworld.InventoryRow{Slot: int64(enterworld.JobSuitSlot),
		TypeFlags: jobWarSuitFlags(domain.JobThief), StackCount: 1})
	engage := action.JobWarSampleOf(thief, 0)
	// Engagement asks for a living character; the bare fixture's HP is
	// the ledger's business, not the sale's.
	engage.Alive = true
	if !war.ledger().Engage(engage) {
		t.Fatal("the thief did not engage")
	}
	return thief
}

/*
================
jobWarTestClockAt

The test day at HH:MM:SS, UTC.
================
*/
func jobWarTestClockAt(t *testing.T, clock string) time.Time {
	t.Helper()
	at, err := time.Parse(time.DateTime, "2026-11-24 "+clock)
	if err != nil {
		t.Fatal(err)
	}
	return at
}

/*
================
TestJobWarSettleRetriesBeforeDone

The run's payout write fails once: the run is not stored done, so the
next pass settles it; its rows are written once and its online earner
paid once.
================
*/
func TestJobWarSettleRetriesBeforeDone(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	setup := jobWarTestSetup(t, file, t.TempDir(), clock)
	setup.openStore = jobWarFailingStore(1)
	war, _, world := jobWarTestOpen(t, setup)
	runID := jobWarRunToEnd(t, war, clock)

	war.work()
	if rows := war.store.Unpaid(jobWarTestHunter); len(rows) != 0 || len(world.paid) != 0 {
		t.Fatalf("after the failed write: rows %+v paid %+v", rows, world.paid)
	}
	if !jobWarStoredOpen(t, war, runID) {
		t.Fatal("the unsettled run is stored done")
	}
	for pass := 0; pass < 3; pass++ {
		war.work()
	}
	rows := war.store.Unpaid(jobWarTestHunter)
	if len(rows) != 1 || rows[0].Kind != jobwar.PayoutHunterBase || len(world.paid) != 1 {
		t.Fatalf("after the retry: rows %+v paid %+v, want one base row paid once", rows, world.paid)
	}
	if jobWarStoredOpen(t, war, runID) {
		t.Fatal("the settled run is still stored open")
	}
}

/*
================
TestJobWarRejectedRouteNeverStarts

A route one of whose legs the planner refuses is rejected at load: its
slot never starts and the GM is told; the other route loads and runs.
================
*/
func TestJobWarRejectedRouteNeverStarts(t *testing.T) {
	config := strings.Replace(jobWarTestConfig, `"schedule": [{"at": "20:00", "route": "test"}]`,
		`"schedule": [{"at": "20:00", "route": "test"}, {"at": "21:00", "route": "clean"}]`, 1)
	config = strings.Replace(config, `"routes": {`, `"routes": {"clean": {"file": "routes/clean.json"},`, 1)
	file := jobWarTestFiles(t, config)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	setup := jobWarTestSetup(t, file, t.TempDir(), clock)
	// The planner refuses the leg into the test road's dock.
	setup.walkable = func(_, to jobwar.Waypoint) bool { return to.Name != "Dock" }
	war, actor, _ := jobWarTestOpen(t, setup)
	if _, rejected := war.library().rejected[jobWarTestRoute]; !rejected {
		t.Fatal("the refused route loaded")
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpStatus, 0); !strings.Contains(reply, "Rejected routes: test") || !strings.Contains(reply, "leg 0 -> 1") {
		t.Fatalf("status = %q, want the rejected route and its leg", reply)
	}
	for _, at := range []string{"19:50:00", "20:00:00", "20:01:00"} {
		clock.at = jobWarTestClockAt(t, at)
		jobWarTickAt(war, clock)
	}
	if actor.spawns != 0 || war.run != nil {
		t.Fatalf("the rejected route ran (spawns %d)", actor.spawns)
	}
	for _, at := range []string{"20:51:00", "21:00:00"} {
		clock.at = jobWarTestClockAt(t, at)
		jobWarTickAt(war, clock)
	}
	if actor.spawns != 1 || war.run == nil || war.run.Route != "clean" {
		t.Fatalf("the clean route did not run (spawns %d)", actor.spawns)
	}
	// A reload waits for no run live.
	jobWarGMSays(t, war, clock, jobWarOpStop, 0)
	if reply := jobWarGMSays(t, war, clock, jobWarOpReload, 0); !strings.Contains(reply, "Rejected routes: test") {
		t.Fatalf("reload = %q, want the rejected route named", reply)
	}
}

/*
================
TestJobWarShippedRouteWalks

The shipped data file's routes load with the server's planner check
(the route tool's MonsterLegWalkable over the verified world
authority): none is rejected.
================
*/
func TestJobWarShippedRouteWalks(t *testing.T) {
	walkable := jobWarLegCheck(movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t)))
	lib, err := loadJobWarLibrary(filepath.Join("..", "..", "..", jobWarDefaultFile), nil, walkable)
	if err != nil {
		t.Fatalf("shipped data file: %v", err)
	}
	if len(lib.rejected) != 0 || len(lib.routes) == 0 {
		t.Fatalf("routes %d, rejected %v", len(lib.routes), lib.rejected)
	}
}

/*
================
TestJobWarDailyRunCapHoldsTheFourthRun

With dailyRunCap 3, a hunter rewarded in three runs that ended today
earns nothing in a fourth: the run makes no payout row for it.
================
*/
func TestJobWarDailyRunCapHoldsTheFourthRun(t *testing.T) {
	config := strings.Replace(jobWarTestConfig, `"radius": 600,`, `"radius": 600, "dailyRunCap": 3,`, 1)
	if config == jobWarTestConfig {
		t.Fatal("the test config has no radius line to extend")
	}
	file := jobWarTestFiles(t, config)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	storeDir := t.TempDir()
	seed, err := pjobwar.Open(storeDir, func() time.Time { return clock.at.Add(-2 * time.Hour) })
	if err != nil {
		t.Fatal(err)
	}
	var earlier []jobwar.Payout
	for _, id := range []string{"morning", "noon", "evening"} {
		seed.SaveRun(id, "test", uint8(jobwar.PhaseDone), []byte("{}"))
		earlier = append(earlier, jobwar.Payout{RunID: id, CharID: jobWarTestHunter, Account: "hunter",
			Role: jobwar.RoleHunter, Kind: jobwar.PayoutHunterBase, Reward: jobwar.Reward{Gold: 1}})
	}
	if err := seed.AddPayouts(earlier); err != nil {
		t.Fatal(err)
	}
	if err := seed.Close(); err != nil {
		t.Fatal(err)
	}
	war, _, _ := jobWarTestController(t, file, storeDir, clock)
	runID := jobWarRunToEnd(t, war, clock)
	war.work()
	for _, row := range war.store.Unpaid(jobWarTestHunter) {
		if row.RunID == runID {
			t.Fatalf("the capped hunter earned %+v in the fourth run", row)
		}
	}
}

/*
================
TestJobWarLoadSpillsFortyHeapsATick

A load of 234 heaps of 40 spills 40 heaps a tick, oldest load first:
six ticks for the first (the last one also starts the next load), and
the queue is empty once every heap is down. The attach handed the world
the goods' five-minute ground life.
================
*/
func TestJobWarLoadSpillsFortyHeapsATick(t *testing.T) {
	config := strings.Replace(jobWarTestConfig, `"rewards": {`, `"load": {"heaps": 234, "heapsMax": 234, "goodsQty": 40}, "rewards": {`, 1)
	file := jobWarTestFiles(t, config)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, _, world := jobWarTestController(t, file, t.TempDir(), clock)
	if world.lifetime != 5*time.Minute {
		t.Fatalf("goods ground life %v, want 5 minutes", world.lifetime)
	}
	war.drops = []jobWarPendingDrop{{gid: 7, runID: "first", left: 234}, {gid: 8, runID: "second", left: 10}}
	for tick, want := range []int{40, 80, 120, 160, 200, 240, 244, 244} {
		war.spillDrops(clock.at.UnixMilli())
		if len(world.drops) != want {
			t.Fatalf("tick %d: %d heaps down, want %d", tick+1, len(world.drops), want)
		}
	}
	if len(war.drops) != 0 {
		t.Fatalf("queue %+v left after every heap fell", war.drops)
	}
	for i, d := range world.drops {
		wantRun := "first"
		if i >= 234 {
			wantRun = "second"
		}
		if d.runID != wantRun || d.qty != 40 {
			t.Fatalf("heap %d = %+v, want %s's heap of 40", i, d, wantRun)
		}
	}
}

func TestJobWarAmbushCadence(t *testing.T) {
	clock := &jobWarTestClock{at: time.Now()}
	war, _, world := jobWarTestController(t, jobWarTestFiles(t, jobWarTestConfig), t.TempDir(), clock)
	war.run = &jobwar.Run{Phase: jobwar.PhaseRoad}
	at := simulation.Spawn{}
	h := jobwar.Sample{Alive: true, OpenWorld: true, Role: jobwar.RoleHunter, Dist: 600}
	all := []jobwar.Sample{h, h, h, h, h}
	war.escortAmbush(at, all, 0, false)
	due := war.nextAmbushMs
	if due < 60000 || due > 120000 {
		t.Fatal(due)
	}
	dead, far, other, thief := h, h, h, h
	dead.Alive = false
	far.Dist++
	other.OpenWorld = false
	thief.Role = jobwar.RoleThief
	war.escortAmbush(at, all, due-1, false)
	war.escortAmbush(at, []jobwar.Sample{dead, far, other, thief}, due, false)
	war.escortAmbush(at, []jobwar.Sample{h}, due, false)
	war.escortAmbush(at, all, due, false)
	war.escortAmbush(at, all, war.nextAmbushMs, false)
	war.escortAmbush(at, all, war.nextAmbushMs, true)
	war.run.Phase = jobwar.PhaseFerry
	war.escortAmbush(at, all, due*10, false)
	if len(world.ambushes) != 2 || world.ambushes[0] != 1 || world.ambushes[1] != jobWarMaxTier || war.nextAmbushMs != 0 {
		t.Fatal(world.ambushes)
	}
}
