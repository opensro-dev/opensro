/*
===========================================================================

tick.go - the simulation tick: legs, hooks and frame routing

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
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
)

/*
==================
Frame

Frame is one native packet ready for the transport envelope
{nativeOpcode, payload}. The transport layer (GO-1) owns wrapping it for
WebTransport/WebSocket delivery; this package only guarantees the bytes.
==================
*/
type Frame struct {
	Scope   []domain.ObjectScopeChange `json:"-"`
	Opcode  uint16
	Payload []byte
	// ScopeGID identifies creation/removal committed with this complete push.
	// It is publication metadata, never part of the native packet payload.
	ScopeGID     uint32 `json:"-"`
	ScopeVisible bool   `json:"-"`
	// Current is a delivery-time admission predicate for replaceable movement.
	// Such frames use the ordered lane so death/rebirth cannot be overtaken.
	Current func() bool `json:"-"`
	// OnceKey is delivery metadata (transport.Frame.OnceKey): content the
	// client keeps for the scene crosses to each session once.
	OnceKey uint64 `json:"-"`
}

// DefaultTickInterval is the single entity/AI coordination cadence. The
// reference target-range navigator refuses refreshes before 100 ms, but is
// eligible on the first owner tick at or after that deadline. A slower owner
// lets short moving-target stand-off legs expire and visibly stop before the
// next goal. Keep scheduling here; chase planners declare deadlines but never
// create independent timers.
const DefaultTickInterval = 100 * time.Millisecond

// DefaultTickShards bounds tick parallelism while giving each division one
// stable owner. A division is never split across workers: peer visibility,
// settle bookkeeping, and monster AI therefore retain their strict order.
const DefaultTickShards = 4

/*
==================
SessionSnapshot

SessionSnapshot is one connected in-world session at tick time.

CONCURRENCY CONTRACT: simulation inputs are VALUE COPIES taken under the
source's own lock (CloneWorldState for the world). Move handlers must
REPLACE WorldState.MoveSegment, never mutate it in place. MovementCurrent
is the exception: the transport invokes this read-only, internally locked
predicate at delivery time to discard work invalidated since the snapshot.
==================
*/
type SessionSnapshot struct {
	SessionID     string
	DivisionID    string
	CharacterID   int64
	WorldInstance uint32
	Population    instance.Lease
	// Non-nil is the transport's detached, revision-checked publication set.
	// READ ONLY: it is the session's kept set, shared by this tick's
	// snapshot and views (transport.Session.PublishedObjectsShared), which
	// no later change rewrites. Replace the field; never write an element.
	PublishedObjects []uint32
	// CombatEligible reports whether this session represents a living,
	// targetable player (LIFE == 1 in native terms). Dead players or sessions
	// with pending deletion retain their viewer ring for world visibility,
	// but are excluded from AI combat candidates and sight acquisition.
	CombatEligible bool
	// Raw character-state byte, evaluated against each observer's TID/flags.
	// Global viewer membership must not be filtered by observer detection.
	NativeBodyStatus uint8
	World            WorldState
	MovementCurrent  func() bool `json:"-"`
	// BodyRadius is the character model's RefObjChar BCRadius. It is copied
	// under the character-authority read door so monster combat never reaches
	// back into mutable session or presentation state.
	BodyRadius BodyRadius
	// NpcAnchor is the resolved NPC spawn anchor for this session's viewer
	// (player start profile or the Constantinople shop anchor).
	NpcAnchor Spawn
	// NpcsEnabled gates the roster like MISSION_SPAWN_NPCS=1.
	NpcsEnabled bool
	// Appearance is this session's character appearance for the peer
	// visibility leg (a fresh value copy per snapshot, like everything
	// else here). nil = the session never spawns on other clients.
	Appearance *PeerAppearance
	COS        *PeerCOS
	Companions []*PeerCOS
}

/*
==================
SessionSnapshot.ownsCompanion

Whether gid is one of this session's own summoned companions.
==================
*/
func (s *SessionSnapshot) ownsCompanion(gid uint32) bool {
	if s.COS != nil && s.COS.Row.Gid == gid {
		return true
	}
	for _, pet := range s.Companions {
		if pet != nil && pet.Row.Gid == gid {
			return true
		}
	}
	return false
}

/*
==================
SessionSnapshot.mountedOnCOS

The retail server's mounted check: the player is mounted on a rideable
COS (its rideable-COS test passes, and the COS's rider is this player).
==================
*/
func (s *SessionSnapshot) mountedOnCOS() bool {
	if s.COS != nil && s.COS.Mounted {
		return true
	}
	for _, pet := range s.Companions {
		if pet != nil && pet.Mounted {
			return true
		}
	}
	return false
}

