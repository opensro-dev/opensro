/*
===========================================================================

tick.go - the simulation tick: legs, hooks and frame routing

The Ticker drives each 100 ms step: it prepares the division work,
runs the before-hooks, fans the divisions out to their shard workers,
then runs the hooks. The types it exchanges with its owners live in
tick_contract.go.

===========================================================================
*/

package simulation

import (
	"context"
	"runtime/debug"
	"strconv"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/item/wire"
)

const (
	// shardHashOffset and shardHashPrime are the 32-bit FNV-1a basis and
	// prime: a division's shard is a stable hash of its id.
	shardHashOffset = uint32(2166136261)
	shardHashPrime  = uint32(16777619)
)

/*
==================
Ticker

Ticker is the server push tick: the capability the HTTP GET/POST transport
never had and the reason for the migration. Each tick it

 1. pushes one 0x30E3 patrol move per roster NPC to each NPC-enabled
    session (the exact bytes the reference npc-tick pull seam served, now
    server-driven with a server-clock tick index);
 2. sends each viewer of a moving player its new path once, as the
    native 0xB738 (peer_motion.go); the port-only position stream
    (SRO_POSITION_STREAM, position_stream.go) adds the per-tick 0x30E3
    sample and the 0xB2F5 at arrival;
 3. pushes the player character-appearance rows (the once-open GO-4 lane,
    closed by runPeerVisibility): one 0x30D7 CICUser spawn row per
    (viewer, peer) pair when a same-division peer first becomes visible,
    and one 0x36AB despawn when its session leaves. This is what resolves
    the leg-2/3 mover gids into visible CICUsers - before a spawn row
    lands the client parks the unresolved gid in the object-track table,
    which is the native 0x30E3 behavior.

==================
*/
type Ticker struct {
	Source SessionSource
	Push   Pusher
	Roster []NpcDef
	// WorldNpcs names the runtime objects standing in one world instance
	// (quest gates and static world NPCs, action/worldnpc.go). That world's
	// sessions' NPC scope pass publishes them beside the static roster, as
	// a list of their own (npc_world.go). The tick asks once per world, so
	// every session of a world reads the same answer. Nil means none.
	WorldNpcs func(division string, world uint32) []NpcDef
	// RosterAt: Roster or its seasonal look variant (npc_looks.go).
	RosterAt func(nowMs int64) []NpcDef
	Interval time.Duration
	// ShardCount is the fixed worker count. Values <= 0 use
	// DefaultTickShards. Division IDs are assigned by a stable hash.
	ShardCount int
	Now        Clock
	// Hooks run once at the end of every coordinated tick (see TickHook).
	Hooks []NamedTickHook
	// BeforeHooks settle already accepted monster actions before division AI
	// makes another decision at this clock. They run on the coordinator and
	// use the same scoped publication path as end-of-tick hooks.
	BeforeHooks []NamedTickHook
	// Monsters is the monster mover + scope-stream leg (monstertick.go).
	// Wired whenever the population is enabled, which is the DEFAULT;
	// nil only under the MISSION_SPAWN_MONSTERS=0 kill switch (then the
	// leg costs nothing).
	Monsters *MonsterMoverOps
	// PlayerMap enables the beta world map roster leg (playermap.go).
	PlayerMap bool
	// PlayerMapGM and PlayerMapAgents add the AI caravan agents to a GM
	// viewer's roster (playermap.go gmRoster); nil adds nothing.
	PlayerMapGM     func(divisionID string, characterID int64) bool
	PlayerMapAgents func(divisionID string) []wire.BetaMapPlayer
	// RuntimeObject names the gids of port-only server-owned actors (the
	// AI caravans, SRO_AI_CARAVANS) and their transports. Their routed
	// frames reach the viewers whose published objects hold them, as a
	// ground item's do; no peer lane ever shows them. Nil, the default and
	// the native world, means none.
	RuntimeObject func(gid uint32) bool
	// PositionStream is SRO_POSITION_STREAM (position_stream.go):
	// port-only, not native. False, the default, is the native fan-out.
	PositionStream bool
	// ItemReferences returns the item reference deltas a viewer receives
	// before a peer's spawn row names those items (peervis.go); nil sends
	// none.
	ItemReferences func(ids []uint32) []Frame
	// Parties returns the division's live parties as member-gid groups
	// (peer_visibility.go). It is consulted only while a GM-invisible
	// character is in the division; nil means no party knowledge, and an
	// invisible character is then shown to no other player.
	Parties func(division string) []PeerParty
	// ReplaySnapshot completes and wraps a requested replay snapshot
	// (replay_snapshot.go; port-only, custom). nil, the feature is off.
	ReplaySnapshot func(ReplaySnapshotScene) (Frame, bool)
	// StallReport is how long a tick runs before the watchdog logs what it
	// is doing (tick_watchdog.go). Values <= 0 use DefaultTickStallReport.
	StallReport time.Duration
	// StallExit is how long one tick may stay stuck before the watchdog
	// writes a dump file to StallDumpDir and exits the process so the
	// supervisor restarts it (tick_watchdog.go). Zero never exits.
	StallExit    time.Duration
	StallDumpDir string
	// exit ends the process after a stall dump; nil is os.Exit.
	exit  func(code int)
	watch tickWatch
	// PhaseObserver receives each tick's phase durations and slow hooks
	// (tick_timing.go); nil records nothing.
	PhaseObserver func(TickTiming)
	// Trace, when set, records the tick's zone timeline and hands a
	// slow tick's rendered trace to TraceSink at tick end
	// (ticktrace.go, #2301). Nil records nothing - the default, and
	// the disarmed cost at every zone point. Production wiring arms
	// it from SRO_TICK_TRACE.
	Trace *TickTracer
	// TraceSink receives one slow tick's rendered trace. Nil drops
	// the render.
	TraceSink func(TickTrace)
	// Zones, when set, totals every zone's exact time and count
	// (zone_ledger.go, #2824) for /transport/metrics tick_zones.
	// Production wiring always sets it; nil records nothing.
	Zones *ZoneLedger
	// Commit is the authority's per-tick batch (tick_commit.go).
	Commit TickCommit
	clock  tickClock
	// flight is the rolling tick flight recorder (tick_flight.go,
	// #3226): always on, it dumps its window to the log when a tick
	// runs over budget.
	flight tickFlightRecorder
	// tickPlayers is how many sessions the running tick serves,
	// stamped by prepareTick for the flight recorder.
	tickPlayers int

	// tickIndex is the coordinator-owned server-clock tick counter fed to
	// the patrol function.
	tickIndex int64
	// states is coordinator-owned. Each value is used only by the worker that
	// owns its division, so hot-path state needs no cross-shard mutex.
	states map[string]*divisionTickState
	// The preparation scratch below is coordinator-owned and kept between
	// ticks: the drained-resume set, the live-division set, the division
	// work list and the session order. The order is rebuilt only when
	// session membership changes (attach/detach); a tick whose snapshot
	// carries the same sessions is placed into the kept order instead of
	// re-sorted. Nothing here outlives the tick that filled it: the work
	// list and the resumed set are consumed synchronously before the next
	// prepareTick runs.
	resumedScratch map[string]bool
	liveScratch    map[string]bool
	workScratch    []divisionTickWork
	orderKeys      []sessionOrderKey
	orderIndex     map[sessionOrderKey]int
	orderScratch   []int
	orderUsed      []bool
	orderValues    []SessionSnapshot
	done           chan struct{}
	once           sync.Once

	// snapshotScratch is the drained replay-snapshot requests, by scene
	// (replay_snapshot.go), kept between ticks like resumedScratch.
	snapshotScratch map[string]ReplaySnapshotRequest
	// labels is the tick goroutine's open-zone pprof label
	// (zone_labels.go); stepRestores caches, per label a step
	// replaces, the closer that puts it back (tick goroutine only).
	labels       labelScope
	stepRestores map[context.Context]func()
}

