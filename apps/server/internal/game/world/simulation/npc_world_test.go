/*
===========================================================================

npc_world_test.go - a world's own NPCs beside the roster, without a copy

The scope pass used to run over one list, the roster joined with the
session's world NPCs for every session on every tick. These tests hold
the split to what the joined list emitted, frame for frame, and to the
three properties the split exists for: the source is asked once per
world per tick, an unchanged list keeps its identity, and no session
costs a copy of the roster.

===========================================================================
*/

package simulation

import (
	"bytes"
	"fmt"
	"runtime"
	"slices"
	"strconv"
	"testing"
	"unsafe"

	"opensro.online/server/internal/domain"
)

const (
	worldNpcTestDivision = "A"
	// worldNpcTestWorld is the field world, which holds both the roster
	// and world NPCs of its own (a quest gate); worldNpcOtherWorld holds
	// neither (RosterStandsIn).
	worldNpcTestWorld  = domain.DefaultWorldInstance
	worldNpcOtherWorld = uint32(9)
	worldNpcTestRegion = uint16(25163)
	worldNpcNearX      = 1000.0
	worldNpcFarX       = 0.0
	worldNpcZ          = 99.0
	worldNpcTickMs     = int64(100)

	// worldNpcRosterRows is past the scope pass's index threshold, so the
	// roster takes the indexed path while a world's few NPCs take the
	// flat one.
	worldNpcRosterRows     = 24
	worldNpcFirstObjectID  = uint32(200001)
	worldNpcRosterRefObjID = uint32(7524)

	worldNpcGateObjectID    = uint32(252094)
	worldNpcOwnedGateID     = uint32(252095)
	worldNpcFarGateID       = uint32(252096)
	worldNpcRaisedGateID    = uint32(252097)
	worldNpcGateRefObjID    = uint32(2094)
	worldNpcGateRadius      = 100.0
	worldNpcGateHeight      = 200.0
	worldNpcMovedGateRadius = 150.0

	// The viewers of worldNpcTestSessions, by character.
	worldNpcArrivingCharacter  = int64(1)
	worldNpcSettledCharacter   = int64(2)
	worldNpcFarCharacter       = int64(3)
	worldNpcElsewhereCharacter = int64(4)
	worldNpcSilencedCharacter  = int64(6)
	worldNpcGateOwner          = int64(77)

	worldNpcAskTicks = 3

	// The roster-copy bound's shape: one gate in a world of costViewers
	// settled sessions over a roster of costRosterRows.
	costRosterRows = 800
	costViewers    = 40
	costTicks      = 20
)

var (
	worldNpcNear = Spawn{RegionID: worldNpcTestRegion, X: worldNpcNearX, Z: worldNpcZ}
	worldNpcFar  = Spawn{RegionID: worldNpcTestRegion, X: worldNpcFarX, Z: worldNpcZ}
)

/*
================
worldNpcTestRoster

Authored NPCs, every other one beside worldNpcNear and the rest beside
worldNpcFar, so a viewer at either place sees half of them.
================
*/
func worldNpcTestRoster(rows int) []NpcDef {
	roster := make([]NpcDef, rows)
	for i := range roster {
		spawn := worldNpcNear
		if i%2 == 1 {
			spawn = worldNpcFar
		}
		roster[i] = NpcDef{ObjectID: worldNpcFirstObjectID + uint32(i), RefObjID: worldNpcRosterRefObjID, AuthoredSpawn: true, Spawn: spawn}
	}
	return roster
}

/*
================
worldNpcTestGate
================
*/
func worldNpcTestGate(objectID uint32, at Spawn, owner int64) NpcDef {
	return NpcDef{
		ObjectID: objectID, RefObjID: worldNpcGateRefObjID, AuthoredSpawn: true, Spawn: at, OnlyCharacterID: owner,
		Teleport: &TeleportGateBounds{Radius: worldNpcGateRadius, Height: worldNpcGateHeight},
	}
}

/*
================
worldNpcTestGates

One world's own NPCs, in ObjectID order: a gate everyone sees, a gate
only its owner sees, and a gate at the far place.
================
*/
func worldNpcTestGates() []NpcDef {
	return []NpcDef{
		worldNpcTestGate(worldNpcGateObjectID, worldNpcNear, 0),
		worldNpcTestGate(worldNpcOwnedGateID, worldNpcNear, worldNpcGateOwner),
		worldNpcTestGate(worldNpcFarGateID, worldNpcFar, 0),
	}
}

