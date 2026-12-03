/*
===========================================================================

npc_roster_world_test.go - the field roster stands in the field world only

The static roster is the field world's npcpos population. A session in
any other world (a Hwan soul-ritual layer laid over field regions) must
neither get a roster NPC spawned nor keep one it still shows (#5392).

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
)

const (
	// rosterWorldHwanDefinition is INS_QNO_CH_HWAN_1_5 (gameworlddata
	// row 32), the Chinese Hwan soul ritual's solo layer.
	rosterWorldHwanDefinition = instance.DefinitionID(32)
	rosterWorldHwanLayer      = uint16(1)
	rosterWorldTickMs         = int64(100)
)

/*
================
TestRosterStandsInTheFieldWorldOnly

Three viewers beside one roster NPC: one in the field gets it spawned,
one arriving in a Hwan layer gets nothing, and one in the Hwan layer
still showing it (published before the move) gets it despawned. Red
before #5392: the roster was published to every world.
================
*/
func TestRosterStandsInTheFieldWorldOnly(t *testing.T) {
	roster := worldNpcTestRoster(1)
	npc := roster[0]
	hwan := uint32(instance.Pack(rosterWorldHwanDefinition, rosterWorldHwanLayer))
	sessions := []SessionSnapshot{
		worldNpcTestSession("field:1", worldNpcArrivingCharacter, domain.DefaultWorldInstance, npc.Spawn, []uint32{}),
		worldNpcTestSession("hwan:1", worldNpcSettledCharacter, hwan, npc.Spawn, []uint32{}),
		worldNpcTestSession("shown:1", worldNpcFarCharacter, hwan, npc.Spawn, []uint32{npc.ObjectID}),
	}
	push := &countingCrowdPusher{sessionFrames: make(map[string][]Frame)}
	ticker := NewTicker(&fakeSource{sessions: sessions}, push)
	ticker.Roster = roster
	ticker.RunTick(rosterWorldTickMs)

	field := npcFramesOf(push.sessionFrames["field:1"])
	if len(field) != 1 || !field[0].ScopeVisible || field[0].ScopeGID != npc.ObjectID {
		t.Fatalf("field session frames = %+v, want the roster NPC spawned", field)
	}
	if frames := npcFramesOf(push.sessionFrames["hwan:1"]); len(frames) != 0 {
		t.Fatalf("a Hwan layer session got roster frames %+v", frames)
	}
	shown := npcFramesOf(push.sessionFrames["shown:1"])
	if len(shown) != 1 || shown[0].ScopeVisible || shown[0].ScopeGID != npc.ObjectID {
		t.Fatalf("Hwan layer session still showing the NPC got %+v, want its despawn", shown)
	}
}