/*
==================
SessionView

The part of a SessionSnapshot that tick hooks read: identity, population,
publication set and world. It has no peer presentation (Appearance, COS,
Companions), so it is cheap to build, and a consumer that needs the
presentation cannot be handed one: monster acquisition, peer interest and
the player map keep taking the full SessionSnapshot. PublishedObjects is
read only, as in SessionSnapshot.
==================
*/
type SessionView struct {
	SessionID        string
	DivisionID       string
	CharacterID      int64
	WorldInstance    uint32
	Population       instance.Lease
	PublishedObjects []uint32
	World            WorldState
}

/*
==================
SessionSnapshot.View
==================
*/
func (s SessionSnapshot) View() SessionView {
	return SessionView{SessionID: s.SessionID, DivisionID: s.DivisionID, CharacterID: s.CharacterID,
		WorldInstance: s.WorldInstance, Population: s.Population, PublishedObjects: s.PublishedObjects, World: s.World}
}

/*
==================
CloneWorldState

CloneWorldState deep-copies a WorldState for a SessionSnapshot: the
MoveSegment pointer is copied by value so a concurrent resteer (pointer
replacement) cannot race the tick's read.
==================
*/
func CloneWorldState(w WorldState) WorldState {
	if w.Ground != nil {
		ground := *w.Ground
		w.Ground = &ground
	}
	if w.MoveSegment != nil {
		segment := *w.MoveSegment
		w.MoveSegment = &segment
	}
	return w
}

// SessionSource lists the sessions a tick serves. Implemented by GO-1's
// session registry; must return safe copies (see SessionSnapshot).
/*
================
SessionSource
================
*/
type SessionSource interface {
	SnapshotSessions() []SessionSnapshot
}

/*
==================
Pusher

Pusher delivers frames to sessions. Implemented by GO-1's transport.
PushToDivision excludes exceptSessionID (the origin session already got
its own ack); empty string excludes nobody.

DELIVERY CONTRACT (REV-4 C26/C28, REV-2 reliability classes):
  - Push* MUST NOT block on network I/O: RunTick calls them synchronously,
    so a direct Conn write would let one slow peer stall the global tick.
    Enqueue to per-session bounded queues and return.
  - Payload ownership transfers to the Pusher. Every Frame this package
    pushes carries a freshly allocated payload (the encoders never reuse
    buffers), so the Pusher may retain it without copying.
  - Movement-only batches (unguarded 0x30E3/0xB2F5) use the unreliable,
    coalesced lane. A batch containing an action, life, HP, scope or guarded
    frame is one ordered transaction, including any movement prelude. Do
    not split its frames across queues or separate enqueue transactions.

==================
*/
type Pusher interface {
	PushToSession(sessionID string, frames []Frame)
	PushToDivision(divisionID string, frames []Frame, exceptSessionID string)
}

// Clock abstracts time for deterministic tests.
type Clock func() time.Time

/*
==================
DivisionFrames

DivisionFrames routes one causally ordered frame batch. The ordinary route
is a division broadcast, optionally excluding one session. A non-zero
OnlyCharacterID instead targets the one live session bound to that
character in DivisionID. The targeted arm exists for actor-private packet
tails produced by tick-owned gameplay: it keeps B245/public presentation
and the following private progression in the SAME coordinator turn rather
than laundering the private tail through a future-tick queue.

ExceptSessionID and OnlyCharacterID are mutually exclusive. Invalid mixed
routes fail closed in runHooks. ExceptCharacterID applies to a SourceGID
route only: a companion's public events skip its owner, who already has
them in its private batch.

Deliver, when set, replaces routing: the producer already captured its
recipients (with their scene revisions) at commit time, and the ticker only
runs the send in this batch's place, so it keeps its order among the hook's
other batches.
==================
*/
type DivisionFrames struct {
	// SourceGID routes public object events through current observed scope.
	// The source PC receives its own public event as well.
	SourceGID       uint32
	DivisionID      string
	Frames          []Frame
	ExceptSessionID string
	// ExceptCharacterID leaves that character's session out of a SourceGID
	// route.
	ExceptCharacterID int64
	OnlyCharacterID   int64
	Deliver           func()
}

/*
==================
TickHook

TickHook runs on the coordinator once per tick, after every division shard
completes. It exists so periodic world jobs share THIS clock instead of
spawning second tickers (REV-4 C30) - e.g. the ground-item TTL sweep
returning its 0x36AB despawn broadcasts. Implementations must not block
and must take their own locks around shared state; returned frames follow
the Pusher payload-ownership contract.
==================
*/
type TickHook func(nowMs int64) []DivisionFrames

/*
==================
NamedTickHook

One tick hook and the name its owner gives it. Slow-hook reports and
the stall watchdog print this name, never the hook's runtime name: a
closure registered in a constructor reports as <constructor>.funcN
(newMissionTicker.func2), which named nothing when a tick stalled
(#2294). An empty Name falls back to the runtime name, as before.
==================
*/
type NamedTickHook struct {
	Name string
	Hook TickHook
}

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
	const (
		offset = uint32(2166136261)
		prime  = uint32(16777619)
	)
	hash := offset
	for i := 0; i < len(divisionID); i++ {
		hash ^= uint32(divisionID[i])
		hash *= prime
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