/*
================
divisionTickState
================
*/
type divisionTickState struct {
	settled             map[string]int64
	npcScope            NpcScopeBuffer
	shownPeers          map[string]map[uint32]bool
	peerPaths           map[string]map[uint32]peerPath
	peerVisibilityKeys  []peerVisibilityKey
	peerVisibilityValid bool
	shownCOS            map[string]map[uint32]shownCOS
	monsters            *MonsterMoverOps
	playerMapDueMs      int64
	// peerWatchers is shownPeers inverted, kept where shownPeers changes
	// (peer_visibility.go); moverPaths is each mover's last fanned-out
	// path (peer_motion.go). The rest is the visibility pass's scratch.
	peerWatchers       map[uint32]map[string]struct{}
	peerChangedViewers map[string]struct{}
	moverPaths         map[uint32]peerPath
	crossers           []int
	faceless           []int
	candidates         []int
	liveGids           map[uint32]bool
	sessionIndexes     map[string]int
	sessionIndexValid  bool

	cosWatchers      map[uint32]map[string]struct{}
	cosViewerKeys    []cosViewerKey
	cosActorKeys     []cosActorKey
	cosNextActorKeys []cosActorKey
	cosActors        []cosActor
	cosDirtyViewers  []bool
	cosPresent       map[uint32]bool
	cosCandidates    []int
	cosHeads         map[peerInterestKey]int
	cosNext          []int
	cosViewerHeads   map[peerInterestKey]int
	cosViewerNext    []int
	cosPrevByGID     map[uint32]cosActorKey
	cosValid         bool

	routeSessionIdx   map[string]int
	routeCharFirstIdx map[int64]int
	routeDupChars     bool
	routeCOSOwnerIdx  map[uint32]int
	routeDupCOSOwners bool
	routeTargets      []int
	routeIndexValid   bool

	// worldNpcs is each world's own NPC list as this tick read it, and
	// worldNpcScope the scope scratch of the pass over it (npc_world.go).
	worldNpcs     map[uint32]*worldNpcList
	worldNpcScope NpcScopeBuffer
}

