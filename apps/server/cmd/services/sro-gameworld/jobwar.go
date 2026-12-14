/*
===========================================================================

jobwar.go - the Job War controller: install, boot, ledger, settlement

Port-only, not native (SRO_JOB_WAR, off by default; docs/features/
JOB_WAR.md). Off, nothing exists: no controller, no store, no hooks
(Runtime.JobWar stays nil), no tick, no teleport handler, and the GM
lane is the action runtime's alone.

On, the controller composes the pure rules (game/jobwar), the
persistent ledger (platform/jobwar), the action seams (action/
jobwar*.go) and the simulation actor (simulation/jobwar_actor.go):

  - jobwar.go: install, boot settlement, the store goroutine, the
    settlement and the shutdown (this file);
  - jobwar_tick.go: the simulation tick hook (schedule, Run.Tick, the
    events' notices and goods, the presence sample, the map sign);
  - jobwar_hooks.go: action.JobWarHooks over the run ledgers;
  - jobwar_actor.go: the simulation and world adapters;
  - jobwar_gm.go: the GM console (/LOADMONSTER of ref 22476).

One Behemoth per shard is an invariant: the schedule refuses
overlapping runs (jobwar.CheckOverlap), the scheduler and a GM start
only make a run while none is live, and a ferry crossing hands the same
run to a new gid. The simulation's job war switches (immunity,
attackers, damage) are shard-wide and belong to that one run.

Goroutines and locks:

  - the simulation tick (hook "job-war") owns the run, the walk, the
    schedule, the GM commands (queued by the GM lane), the map sign and
    the route recording. It never does store IO and never pays: it
    queues jobs and wakes the store goroutine.
  - the store goroutine (Run, in the ledgers' run group) is the only
    one that saves run snapshots (so a stored phase never goes back)
    and flushes (every 30 s, at each phase change, at each credit); it
    settles (Settle, AddPayouts) and pays (action.Runtime.PayJobWar,
    which takes the division lock: never on the tick, never under mu).
  - the action hooks (jobwar_hooks.go) run on action goroutines, maybe
    under the division lock or a door: they take mu briefly to find a
    ledger, then only the ledger's own mutex; they write their own rows
    through the store (a thief sale, a paid mark, the pending read).
  - mu guards the library (config and routes), the run states by id,
    the Behemoth's position, the job queue and the outbox. Nothing is
    called out of the controller while mu is held.

A data file that does not load never stops the gameworld: the event
stays idle (no schedule, no start), status names the load error, and
the ledgers are restored (boot) only once a reload loads a good file, so
a crashed run settles with real rewards, never the defaults.

The shutdown runs after the tick and the store goroutine have stopped:
the live run is interrupted (its Behemoth leaves) and settles with what
was acquired, then the store closes.

===========================================================================
*/
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/config/jobwar"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	pjobwar "opensro.online/server/internal/platform/jobwar"
)

// The controller's environment (JOB_WAR.md "Configuration"); the switch
// itself is monster.EnvJobWar.
const (
	// EnvJobWarFile names the data file (schedule, routes, rules, rewards).
	EnvJobWarFile = "SRO_JOB_WAR_FILE"
	// EnvJobWarDir names the ledger's directory; unset, the shard's state
	// directory (job honor's).
	EnvJobWarDir = "SRO_JOB_WAR_DIR"
	// EnvJobWarRecord names the file the GM route trace writes.
	EnvJobWarRecord = "SRO_JOB_WAR_RECORD"
	// EnvJobWarMarks names the file the GM marks append to.
	EnvJobWarMarks = "SRO_JOB_WAR_MARKS"
)

const (
	// jobWarFlushInterval is the store's periodic flush (JOB_WAR.md
	// "Payment and persistence": every 30 s).
	jobWarFlushInterval = 30 * time.Second
	// jobWarCommandQueue bounds the GM commands waiting for the tick.
	jobWarCommandQueue = 8
	msPerSecondJobWar  = 1000
	msPerMinuteJobWar  = 60 * msPerSecondJobWar
)

