/*
===========================================================================

replay_snapshot_test.go - the entry half of a replay snapshot is read-only

A Record press rebuilds the entry of a character that is already in the
world. Every hook that writes stays off and the live record is unchanged;
the packets are those a fresh entry receives, in its order.

===========================================================================
*/
package enterworld

import (
	"errors"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

const (
	// replayTestGroundGID is the drop the caller's object list carries.
	replayTestGroundGID = domain.GroundItemGIDBase + 1
)

/*
================
replayWritingHooks

Arms every writing hook a fresh entry would call and counts the calls.
================
*/
func replayWritingHooks(t *testing.T, deps *Deps) *int {
	t.Helper()
	calls := 0
	count := func() { calls++ }
	deps.AdoptEntrySpawn = func(string, string, simulation.Spawn) { count() }
	deps.TrackTimedWindows = func(string, string) { count() }
	deps.TrackMostWanted = func(string, string) { count() }
	deps.MutateCharacter = func(*Character, string, func()) { count() }
	deps.ObjectListRows = func(string, *Character, *LocalPlayerEntry) []Packet {
		count() // the live list records the monster list for the next tick
		return nil
	}
	return &calls
}

/*
================
TestReplaySnapshotPacketsAreAFreshEntryWithoutWrites
================
*/
func TestReplaySnapshotPacketsAreAFreshEntryWithoutWrites(t *testing.T) {
	character := chinaSpearman()
	character.MissionInventory = []InventoryRow{}
	before := character.Snapshot()
	deps := testDeps(character)
	calls := replayWritingHooks(t, deps)
	ground := NewPacket(OpcodeObjectListChunk, []byte{1})
	ground.Scope = []domain.ObjectScopeChange{{GID: replayTestGroundGID, Visible: true}}
	rows := func(string, *Character, *LocalPlayerEntry) []Packet { return []Packet{ground} }

	halves, ok := deps.ReplaySnapshotPackets(DefaultDivisionID, character.Name, rows)
	packets := halves.Entry
	if !ok || len(packets) < 2 {
		t.Fatalf("snapshot refused or empty: %d entry packets", len(packets))
	}
	if packets[0].NativeOpcode != transport.OpEnterWorldResult || packets[1].NativeOpcode != OpcodeResetClient {
		t.Fatalf("snapshot opens with %04X %04X, want the entry result then the reset", packets[0].NativeOpcode, packets[1].NativeOpcode)
	}
	if *calls != 0 {
		t.Fatalf("the snapshot called %d writing hooks", *calls)
	}
	if !reflect.DeepEqual(character.Snapshot(), before) {
		t.Fatal("the snapshot mutated the live character")
	}
	// The object list is part of the entry; the game time answers GAME_READY.
	if !hasPacket(packets, OpcodeObjectListChunk) || hasPacket(packets, OpcodeGameTime) {
		t.Fatal("the entry lacks the caller's object row or holds a game-ready answer")
	}
	if !hasPacket(halves.Ready, OpcodeGameTime) {
		t.Fatal("the game-ready half lacks the game time")
	}
}

/*
================
TestAnUnreadableQuestKeepsNoSceneBack

The login leaves the quest out. The rebirth in town refused it instead, so a
dead character logged in and could never return to town.
================
*/
func TestAnUnreadableQuestKeepsNoSceneBack(t *testing.T) {
	character := chinaSpearman()
	character.MissionInventory = []InventoryRow{}
	deps := testDeps(character)
	deps.NormalizeEntryQuests = func(*Character) error { return errors.New("unreadable quest") }
	if _, ok := deps.PrepareReentry(DefaultDivisionID, character); !ok {
		t.Fatal("the rebirth in town was refused")
	}
	if _, ok := deps.ReplaySnapshotPackets(DefaultDivisionID, character.Name, nil); !ok {
		t.Fatal("the replay was refused")
	}
}

/*
================
TestReplaySnapshotPacketsRefuseAnAbsentCharacter
================
*/
func TestReplaySnapshotPacketsRefuseAnAbsentCharacter(t *testing.T) {
	deps := testDeps(chinaSpearman())
	if _, ok := deps.ReplaySnapshotPackets(DefaultDivisionID, "nobody", nil); ok {
		t.Fatal("a snapshot of an absent character was built")
	}
}

/*
================
hasPacket
================
*/
func hasPacket(packets []Packet, opcode uint16) bool {
	for _, packet := range packets {
		if packet.NativeOpcode == opcode {
			return true
		}
	}
	return false
}