/*
================
worldNpcSource

A WorldNpcs source that answers from a table and counts its calls. Each
answer is a new slice, as the production source's is, and every other
answer comes back to front: the production source ranges over a map, so
its order is not a promise.
================
*/
type worldNpcSource struct {
	byWorld map[uint32][]NpcDef
	calls   map[uint32]int
}

/*
================
worldNpcSource.worldNpcs
================
*/
func (source *worldNpcSource) worldNpcs(_ string, world uint32) []NpcDef {
	if source.calls == nil {
		source.calls = make(map[uint32]int)
	}
	source.calls[world]++
	answer := append([]NpcDef(nil), source.byWorld[world]...)
	if source.calls[world]%2 == 0 {
		slices.Reverse(answer)
	}
	return answer
}

/*
================
worldNpcTestSession
================
*/
func worldNpcTestSession(id string, character int64, world uint32, at Spawn, published []uint32) SessionSnapshot {
	return SessionSnapshot{
		SessionID: id, DivisionID: worldNpcTestDivision, CharacterID: character, WorldInstance: world,
		NpcsEnabled: true, PublishedObjects: published, World: WorldState{Spawn: at},
	}
}

/*
================
objectIDs
================
*/
func objectIDs(lists ...[]NpcDef) []uint32 {
	var ids []uint32
	for _, list := range lists {
		for _, npc := range list {
			ids = append(ids, npc.ObjectID)
		}
	}
	return ids
}

/*
================
worldNpcTestSessions

Viewers that between them cross every arm of the pass: nothing admitted,
everything admitted, the far place, another world, the private gate's
owner, and NPCs switched off.
================
*/
func worldNpcTestSessions(roster, gates []NpcDef) []SessionSnapshot {
	everything := objectIDs(roster, gates)
	silenced := worldNpcTestSession("silenced:1", worldNpcSilencedCharacter, worldNpcTestWorld, worldNpcNear, everything)
	silenced.NpcsEnabled = false
	return []SessionSnapshot{
		worldNpcTestSession("arriving:1", worldNpcArrivingCharacter, worldNpcTestWorld, worldNpcNear, []uint32{}),
		worldNpcTestSession("settled:1", worldNpcSettledCharacter, worldNpcTestWorld, worldNpcNear, everything),
		worldNpcTestSession("far:1", worldNpcFarCharacter, worldNpcTestWorld, worldNpcFar, everything),
		worldNpcTestSession("elsewhere:1", worldNpcElsewhereCharacter, worldNpcOtherWorld, worldNpcNear, []uint32{}),
		worldNpcTestSession("owner:1", worldNpcGateOwner, worldNpcTestWorld, worldNpcNear, []uint32{}),
		silenced,
	}
}

/*
================
npcFramesOf

The NPC scope frames among what a session was pushed, in push order.
Other legs push other objects (peers); the NPC band tells them apart.
================
*/
func npcFramesOf(frames []Frame) []Frame {
	var out []Frame
	for _, frame := range frames {
		if frame.ScopeGID > domain.NPCGIDBase && frame.ScopeGID < domain.GroundItemGIDBase {
			out = append(out, frame)
		}
	}
	return out
}

/*
================
frameDifference

How got departs from want, or "" when they are the same frames in the
same order.
================
*/
func frameDifference(got, want []Frame) string {
	if len(got) != len(want) {
		return fmt.Sprintf("%d NPC frames, the joined roster gives %d", len(got), len(want))
	}
	for i := range want {
		same := got[i].Opcode == want[i].Opcode && got[i].ScopeGID == want[i].ScopeGID &&
			got[i].ScopeVisible == want[i].ScopeVisible && bytes.Equal(got[i].Payload, want[i].Payload)
		if !same {
			return fmt.Sprintf("frame %d: %+v, the joined roster gives %+v", i, got[i], want[i])
		}
	}
	return ""
}

/*
================
spawnsAndDespawns
================
*/
func spawnsAndDespawns(frames []Frame) (spawns, despawns int) {
	for _, frame := range frames {
		if frame.ScopeVisible {
			spawns++
			continue
		}
		despawns++
	}
	return spawns, despawns
}

/*
================
worldNpcOracle

The comparison against the code this replaced: every viewer's NPC
frames must be the pass over one joined list (the roster where it
stands, then the viewer's world NPCs).
================
*/
type worldNpcOracle struct {
	roster   []NpcDef
	source   *worldNpcSource
	sessions []SessionSnapshot
	push     *countingCrowdPusher
}