var (
	// jobWarDefaultFile is the shipped data file, module-relative like
	// config/mission-chat.json.
	jobWarDefaultFile = filepath.Join("config", "jobwar", "jobwar.json")
	// jobWarDefaultRecord and jobWarDefaultMarks are the GM recording
	// files, in the checkout's ignored temp/.
	jobWarDefaultRecord = filepath.Join("temp", "jobwar-record.txt")
	jobWarDefaultMarks  = filepath.Join("temp", "jobwar-marks.txt")
)

/*
================
jobWarSetup

Where the controller reads and writes, and its clocks: loc is the
shard-local zone the schedule reads (time.Local, as the siege and the
temple sanctums use), now the wall clock the store and the daily cap
read.
================
*/
type jobWarSetup struct {
	division                 string
	file, dir, record, marks string
	goods                    jobwar.GoodsCatalogue
	// walkable is the monster planner's leg check the routes are
	// validated with at load (jobWarLegCheck); nil accepts every leg.
	walkable jobwar.LegCheck
	// openStore opens the ledger; nil is platform/jobwar's Open (a test
	// stands a failing store in its place).
	openStore func(dir string, now func() time.Time) (jobWarStore, error)
	loc       *time.Location
	now       func() time.Time
}

/*
================
jobWarStore

The persistent ledger as the controller uses it (platform/jobwar.Store).
================
*/
type jobWarStore interface {
	SaveRun(id, route string, phase uint8, ledger []byte)
	AddPayouts(p []jobwar.Payout) error
	Flush() error
	OpenRuns() ([]pjobwar.RunRecord, error)
	RecentRuns(since time.Time) ([]pjobwar.RunRecord, error)
	AddThiefSale(runID string, sale jobwar.ThiefSale) error
	ThiefSales(runID string) ([]jobwar.ThiefSale, error)
	ThiefRows(runID string) ([]jobwar.Payout, error)
	Unpaid(charID int64) []jobwar.Payout
	MarkPaid(p jobwar.Payout, goldCredited int64, at time.Time) error
	GoldPaidToday(account string, day time.Time) int64
	RunsRewardedOn(day time.Time) (map[int64]int, error)
	Close() error
}

/*
================
jobWarLibrary

The parsed data file and every route it names, loaded together: a route
file that does not parse refuses the whole file. A route one of whose
legs the monster planner refuses is rejected alone (rejected names it
and its leg): it is not in routes, and its schedule slots are dropped
from cfg.Schedule, so it never runs while the others do.
================
*/
type jobWarLibrary struct {
	cfg      jobwar.Config
	routes   map[string][]jobwar.Waypoint
	rejected map[string]string
}

/*
================
jobWarRunState

One run the ledgers know: the live one, or a done one still inside its
sale window (its marked goods may still earn thief sale rewards). endedMs is
0 while the run is open. rewards and rc are the run's own, taken when it
was made: a reload never changes what a run pays. A done run is stored
as done only once settled (its payout rows written); until then the
store keeps openPhase, its last open phase, so a restart settles it
again (boot: OpenRuns).
================
*/
type jobWarRunState struct {
	ledger    *jobwar.Ledger
	route     string
	phase     jobwar.Phase
	openPhase jobwar.Phase
	settled   bool
	endedMs   int64
	rewards   jobwar.Rewards
	rc        jobwar.RouteConfig
}

/*
================
jobWarJobKind

What the store goroutine is asked to do.
================
*/
type jobWarJobKind uint8

const (
	// jobWarJobSettle: settle runID's ledger and pay its online earners.
	jobWarJobSettle jobWarJobKind = iota
	// jobWarJobPayOnline: pay runID's unpaid rows to its earners online
	// (the rows a thief sale after the run's end issued).
	jobWarJobPayOnline
	// jobWarJobBoot: restore the ledgers (boot) once a reload loaded the
	// data file the open failed to load.
	jobWarJobBoot
)

