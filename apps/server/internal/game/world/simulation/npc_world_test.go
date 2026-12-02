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
	"runtime"
	"slices"
	"strconv"
	"testing"
	"unsafe"

	"opensro.online/server/internal/domain"
)

const (
	worldNpcTestDivision = "A"
	worldNpcTestWorld    = uint32(5)
	worldNpcOtherWorld   = uint32(9)
	worldNpcGateOwner    = int64(77)
	// worldNpcRosterRows is past the scope pass's index threshold, so the
	// roster takes the indexed path while a world's few NPCs take the
	// flat one.
	worldNpcRosterRows = 24
)

var (
	worldNpcNear = Spawn{RegionID: 25163, X: 1000, Z: 99}
	worldNpcFar  = Spawn{RegionID: 25163, X: 0, Z: 99}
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
		roster[i] = NpcDef{ObjectID: 200001 + uint32(i), RefObjID: 7524, AuthoredSpawn: true, Spawn: spawn}
	}
	return roster
}

/*
================
worldNpcTestGates

One world's own NPCs: a gate everyone sees, a gate only its owner sees,
and a gate at the far place.
================
*/
func worldNpcTestGates() []NpcDef {
	bounds := &TeleportGateBounds{Radius: 100, Height: 200}
	return []NpcDef{
		{ObjectID: 252094, RefObjID: 2094, AuthoredSpawn: true, Spawn: worldNpcNear, Teleport: bounds},
		{ObjectID: 252095, RefObjID: 2094, AuthoredSpawn: true, Spawn: worldNpcNear, Teleport: bounds, OnlyCharacterID: worldNpcGateOwner},
		{ObjectID: 252096, RefObjID: 2094, AuthoredSpawn: true, Spawn: worldNpcFar, Teleport: bounds},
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
worldNpcTestSessions

Viewers that between them cross every arm of the pass: nothing admitted,
everything admitted, the far place, another world, the private gate's
owner, and NPCs switched off.
================
*/
func worldNpcTestSessions(roster, gates []NpcDef) []SessionSnapshot {
	var everything []uint32
	for _, npc := range roster {
		everything = append(everything, npc.ObjectID)
	}
	for _, npc := range gates {
		everything = append(everything, npc.ObjectID)
	}
	session := func(id string, character int64, world uint32, at Spawn, published []uint32) SessionSnapshot {
		return SessionSnapshot{
			SessionID: id, DivisionID: worldNpcTestDivision, CharacterID: character, WorldInstance: world,
			NpcsEnabled: true, PublishedObjects: published, World: WorldState{Spawn: at},
		}
	}
	silenced := session("silenced:1", 6, worldNpcTestWorld, worldNpcNear, everything)
	silenced.NpcsEnabled = false
	return []SessionSnapshot{
		session("arriving:1", 1, worldNpcTestWorld, worldNpcNear, []uint32{}),
		session("settled:1", 2, worldNpcTestWorld, worldNpcNear, everything),
		session("far:1", 3, worldNpcTestWorld, worldNpcFar, everything),
		session("elsewhere:1", 4, worldNpcOtherWorld, worldNpcNear, []uint32{}),
		session("owner:1", worldNpcGateOwner, worldNpcTestWorld, worldNpcNear, []uint32{}),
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

	raised := append(append([]NpcDef(nil), gates...), NpcDef{
		ObjectID: 252097, RefObjID: 2094, AuthoredSpawn: true, Spawn: worldNpcNear,
		Teleport: &TeleportGateBounds{Radius: 100, Height: 200},
	})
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
		nowMs := int64(100 * (step + 1))
		ticker.RunTick(nowMs)
		for _, session := range sessions {
			joined := append([]NpcDef(nil), roster...)
			joined = append(joined, source.byWorld[session.WorldInstance]...)
			want := NpcScopeFrames(joined, session, nowMs)
			got := npcFramesOf(push.sessionFrames[session.SessionID])
			if len(got) != len(want) {
				t.Fatalf("%s, %s: %d NPC frames, the joined roster gives %d", tick.name, session.SessionID, len(got), len(want))
			}
			for i := range want {
				if got[i].Opcode != want[i].Opcode || got[i].ScopeGID != want[i].ScopeGID ||
					got[i].ScopeVisible != want[i].ScopeVisible || !bytes.Equal(got[i].Payload, want[i].Payload) {
					t.Fatalf("%s, %s, frame %d: %+v, the joined roster gives %+v", tick.name, session.SessionID, i, got[i], want[i])
				}
				if want[i].ScopeVisible {
					spawns++
				} else {
					despawns++
				}
			}
		}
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

	const ticks = 3
	for tick := 1; tick <= ticks; tick++ {
		ticker.RunTick(int64(100 * tick))
	}
	for _, world := range []uint32{worldNpcTestWorld, worldNpcOtherWorld} {
		if source.calls[world] != ticks {
			t.Fatalf("world %d was asked %d times in %d ticks; once a tick is owed", world, source.calls[world], ticks)
		}
	}
}

/*
================
TestWorldNpcListKeepsItsIdentityWhileUnchanged

The scope pass reads the list's identity as "the roster changed". An
equal answer on a later tick must be the same slice, a different one
(a row added, or one field of one row) a new slice, and a world no
session stands in any more is forgotten.
================
*/
func TestWorldNpcListKeepsItsIdentityWhileUnchanged(t *testing.T) {
	gates := worldNpcTestGates()
	source := &worldNpcSource{byWorld: map[uint32][]NpcDef{worldNpcTestWorld: gates}}
	ticker := NewTicker(&fakeSource{}, &fakePusher{})
	ticker.WorldNpcs = source.worldNpcs
	state := &divisionTickState{}
	ask := func(tick int64) []NpcDef {
		return ticker.worldNpcs(state, worldNpcTestDivision, worldNpcTestWorld, tick)
	}

	first := ask(1)
	if len(first) != len(gates) {
		t.Fatalf("the world's list has %d NPCs, want %d", len(first), len(gates))
	}
	// The second answer holds the same NPCs back to front.
	if again := ask(2); &again[0] != &first[0] {
		t.Fatal("the same NPCs in another order came back as another slice")
	}
	if again := ask(3); &again[0] != &first[0] {
		t.Fatal("an equal answer on a later tick came back as another slice")
	}

	// One field of one row, behind a pointer: compared by value.
	moved := append([]NpcDef(nil), gates...)
	moved[1].Teleport = &TeleportGateBounds{Radius: 150, Height: 200}
	source.byWorld[worldNpcTestWorld] = moved
	changed := ask(4)
	if &changed[0] == &first[0] || changed[1].Teleport.Radius != 150 {
		t.Fatal("a changed gate kept the old list")
	}

	source.byWorld[worldNpcTestWorld] = nil
	if gone := ask(5); len(gone) != 0 {
		t.Fatalf("a world whose NPCs left still lists %d", len(gone))
	}

	state.dropIdleWorlds(6)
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
	ticker.RunTick(100)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for tick := 0; tick < ticks; tick++ {
		ticker.RunTick(int64(200 + 100*tick))
	}
	runtime.ReadMemStats(&after)
	return (after.TotalAlloc - before.TotalAlloc) / uint64(ticks)
}

/*
================
TestWorldNpcsCostNoRosterCopy

The regression this file exists for: with one gate in the world, a tick
must not allocate a roster's worth of memory per session. The bound is a
single roster copy for the whole tick; the old code took one per
session, here forty.
================
*/
func TestWorldNpcsCostNoRosterCopy(t *testing.T) {
	const (
		rosterRows = 800
		viewers    = 40
		ticks      = 20
	)
	roster := worldNpcTestRoster(rosterRows)
	gates := worldNpcTestGates()[:1]
	var everything []uint32
	for _, npc := range roster {
		everything = append(everything, npc.ObjectID)
	}
	everything = append(everything, gates[0].ObjectID)
	sessions := make([]SessionSnapshot, viewers)
	for i := range sessions {
		sessions[i] = SessionSnapshot{
			SessionID: "viewer" + strconv.Itoa(i) + ":1", DivisionID: worldNpcTestDivision, CharacterID: int64(i + 1),
			WorldInstance: worldNpcTestWorld, NpcsEnabled: true, PublishedObjects: everything,
			World: WorldState{Spawn: worldNpcNear},
		}
	}
	measure := func(source func(string, uint32) []NpcDef) uint64 {
		ticker := NewTicker(&fakeSource{sessions: sessions}, &countingCrowdPusher{})
		ticker.Roster = roster
		ticker.WorldNpcs = source
		return tickBytes(ticker, ticks)
	}

	bare := measure(nil)
	withGate := measure((&worldNpcSource{byWorld: map[uint32][]NpcDef{worldNpcTestWorld: gates}}).worldNpcs)
	rosterBytes := uint64(rosterRows) * uint64(unsafe.Sizeof(NpcDef{}))
	if withGate > bare+rosterBytes {
		t.Fatalf("a gate in the world costs %d bytes a tick over %d without it; one roster is %d bytes and %d viewers shared the tick",
			withGate-bare, bare, rosterBytes, viewers)
	}
}