/*
================
worldNpcOracle.compare

One tick's comparison. Returns the spawns and despawns the tick
crossed, so the caller can tell a fixture that emits nothing.
================
*/
func (oracle *worldNpcOracle) compare(t *testing.T, label string, nowMs int64) (spawns, despawns int) {
	t.Helper()
	for _, session := range oracle.sessions {
		var joined []NpcDef
		if RosterStandsIn(session.WorldInstance) {
			joined = append(joined, oracle.roster...)
		}
		joined = append(joined, oracle.source.byWorld[session.WorldInstance]...)
		want := NpcScopeFrames(joined, session, nowMs)
		if difference := frameDifference(npcFramesOf(oracle.push.sessionFrames[session.SessionID]), want); difference != "" {
			t.Fatalf("%s, %s: %s", label, session.SessionID, difference)
		}
		wantSpawns, wantDespawns := spawnsAndDespawns(want)
		spawns += wantSpawns
		despawns += wantDespawns
	}
	return spawns, despawns
}

/*
================
TestWorldNpcScopeEmitsWhatTheJoinedRosterDid

The oracle is the pass over one joined list, the code this replaced.
Four ticks: first sight, nothing changed, a gate raised, and a gate
changed in place (same count, another field), each compared for every
viewer.
================
*/
func TestWorldNpcScopeEmitsWhatTheJoinedRosterDid(t *testing.T) {
	roster := worldNpcTestRoster(worldNpcRosterRows)
	gates := worldNpcTestGates()
	source := &worldNpcSource{byWorld: map[uint32][]NpcDef{worldNpcTestWorld: gates}}
	sessions := worldNpcTestSessions(roster, gates)
	push := &countingCrowdPusher{sessionFrames: make(map[string][]Frame)}
	ticker := NewTicker(&fakeSource{sessions: sessions}, push)
	ticker.Roster = roster
	ticker.WorldNpcs = source.worldNpcs
	oracle := &worldNpcOracle{roster: roster, source: source, sessions: sessions, push: push}

	raised := append(append([]NpcDef(nil), gates...), worldNpcTestGate(worldNpcRaisedGateID, worldNpcNear, 0))
	hidden := append([]NpcDef(nil), raised...)
	hidden[0].Hidden = true

	spawns, despawns := 0, 0
	for step, tick := range []struct {
		name  string
		gates []NpcDef
	}{
		{"first sight", gates},
		{"nothing changed", gates},
		{"a gate raised", raised},
		{"a gate hidden in place", hidden},
	} {
		source.byWorld[worldNpcTestWorld] = tick.gates
		clear(push.sessionFrames)
		nowMs := worldNpcTickMs * int64(step+1)
		ticker.RunTick(nowMs)
		tickSpawns, tickDespawns := oracle.compare(t, tick.name, nowMs)
		spawns += tickSpawns
		despawns += tickDespawns
	}
	// A fixture that emits nothing would pass the comparison above.
	if spawns == 0 || despawns == 0 {
		t.Fatalf("the fixture crossed %d spawns and %d despawns; it must cross both", spawns, despawns)
	}
}

/*
================
TestWorldNpcsAreAskedOncePerWorldPerTick

Six sessions in two worlds cost two questions a tick, not six: the
source takes locks and builds its answer (action/worldnpc.go).
================
*/
func TestWorldNpcsAreAskedOncePerWorldPerTick(t *testing.T) {
	roster := worldNpcTestRoster(worldNpcRosterRows)
	gates := worldNpcTestGates()
	source := &worldNpcSource{byWorld: map[uint32][]NpcDef{worldNpcTestWorld: gates}}
	ticker := NewTicker(&fakeSource{sessions: worldNpcTestSessions(roster, gates)}, &countingCrowdPusher{})
	ticker.Roster = roster
	ticker.WorldNpcs = source.worldNpcs

	for tick := int64(1); tick <= worldNpcAskTicks; tick++ {
		ticker.RunTick(worldNpcTickMs * tick)
	}
	for _, world := range []uint32{worldNpcTestWorld, worldNpcOtherWorld} {
		if source.calls[world] != worldNpcAskTicks {
			t.Fatalf("world %d was asked %d times in %d ticks; once a tick is owed", world, source.calls[world], worldNpcAskTicks)
		}
	}
}