/*
================
jobWarJob

One unit of store goroutine work.
================
*/
type jobWarJob struct {
	kind  jobWarJobKind
	runID string
}

/*
================
jobWar

The controller. The fields above mu are set once (install, attach) or
owned by the tick; the ones below are guarded by mu.
================
*/
type jobWar struct {
	debug     *jobWarDebug // tick-owned, never persisted
	debugGame *gameplayPlane
	setup     jobWarSetup
	store     jobWarStore
	actor     jobWarActor
	world     jobWarWorld
	commands  chan jobWarCommand
	wake      chan struct{}
	// live is the live run's ledger, read by the simulation's AccountOf
	// under its own lock (no controller lock taken there).
	live atomic.Pointer[jobwar.Ledger]
	// restored: the boot restored the ledgers (open and recent runs). No
	// run is made before it (a restored run's id must be known first).
	restored atomic.Bool

	// Tick-owned.
	run          *jobwar.Run
	lastRunID    string
	stepAtMs     int64
	sampleAtMs   int64
	nextAmbushMs int64
	raid         simulation.CaravanRaid
	mapAtMs      int64
	mapShown     bool
	graceUntilMs int64
	drawn        int
	// drops are the loads still being spilled, jobWarDropBatch heaps a
	// tick (jobwar_tick.go spillDrops).
	drops []jobWarPendingDrop
	rec   jobWarRecorder
	// loadErr is why the data file did not load (nil once one did); the
	// event is idle while it is set. bootQueued: the boot ran at the open
	// or was queued for the store goroutine by a reload.
	loadErr    error
	bootQueued bool

	mu      sync.Mutex
	lib     jobWarLibrary
	runs    map[string]*jobWarRunState
	where   simulation.Spawn
	whereOK bool
	pending []jobWarJob
	outbox  []simulation.DivisionFrames
}

//============================================================================

/*
================
installJobWar

SRO_JOB_WAR on: opens the controller (store, data file, boot
settlement) and points the action runtime's hooks at it. The tick, the
GM console and the teleport are installed with the ticker and the hub
(installJobWarTick, jobWarGMPort, registerJobWarTeleport). A data file
that does not load leaves the event idle (openJobWar); only a store
that does not open refuses the boot.
================
*/
func installJobWar(application *gameWorldApplication, game *gameplayPlane, shardID string) error {
	if !monster.JobWarEnabled() {
		return nil
	}
	setup := jobWarSetup{
		division: game.divisionID, file: jobWarEnvPath(EnvJobWarFile, jobWarDefaultFile),
		dir:    jobWarEnvPath(EnvJobWarDir, store.DirForShardFromEnv(shardID)),
		record: jobWarEnvPath(EnvJobWarRecord, jobWarDefaultRecord), marks: jobWarEnvPath(EnvJobWarMarks, jobWarDefaultMarks),
		goods: func(codename string) (int, bool) {
			if game.deps == nil || game.deps.Items == nil {
				return 0, false
			}
			ref, ok := game.deps.Items.ItemRefByCodename(codename)
			if !ok || ref == nil {
				return 0, false
			}
			stack, _ := ref.NativeFields.Lookup("maxStack")
			return int(stack), true
		},
		walkable: jobWarLegCheck(game.water),
		loc:      time.Local, now: time.Now,
	}
	war, err := openJobWar(setup)
	if err != nil {
		return fmt.Errorf("job war: %w", err)
	}
	war.world = &runtimeJobWarWorld{division: game.divisionID, rt: game.items, deps: game.deps, presence: game.presence}
	game.jobWar = war
	application.ledgers.jobWar = war
	game.items.JobWar = jobWarHooks{war: war}
	// The H guide lists the Job War articles only on a shard that runs it.
	if game.deps != nil {
		game.deps.JobWar = true
	}
	simulation.JobWarLog.Infof("jobwar: ON (%s, port-only, not native), file %s, ledger in %s",
		monster.EnvJobWar, setup.file, filepath.Join(setup.dir, pjobwar.FileName))
	return nil
}