/*
================
divisionTickWork
================
*/
type divisionTickWork struct {
	divisionID string
	sessions   []SessionSnapshot
	state      *divisionTickState
	// resumed is the tick-wide set of resumed scene identities
	// (prepareTick's drain), shared by every division's work.
	resumed map[string]bool
	// snapshots is the tick-wide set of replay-snapshot requests
	// (replay_snapshot.go), shared like resumed.
	snapshots map[string]ReplaySnapshotRequest
}

/*
================
shardTickBatch
================
*/
type shardTickBatch struct {
	tick  int64
	nowMs int64
	work  []divisionTickWork
	done  chan struct{}
}

// NewTicker wires a Ticker with the production cadence. The composition root
// must install the same validated NPC roster used by enter-world bootstrap.
/*
================
NewTicker
================
*/
func NewTicker(source SessionSource, push Pusher) *Ticker {
	return &Ticker{
		Source:     source,
		Push:       push,
		Interval:   DefaultTickInterval,
		ShardCount: DefaultTickShards,
		Now:        time.Now,
		done:       make(chan struct{}),
	}
}

// Done closes after Run has stopped and joined every shard worker.
/*
================
Done
================
*/
func (t *Ticker) Done() <-chan struct{} {
	return t.done
}

/*
==================
Run

Run drives one aligned coordinator clock and a fixed division-sharded
worker set until ctx is done. time.Ticker's single-slot channel coalesces
overruns: the scheduler never builds a catch-up queue.
==================
*/
func (t *Ticker) Run(ctx context.Context) {
	t.once.Do(func() {
		defer close(t.done)
		t.run(ctx)
	})
}

