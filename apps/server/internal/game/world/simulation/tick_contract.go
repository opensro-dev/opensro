/*
===========================================================================

tick_contract.go - what the tick exchanges with its owners

The plain types the simulation tick shares with the transport bridge and
the gameplay lanes: the frame it pushes, the session snapshot and view it
reads, the source and pusher faces it is composed from, and the hooks it
runs. tick.go owns the Ticker that drives them.

===========================================================================
*/

package simulation

import (
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
)

const (
	// DefaultTickInterval is the single entity/AI coordination cadence. The
	// reference target-range navigator refuses refreshes before 100 ms, but is
	// eligible on the first owner tick at or after that deadline. A slower owner
	// lets short moving-target stand-off legs expire and visibly stop before the
	// next goal. Keep scheduling here; chase planners declare deadlines but never
	// create independent timers.
	DefaultTickInterval = 100 * time.Millisecond
	// DefaultTickShards bounds tick parallelism while giving each division one
	// stable owner. A division is never split across workers: peer visibility,
	// settle bookkeeping, and monster AI therefore retain their strict order.
	DefaultTickShards = 4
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
	Scope  []domain.ObjectScopeChange `json:"-"`
	Opcode uint16
	// ObserverGID routes a public consequence to observers of the affected object.
	// Zero retains the batch source. Private frames never change audience.
	ObserverGID uint32 `json:"-"`
	// ObserverOwner is the bound character to include for a player or its
	// companion. Capture the name before a dead companion leaves the world.
	ObserverOwner string `json:"-"`
	Payload       []byte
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
	// Dead reports a corpse. The spawn row has no life state, so a viewer
	// who meets this player later is told by its own frame (peerSpawnFrames).
	Dead bool
	// Raw character-state byte, evaluated against each observer's TID/flags.
	// Global viewer membership must not be filtered by observer detection.
	NativeBodyStatus           uint8
	WatchingDuel, FightingDuel uint32
	World                      WorldState
	MovementCurrent            func() bool `json:"-"`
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
	// Optional on a plain division broadcast. A queued batch still needs a client receipt.
	OnQueue func(objectID uint32, queued bool)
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