/*
================
jobWarEnvPath

An environment path, or fallback when unset.
================
*/
func jobWarEnvPath(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

/*
================
openJobWar

Loads the data file, opens the store and settles what a crash left
open (boot). The actor and the world come later (attach). A data file
that does not load is logged and leaves the event idle (jobWarIdle):
the boot waits for a reload that loads one, since a crashed run must
settle with the file's rewards.
================
*/
func openJobWar(setup jobWarSetup) (*jobWar, error) {
	if setup.loc == nil {
		setup.loc = time.Local
	}
	if setup.now == nil {
		setup.now = time.Now
	}
	if setup.openStore == nil {
		setup.openStore = func(dir string, now func() time.Time) (jobWarStore, error) {
			return pjobwar.Open(dir, now)
		}
	}
	lib, loadErr := loadJobWarLibrary(setup.file, setup.goods, setup.walkable)
	if loadErr != nil {
		simulation.JobWarLog.WithError(loadErr).Errorf("jobwar: data file %s not loaded; the event stays idle until /jobwar reload loads it", setup.file)
		lib = jobWarIdle()
	}
	st, err := setup.openStore(setup.dir, setup.now)
	if err != nil {
		return nil, err
	}
	war := &jobWar{
		setup: setup, store: st, lib: lib, runs: map[string]*jobWarRunState{},
		commands: make(chan jobWarCommand, jobWarCommandQueue), wake: make(chan struct{}, 1),
		loadErr: loadErr,
	}
	// Idle (loadErr), the boot waits for a reload that loads the file.
	if war.loadErr == nil {
		war.bootQueued = true
		if err := war.boot(); err != nil {
			_ = st.Close()
			return nil, err
		}
	}
	return war, nil
}

/*
================
jobWarIdle

The library of an event whose data file did not load: the defaults with
no route and no schedule, so nothing runs.
================
*/
func jobWarIdle() jobWarLibrary {
	return jobWarLibrary{cfg: jobwar.Defaults(), routes: map[string][]jobwar.Waypoint{}, rejected: map[string]string{}}
}

/*
================
jobWar.attach

Seats the simulation actor and the world, and applies the load
switches the data file sets.
================
*/
func (war *jobWar) attach(actor jobWarActor, world jobWarWorld) {
	war.actor, war.world = actor, world
	war.applySwitches(war.config().Load)
	actor.SetAccountOf(func(gid uint32) (string, bool) {
		if l := war.live.Load(); l != nil {
			return l.AccountOf(gid)
		}
		return "", false
	})
}

/*
================
jobWar.applySwitches

The simulation's load switches from lc, and the goods' ground life.
================
*/
func (war *jobWar) applySwitches(lc jobwar.LoadConfig) {
	if war.world != nil {
		war.world.SetGoodsLifetime(time.Duration(lc.GoodsLifetimeS) * time.Second)
	}
	if war.actor == nil {
		return
	}
	war.actor.SetDamagePercent(lc.DamagePct)
	war.actor.SetAttackerWindow(lc.GroupWindowS)
	war.actor.SetMinContribution(lc.MinContributionPct)
	war.actor.SetArea(lc.Area)
}

/*
================
loadJobWarLibrary

Parses the data file and every route file it names (relative to the
data file), refuses a schedule whose runs overlap, and checks every
walked leg of every route with walkable (the route tool's planner): a
refused route is rejected alone and logged with its leg.
================
*/
func loadJobWarLibrary(path string, goods jobwar.GoodsCatalogue, walkable jobwar.LegCheck) (jobWarLibrary, error) {
	read := os.ReadFile
	raw, err := read(path)
	// Only a missing implicit default uses the bundle. A bad override, a
	// malformed config or a missing external route must still fail loudly.
	if path == jobWarDefaultFile && errors.Is(err, os.ErrNotExist) && strings.TrimSpace(os.Getenv(EnvJobWarFile)) == "" {
		path = "jobwar.json"
		read = func(name string) ([]byte, error) { return jobwarconfig.Files.ReadFile(filepath.ToSlash(name)) }
		raw, err = read(path)
	}
	if err != nil {
		return jobWarLibrary{}, err
	}
	cfg, err := jobwar.ParseConfig(raw, goods)
	if err != nil {
		return jobWarLibrary{}, err
	}
	lib := jobWarLibrary{cfg: cfg, routes: make(map[string][]jobwar.Waypoint, len(cfg.Routes)), rejected: map[string]string{}}
	durations := make(map[string]time.Duration, len(cfg.Routes))
	for name, rc := range cfg.Routes {
		file := rc.File
		if !filepath.IsAbs(file) {
			file = filepath.Join(filepath.Dir(path), file)
		}
		data, err := read(file)
		if err != nil {
			return jobWarLibrary{}, fmt.Errorf("route %q: %w", name, err)
		}
		route, err := jobwar.ParseRoute(data)
		if err != nil {
			return jobWarLibrary{}, fmt.Errorf("route %q: %w", name, err)
		}
		durations[name] = jobwar.EstimateDuration(route, rc.Speed, rc.FerryWaitS)
		if walkable != nil {
			if err := jobwar.ValidateRoute(route, walkable); err != nil {
				lib.rejected[name] = err.Error()
				simulation.JobWarLog.WithError(err).Errorf("jobwar: route %q rejected; its schedule slots do not run", name)
				continue
			}
		}
		lib.routes[name] = route
	}
	if err := jobwar.CheckOverlap(cfg, durations); err != nil {
		return jobWarLibrary{}, err
	}
	kept := make([]jobwar.Slot, 0, len(cfg.Schedule))
	for _, slot := range cfg.Schedule {
		if _, ok := lib.routes[slot.Route]; ok {
			kept = append(kept, slot)
		}
	}
	lib.cfg.Schedule = kept
	return lib, nil
}

/*
================
jobWarLibrary.rejectedLine

The rejected routes for a GM reply ("" when none).
================
*/
func (lib jobWarLibrary) rejectedLine() string {
	if len(lib.rejected) == 0 {
		return ""
	}
	names := make([]string, 0, len(lib.rejected))
	for name := range lib.rejected {
		names = append(names, name)
	}
	sort.Strings(names)
	parts := make([]string, 0, len(names))
	for _, name := range names {
		parts = append(parts, name+": "+lib.rejected[name])
	}
	return " Rejected routes: " + strings.Join(parts, "; ") + "."
}

/*
================
jobWarLibrary.routeNames

The library's routes by name, sorted: the GM's route index counts in
this order (1-based).
================
*/
func (lib jobWarLibrary) routeNames() []string {
	names := make([]string, 0, len(lib.routes))
	for name := range lib.routes {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

/*
================
jobWar.config

A copy of the config in force.
================
*/
func (war *jobWar) config() jobwar.Config {
	war.mu.Lock()
	defer war.mu.Unlock()
	return war.lib.cfg
}

/*
================
jobWar.library

A copy of the library in force (its maps are never written after load).
================
*/
func (war *jobWar) library() jobWarLibrary {
	war.mu.Lock()
	defer war.mu.Unlock()
	return war.lib
}

//============================================================================

/*
================
jobWar.boot

A run the store still holds open was cut by a crash or a kill: it is
settled as interrupted (JOB_WAR.md "Lifecycle": with what was acquired;
no Behemoth is ever spawned for it), its earners paid at their next
world entry. The done runs still inside the sale window get their
ledgers back, so their marked goods keep earning thief sales. Runs
at the open, or later on the store goroutine (jobWarJobBoot) when the
open could not load the data file; restored is set once it succeeds.
================
*/
func (war *jobWar) boot() error {
	cfg := war.config()
	nowMs := war.setup.now().UnixMilli()
	open, err := war.store.OpenRuns()
	if err != nil {
		return fmt.Errorf("open runs: %w", err)
	}
	for _, rec := range open {
		ledger, err := jobwar.RestoreLedger(rec.Ledger, cfg, cfg.Routes[rec.Route])
		if err != nil {
			simulation.JobWarLog.WithError(err).Errorf("jobwar: run %s unreadable, left open", rec.ID)
			continue
		}
		if err := war.restoreThiefSales(rec.ID, ledger); err != nil {
			return err
		}
		ledger.MarkArrived(nowMs)
		war.mu.Lock()
		war.runs[rec.ID] = &jobWarRunState{ledger: ledger, route: rec.Route, phase: jobwar.PhaseDone,
			openPhase: jobwar.Phase(rec.Phase), endedMs: nowMs, rewards: cfg.Rewards, rc: cfg.Routes[rec.Route]}
		war.mu.Unlock()
		simulation.JobWarLog.Infof("jobwar: run %s was cut by a restart; settled as interrupted", rec.ID)
		if err := war.settle(rec.ID); err != nil {
			// Still stored open: the store goroutine retries, and so would
			// the next boot.
			simulation.JobWarLog.WithError(err).Errorf("jobwar: run %s settlement not written; retried", rec.ID)
			war.requeue(jobWarJob{kind: jobWarJobSettle, runID: rec.ID})
		}
	}
	since := war.setup.now().Add(-time.Duration(cfg.SaleWindowMinutes) * time.Minute)
	recent, err := war.store.RecentRuns(since)
	if err != nil {
		return fmt.Errorf("recent runs: %w", err)
	}
	for _, rec := range recent {
		if war.known(rec.ID) {
			continue
		}
		ledger, err := jobwar.RestoreLedger(rec.Ledger, cfg, cfg.Routes[rec.Route])
		if err != nil {
			simulation.JobWarLog.WithError(err).Warnf("jobwar: run %s unreadable, its sale window is lost", rec.ID)
			continue
		}
		if err := war.restoreThiefSales(rec.ID, ledger); err != nil {
			return err
		}
		// Settled before the restart: a sale whose row a crash lost is
		// owed now, paid at its earners' next world entry.
		if owed := ledger.IssueThiefDeltas(cfg.Rewards.ThiefSale); len(owed) > 0 {
			if err := war.store.AddPayouts(owed); err != nil {
				simulation.JobWarLog.WithError(err).Warn("jobwar: owed thief rows pending; the next flush writes them")
			}
		}
		war.mu.Lock()
		war.runs[rec.ID] = &jobWarRunState{ledger: ledger, route: rec.Route, phase: jobwar.PhaseDone, settled: true,
			endedMs: rec.EndedAt.UnixMilli(), rewards: cfg.Rewards, rc: cfg.Routes[rec.Route]}
		war.mu.Unlock()
	}
	war.restored.Store(true)
	return nil
}

/*
================
jobWar.restoreThiefSales

A restored ledger gets back what a crash took from it before its next
flush: the thief sales written through past its last sale (replayed),
then the thief-sale rows written through (kept), so it neither loses a
sale nor issues or credits a row twice.
================
*/
func (war *jobWar) restoreThiefSales(runID string, ledger *jobwar.Ledger) error {
	sales, err := war.store.ThiefSales(runID)
	if err != nil {
		return fmt.Errorf("run %s thief sales: %w", runID, err)
	}
	ledger.ReplayThiefSales(sales)
	rows, err := war.store.ThiefRows(runID)
	if err != nil {
		return fmt.Errorf("run %s thief rows: %w", runID, err)
	}
	ledger.KeepThiefRows(rows)
	return nil
}

//============================================================================

/*
================
jobWar.Run

The store goroutine: the periodic flush, and whatever the tick or a
hook queued (wake). Returns when ctx ends; the shutdown (Close) does
the last work.
================
*/
func (war *jobWar) Run(ctx context.Context) {
	ticker := time.NewTicker(jobWarFlushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-war.wake:
		}
		war.work()
	}
}

/*
================
jobWar.signal

Wakes the store goroutine (a flush is due, or a job was queued); never
blocks.
================
*/
func (war *jobWar) signal() {
	select {
	case war.wake <- struct{}{}:
	default:
	}
}

/*
================
jobWar.enqueue

Queues one job for the store goroutine and wakes it.
================
*/
func (war *jobWar) enqueue(job jobWarJob) {
	war.mu.Lock()
	war.pending = append(war.pending, job)
	war.mu.Unlock()
	war.signal()
}

/*
================
jobWar.requeue

Puts a job back for a later pass without waking the store goroutine: a
failed settlement is retried at the next periodic flush, not in a loop.
================
*/
func (war *jobWar) requeue(job jobWarJob) {
	war.mu.Lock()
	defer war.mu.Unlock()
	war.pending = append(war.pending, job)
}

/*
================
jobWar.work

One pass of the store goroutine: the queued jobs in order, then the
flush and the prune of the runs whose sale window closed.
================
*/
func (war *jobWar) work() {
	war.mu.Lock()
	jobs := war.pending
	war.pending = nil
	war.mu.Unlock()
	for _, job := range jobs {
		switch job.kind {
		case jobWarJobSettle:
			if err := war.settle(job.runID); err != nil {
				simulation.JobWarLog.WithError(err).Errorf("jobwar: run %s settlement not written; retried at the next flush", job.runID)
				war.requeue(job)
				continue
			}
			war.payOnline(job.runID)
		case jobWarJobPayOnline:
			war.payOnline(job.runID)
		case jobWarJobBoot:
			if err := war.boot(); err != nil {
				simulation.JobWarLog.WithError(err).Error("jobwar: ledgers not restored; retried at the next flush")
				war.requeue(job)
			}
		}
	}
	if err := war.flush(); err != nil {
		simulation.JobWarLog.WithError(err).Warn("jobwar: flush failed; retried at the next one")
	}
	war.prune(war.setup.now().UnixMilli())
}

/*
================
jobWar.flush

Saves every known run's snapshot and writes the store. Only the store
goroutine (and the boot and shutdown, when it does not run) saves, so a
run's phase never goes backwards in the store.
================
*/
func (war *jobWar) flush() error {
	type saved struct {
		id    string
		state jobWarRunState
	}
	war.mu.Lock()
	states := make([]saved, 0, len(war.runs))
	for id, st := range war.runs {
		state := *st
		// A done run is stored done only once its rows are written:
		// until then it keeps its last open phase, so a crash leaves it
		// to the boot's settlement.
		if state.phase == jobwar.PhaseDone && !state.settled {
			state.phase = state.openPhase
		}
		// A run not yet departed is not saved: a restart before its
		// departure makes it again instead of settling an empty run.
		if state.phase != jobwar.PhaseAnnounced {
			states = append(states, saved{id: id, state: state})
		}
	}
	war.mu.Unlock()
	for _, s := range states {
		snapshot, err := s.state.ledger.Snapshot()
		if err != nil {
			simulation.JobWarLog.WithError(err).Errorf("jobwar: run %s snapshot refused", s.id)
			continue
		}
		war.store.SaveRun(s.id, s.state.route, uint8(s.state.phase), snapshot)
	}
	return war.store.Flush()
}

/*
================
jobWar.prune

Forgets the done runs whose sale window closed: their goods sell
natively and earn nothing (JOB_WAR.md "Goods marker": expired run). A
run ends after its arrival, so its end plus the window covers it.
================
*/
func (war *jobWar) prune(nowMs int64) {
	windowMs := int64(war.config().SaleWindowMinutes) * msPerMinuteJobWar
	war.mu.Lock()
	defer war.mu.Unlock()
	for id, st := range war.runs {
		// An unsettled run stays: its settlement is still to be retried.
		if st.phase == jobwar.PhaseDone && st.settled && nowMs > st.endedMs+windowMs {
			delete(war.runs, id)
		}
	}
}

/*
================
jobWar.settle

Writes runID's payout rows (written through; a duplicate from a retry is
ignored by the store), with the rewards the run was made with, and only
then lets the run be stored done (settled) and flushes. A failed write
leaves the run stored open: the caller retries, and a crash leaves it to
the boot. Logs the balancing summary.
================
*/
func (war *jobWar) settle(runID string) error {
	war.mu.Lock()
	st := war.runs[runID]
	var rewards jobwar.Rewards
	if st != nil {
		rewards = st.rewards
	}
	war.mu.Unlock()
	if st == nil {
		return fmt.Errorf("run %s unknown", runID)
	}
	payouts := jobwar.Settle(st.ledger, rewards)
	if err := war.store.AddPayouts(payouts); err != nil {
		return err
	}
	war.mu.Lock()
	st.settled = true
	war.mu.Unlock()
	if err := war.flush(); err != nil {
		simulation.JobWarLog.WithError(err).Warn("jobwar: flush after the settlement failed; retried at the next one")
	}
	hunters, thieves := 0, 0
	for _, e := range st.ledger.Earners() {
		switch e.Role {
		case jobwar.RoleHunter:
			hunters++
		case jobwar.RoleThief:
			thieves++
		}
	}
	simulation.JobWarLog.WithFields(log.Fields{"run": runID, "hunters": hunters, "thieves": thieves, "payouts": len(payouts)}).
		Info("jobwar: run settled")
	return nil
}

/*
================
jobWar.payOnline

Pays runID's unpaid rows to its earners online now; the others are paid
at their next world entry (action jobWarEntryFrames).
================
*/
func (war *jobWar) payOnline(runID string) {
	war.mu.Lock()
	st := war.runs[runID]
	war.mu.Unlock()
	if st == nil || war.world == nil {
		return
	}
	for _, e := range st.ledger.Earners() {
		c, online := war.world.Online(e.CharID)
		if !online {
			continue
		}
		for _, p := range war.store.Unpaid(e.CharID) {
			if p.RunID == runID {
				war.deliver(e.CharID, war.world.Pay(c, p))
			}
		}
	}
}

/*
================
jobWar.deliver

Frames for one character, sent by the next tick (outbox).
================
*/
func (war *jobWar) deliver(charID int64, frames []wire.Frame) {
	if len(frames) == 0 {
		return
	}
	out := jobWarFrames(frames)
	war.mu.Lock()
	defer war.mu.Unlock()
	war.outbox = append(war.outbox, simulation.DivisionFrames{DivisionID: war.setup.division, OnlyCharacterID: charID, Frames: out})
}

// Keep the scene's item reference keys on both rewards and public drops.
func jobWarFrames(frames []wire.Frame) []simulation.Frame {
	out := make([]simulation.Frame, 0, len(frames))
	for _, frame := range frames {
		out = append(out, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload, Current: frame.Current, Scope: frame.Scope, OnceKey: frame.OnceKey})
	}
	return out
}

/*
================
jobWar.Close

The shutdown, after the tick and the store goroutine stopped: the live
run is interrupted and settled with what it acquired, then the store
flushes and closes.
================
*/
func (war *jobWar) Close() error {
	if war.run != nil && war.actor != nil {
		war.handle(war.run.Interrupt(war.actor, jobwar.EndShutdown), war.setup.now().UnixMilli())
	}
	war.work()
	err := war.store.Close()
	if err != nil {
		return errors.Join(errors.New("job war: store close"), err)
	}
	return nil
}