/*
================
run
================
*/
func (t *Ticker) run(ctx context.Context) {
	interval := t.Interval
	if interval <= 0 {
		interval = DefaultTickInterval
	}
	shardCount := t.ShardCount
	if shardCount <= 0 {
		shardCount = DefaultTickShards
	}

	inboxes := make([]chan shardTickBatch, shardCount)
	var workers sync.WaitGroup
	workers.Add(shardCount)
	for i := range inboxes {
		inboxes[i] = make(chan shardTickBatch)
		go func(index int, inbox <-chan shardTickBatch) {
			defer workers.Done()
			t.runShard(ctx, index, inbox)
		}(i, inboxes[i])
	}

	go t.watchStalls(ctx)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	defer workers.Wait()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			t.runScheduledTick(ctx, now.UnixMilli(), inboxes)
		}
	}
}

/*
================
runShard
================
*/
func (t *Ticker) runShard(ctx context.Context, index int, inbox <-chan shardTickBatch) {
	// This worker's own open-zone label and timeline lane
	// (zone_labels.go).
	scope := labelScope{track: shardTrackPrefix + strconv.Itoa(index)}
	for {
		select {
		case <-ctx.Done():
			return
		case batch := <-inbox:
			for _, work := range batch.work {
				t.runDivision(&scope, work, batch.tick, batch.nowMs)
			}
			close(batch.done)
		}
	}
}

/*
==================
recoverTickPanic

recoverTickPanic logs a recovered tick panic with its stack and lets the
coordinator and shard workers live on: a panic in one division, hook, or
session must cost at most that scope, never the process.
==================
*/
func recoverTickPanic(scope string) {
	if r := recover(); r != nil {
		log.Errorf("simulation: %s panicked (recovered, ticker continues): %v\n%s", scope, r, debug.Stack())
	}
}

/*
==================
RunTick

RunTick executes one coordinated tick synchronously. It is exposed for
deterministic tests and maintenance callers; production Run uses the same
prepared division work on the fixed shard workers.
==================
*/
func (t *Ticker) RunTick(nowMs int64) {
	defer recoverTickPanic("tick")
	t.watch.begin(time.Now())
	defer func() { t.watch.end(time.Now()) }()
	t.clock.begin(t.timingNow())
	t.traceBegin()
	defer t.observePhases()
	// Deferred after observePhases so it closes first: every zone of
	// the tick, the commit flush included, ends inside phase:total.
	defer t.zone(ZoneKindPhase, "total").End()
	defer t.beginTickOutput()()

	prepare := t.zone(ZoneKindPhase, "prepare")
	tick, work := t.prepareTick()
	prepare.End()
	span := t.zone(ZoneKindPhase, "before_hooks")
	t.runHookList(t.BeforeHooks, ZoneKindBeforeHook, nowMs, work)
	span.End()
	t.watch.phase.Store(tickPhaseDivisions)
	t.clock.enterDivisions(t.timingNow())
	span = t.zone(ZoneKindPhase, "divisions")
	for _, division := range work {
		t.runDivision(&t.labels, division, tick, nowMs)
	}
	span.End()
	t.watch.phase.Store(tickPhaseHooks)
	t.clock.enterHooks(t.timingNow())
	span = t.zone(ZoneKindPhase, "hooks")
	t.runHooks(nowMs, work)
	span.End()
}

/*
================
runScheduledTick
================
*/
func (t *Ticker) runScheduledTick(ctx context.Context, nowMs int64, inboxes []chan shardTickBatch) {
	defer recoverTickPanic("scheduled tick")
	t.watch.begin(time.Now())
	defer func() { t.watch.end(time.Now()) }()
	t.clock.begin(t.timingNow())
	t.traceBegin()
	defer t.observePhases()
	// Deferred after observePhases so it closes first: every zone of
	// the tick, the commit flush included, ends inside phase:total.
	defer t.zone(ZoneKindPhase, "total").End()
	defer t.beginTickOutput()()

	prepare := t.zone(ZoneKindPhase, "prepare")
	tick, work := t.prepareTick()
	prepare.End()
	span := t.zone(ZoneKindPhase, "before_hooks")
	t.runHookList(t.BeforeHooks, ZoneKindBeforeHook, nowMs, work)
	span.End()
	t.watch.phase.Store(tickPhaseDivisions)
	t.clock.enterDivisions(t.timingNow())
	span = t.zone(ZoneKindPhase, "divisions")
	batches := make([]shardTickBatch, len(inboxes))
	for i := range batches {
		batches[i] = shardTickBatch{tick: tick, nowMs: nowMs, done: make(chan struct{})}
	}
	for _, division := range work {
		owner := tickShardForDivision(division.divisionID, len(inboxes))
		batches[owner].work = append(batches[owner].work, division)
	}

	dispatched := make([]shardTickBatch, 0, len(batches))
	for i, batch := range batches {
		if len(batch.work) == 0 {
			continue
		}
		select {
		case <-ctx.Done():
			for _, sent := range dispatched {
				<-sent.done
			}
			return
		case inboxes[i] <- batch:
			dispatched = append(dispatched, batch)
		}
	}
	for _, batch := range dispatched {
		<-batch.done
	}
	span.End()
	if ctx.Err() == nil {
		t.watch.phase.Store(tickPhaseHooks)
		t.clock.enterHooks(t.timingNow())
		span = t.zone(ZoneKindPhase, "hooks")
		t.runHooks(nowMs, work)
		span.End()
	}
}