/*
================
TestWorldNpcListKeepsItsIdentityWhileUnchanged

The scope pass reads the list's identity as "the roster changed". An
equal answer on a later tick must be the same slice, in whatever order
the source gave it; a different one (a row added, or one field of one
row) a new slice; and a world no session stands in any more is
forgotten.
================
*/
func TestWorldNpcListKeepsItsIdentityWhileUnchanged(t *testing.T) {
	gates := worldNpcTestGates()
	source := &worldNpcSource{byWorld: map[uint32][]NpcDef{worldNpcTestWorld: gates}}
	ticker := NewTicker(&fakeSource{}, &fakePusher{})
	ticker.WorldNpcs = source.worldNpcs
	state := &divisionTickState{}
	tick := int64(0)
	ask := func() []NpcDef {
		tick++
		return ticker.worldNpcs(state, worldNpcTestDivision, worldNpcTestWorld, tick)
	}

	first := ask()
	if len(first) != len(gates) {
		t.Fatalf("the world's list has %d NPCs, want %d", len(first), len(gates))
	}
	// The second answer holds the same NPCs back to front.
	if again := ask(); &again[0] != &first[0] {
		t.Fatal("the same NPCs in another order came back as another slice")
	}
	if again := ask(); &again[0] != &first[0] {
		t.Fatal("an equal answer on a later tick came back as another slice")
	}

	// One field of one row, behind a pointer: compared by value.
	moved := append([]NpcDef(nil), gates...)
	moved[1].Teleport = &TeleportGateBounds{Radius: worldNpcMovedGateRadius, Height: worldNpcGateHeight}
	source.byWorld[worldNpcTestWorld] = moved
	changed := ask()
	if &changed[0] == &first[0] || changed[1].Teleport.Radius != worldNpcMovedGateRadius {
		t.Fatal("a changed gate kept the old list")
	}

	source.byWorld[worldNpcTestWorld] = nil
	if gone := ask(); len(gone) != 0 {
		t.Fatalf("a world whose NPCs left still lists %d", len(gone))
	}

	state.dropIdleWorlds(tick + 1)
	if len(state.worldNpcs) != 0 {
		t.Fatalf("%d worlds kept after a tick no session stood in them", len(state.worldNpcs))
	}
}

/*
================
tickBytes

Bytes the heap handed out per tick over a run of ticks, after one tick
to settle every scratch buffer.
================
*/
func tickBytes(ticker *Ticker, ticks int) uint64 {
	ticker.RunTick(worldNpcTickMs)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for tick := 0; tick < ticks; tick++ {
		ticker.RunTick(worldNpcTickMs * int64(tick+2))
	}
	runtime.ReadMemStats(&after)
	return (after.TotalAlloc - before.TotalAlloc) / uint64(ticks)
}

/*
================
costTickBytes

Bytes a tick allocates for costViewers settled sessions over the roster,
with the given world NPC source.
================
*/
func costTickBytes(roster, gates []NpcDef, source func(string, uint32) []NpcDef) uint64 {
	everything := objectIDs(roster, gates)
	sessions := make([]SessionSnapshot, costViewers)
	for i := range sessions {
		id := "viewer" + strconv.Itoa(i) + ":1"
		sessions[i] = worldNpcTestSession(id, int64(i+1), worldNpcTestWorld, worldNpcNear, everything)
	}
	ticker := NewTicker(&fakeSource{sessions: sessions}, &countingCrowdPusher{})
	ticker.Roster = roster
	ticker.WorldNpcs = source
	return tickBytes(ticker, costTicks)
}

/*
================
TestWorldNpcsCostNoRosterCopy

The regression this file exists for: with one gate in the world, a tick
must not allocate a roster's worth of memory per session. The bound is a
single roster copy for the whole tick; the old code took one per
session, here costViewers of them.
================
*/
func TestWorldNpcsCostNoRosterCopy(t *testing.T) {
	roster := worldNpcTestRoster(costRosterRows)
	gates := worldNpcTestGates()[:1]
	source := &worldNpcSource{byWorld: map[uint32][]NpcDef{worldNpcTestWorld: gates}}

	bare := costTickBytes(roster, gates, nil)
	withGate := costTickBytes(roster, gates, source.worldNpcs)
	rosterBytes := uint64(costRosterRows) * uint64(unsafe.Sizeof(NpcDef{}))
	if withGate > bare+rosterBytes {
		t.Fatalf("a gate in the world costs %d bytes a tick over %d without it; one roster is %d bytes and %d viewers shared the tick",
			withGate-bare, bare, rosterBytes, costViewers)
	}
}