/*
================
tickShardForDivision
================
*/
func tickShardForDivision(divisionID string, shardCount int) int {
	hash := shardHashOffset
	for i := 0; i < len(divisionID); i++ {
		hash ^= uint32(divisionID[i])
		hash *= shardHashPrime
	}
	return int(hash % uint32(shardCount))
}

/*
================
cloneMonsterMoverOps
================
*/
func cloneMonsterMoverOps(source *MonsterMoverOps) *MonsterMoverOps {
	if source == nil {
		return nil
	}
	clone := *source
	clone.scopeViewers = nil
	clone.scopeWatchers = nil
	clone.scopeSlots = nil
	clone.breachLogged = nil
	clone.legViewers = nil
	clone.legLive = nil
	clone.legSessionBacking = nil
	clone.legSessionIndexBacking = nil
	clone.legDivisionSet = nil
	return &clone
}

/*
================
runDivision
================
*/
func (t *Ticker) runDivision(scope *labelScope, work divisionTickWork, tick, nowMs int64) {
	defer recoverTickPanic("division " + work.divisionID)
	started := t.timingNow()
	defer func() { t.clock.timeDivision(work.divisionID, t.timingNow().Sub(started)) }()

	defer t.zoneIn(scope, ZoneKindDivision, work.divisionID).End()

	live := make(map[string]bool, len(work.sessions))
	for _, session := range work.sessions {
		live[session.SessionID] = true
	}
	// Each leg is a watchdog step: a starved tick that still finishes legs
	// is slow, not stuck (tick_watchdog.go).
	span := t.zoneIn(scope, ZoneKindSub, "peerVisibility")
	t.runPeerVisibility(work.state, nowMs, work.sessions, live)
	span.End()
	t.watch.step()
	span = t.zoneIn(scope, ZoneKindSub, "peerCOSVisibility")
	t.runPeerCOSVisibility(work.state, nowMs, work.sessions, live)
	span.End()
	t.watch.step()
	span = t.zoneIn(scope, ZoneKindSub, "playerMap")
	t.runPlayerMap(work.state, nowMs, work.sessions)
	span.End()
	t.watch.step()
	span = t.zoneIn(scope, ZoneKindSub, "sessionLegs")
	for _, session := range work.sessions {
		t.runSessionLegs(work.state, session, tick, nowMs)
		t.watch.step()
	}
	work.state.dropDepartedMovers(work.sessions)
	work.state.npcScope.prune(live)
	work.state.worldNpcScope.prune(live)
	work.state.dropIdleWorlds(tick)
	span.End()
	for sessionID := range work.state.settled {
		if !live[sessionID] {
			delete(work.state.settled, sessionID)
		}
	}
	span = t.zoneIn(scope, ZoneKindSub, "monsterLeg")
	work.state.monsters.RunMonsterLeg(nowMs, work.sessions, t.Push)
	span.End()
	t.watch.step()
	// Last, on purpose: the resumed viewer's re-push (resume.go) reads the
	// shown sets the legs above just refreshed, and its ordered frames land
	// behind everything this tick already queued for that viewer.
	span = t.zoneIn(scope, ZoneKindSub, "repush")
	for _, session := range work.sessions {
		if work.resumed[session.SessionID] {
			t.repushResumedViewer(work, session, tick, nowMs)
		}
	}
	for _, session := range work.sessions {
		if request, ok := work.snapshots[session.SessionID]; ok {
			t.pushReplaySnapshot(work, session, request, tick, nowMs)
		}
	}
	span.End()
}

/*
================
runHooks
================
*/
func (t *Ticker) runHooks(nowMs int64, work []divisionTickWork) {
	t.runHookList(t.Hooks, ZoneKindHook, nowMs, work)
}

/*
================
runHookList

Runs one hook list, each hook a zone of kind: ZoneKindBeforeHook for
the hooks that run inside phase:before_hooks, ZoneKindHook for those
inside phase:hooks, so a zone's key says which phase holds it.
================
*/
func (t *Ticker) runHookList(hooks []NamedTickHook, kind string, nowMs int64, work []divisionTickWork) {
	for _, hook := range hooks {
		func() {
			defer recoverTickPanic("hook")
			defer t.zone(kind, hook.Name).End()
			t.watch.enterHook(hook.Name)
			defer t.watch.leaveHook()
			// The hook's routing and pushes below are part of its time.
			t.clock.timeHook(hook, t.timingNow, func() {
				t.routeHookFrames(hook.Hook(nowMs), work)
			})
		}()
	}
}

/*
==================
runSessionLegs

runSessionLegs runs legs 1-3 for one session behind its own recover, so
one bad session (a corrupt snapshot, a panicking pusher) cannot blank
the rest of the world's tick.
==================
*/
func (t *Ticker) runSessionLegs(state *divisionTickState, session SessionSnapshot, tick, nowMs int64) {
	defer recoverTickPanic("session " + session.SessionID)

	// All authored NPCs (including ferry managers and city gates) must enter
	// and leave with the viewer throughout travel, not only during login.
	// The legs of one division run in order on one worker, so the
	// division's scope scratch is free to carry from session to session;
	// the push below copies the frames before it returns.
	// The roster stands in the field world only: a session elsewhere is
	// scoped with its NPCs off, so any roster NPC it still shows despawns
	// and none spawns (RosterStandsIn).
	rosterView := session
	rosterView.NpcsEnabled = session.NpcsEnabled && RosterStandsIn(session.WorldInstance)
	if frames := NpcScopeFramesInto(&state.npcScope, t.rosterAt(nowMs), rosterView, nowMs); len(frames) != 0 {
		t.Push.PushToSession(session.SessionID, frames)
	}
	// Then the NPCs of the session's own world, in the order they followed
	// the roster when the two were one list. An NPC's frame depends on that
	// NPC and the viewer alone, so two passes emit what one did.
	if npcs := t.worldNpcs(state, session.DivisionID, session.WorldInstance, tick); len(npcs) != 0 {
		if frames := NpcScopeFramesInto(&state.worldNpcScope, npcs, session, nowMs); len(frames) != 0 {
			t.Push.PushToSession(session.SessionID, frames)
		}
	}

	// Leg 1: the per-session NPC entity tick.
	// An empty batch delivers nothing (Bridge.deliver), so skip the push.
	if rosterView.NpcsEnabled && len(t.Roster) > 0 {
		if frames := NpcMoveFrames(t.Roster, session.NpcAnchor, tick); len(frames) != 0 {
			t.Push.PushToSession(session.SessionID, frames)
		}
	}

	// Legs 2+3: the other-player movement broadcast (peer_motion.go).
	t.runPeerMovement(state, session, nowMs)
}

/*
================
pushPeerMovement
================
*/
func (t *Ticker) pushPeerMovement(state *divisionTickState, gid uint32, frames []Frame) {
	state.forEachPeerWatcher(gid, func(viewer string) {
		t.Push.PushToSession(viewer, frames)
	})
}
