/*
===========================================================================

temple_attendant_test.go - a Forgotten World attendant's select answer

The two attendant kinds carry the later party-recall and instance-exit
services, both past the v1.150 talk word. Selecting one must answer a
valid result with no service rows, and the same world NPC must stand in
every layer of its world definition (forgotten-world-attendants.md claim
1, #4891; the services are #4896).

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
attendantNpc

One attendant standing beside the fixture character as a world NPC of its
own world definition, carrying the later service option.
================
*/
func attendantNpc(definition instance.DefinitionID, option uint8) simulation.WorldNpc {
	return simulation.WorldNpc{
		World: definition,
		Npc: simulation.NpcDef{
			ObjectID: 244000, RefObjID: 36033, TidWord: 0x0146,
			Codename: "NPC_FWORLD_RECALL_PARTY", Name: "Pillar of Party Member Recall",
			AuthoredSpawn: true,
			Spawn:         simulation.Spawn{RegionID: 0x62A8, X: 963, Y: 20, Z: 458},
			Services:      simulation.NpcServices(0).With(option),
			TalkFlags:     0,
		},
	}
}

/*
================
TestAttendantSelectAnswersAnEmptyTalkWindow

A recall attendant's select is a typed result with zero flags: its 0x27
service has no v1.150 bit, and the client opens its talk window with no
rows rather than the request going unanswered.
================
*/
func TestAttendantSelectAnswersAnEmptyTalkWindow(t *testing.T) {
	character := testCharacter()
	rt, _ := newTestRuntime(character, testItems())
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true}
	definition := instance.ID(domain.CharacterWorldInstance(character)).Definition()
	attendant := attendantNpc(definition, simulation.NpcServiceRecallParty)
	rt.worldNpcs = []simulation.WorldNpc{attendant}

	outcome := rt.HandleObjectSelect(testDivision, character, wire.NewWriter(4).U32(attendant.Npc.ObjectID).Payload())
	if outcome.Refusal != "" {
		t.Fatalf("select refused: %s", outcome.Refusal)
	}
	want := wire.EncodeNpcObjectSelectResult(attendant.Npc.ObjectID, 0, 0)
	if len(outcome.Frames) != 1 || outcome.Frames[0].Opcode != wire.OpObjectSelectResult ||
		!bytes.Equal(outcome.Frames[0].Payload, want) {
		t.Fatalf("select frames = %+v, want the empty-talk result", outcome.Frames)
	}
}

/*
================
TestAttendantStandsInEveryLayerOfItsWorld

The same record is published in two layers of world 63, and not in
another world.
================
*/
func TestAttendantStandsInEveryLayerOfItsWorld(t *testing.T) {
	rt, _ := newTestRuntime(testCharacter(), testItems())
	attendant := attendantNpc(63, simulation.NpcServiceInstanceExit)
	rt.worldNpcs = []simulation.WorldNpc{attendant}

	for _, layer := range []uint16{1, 2} {
		npcs := rt.WorldNpcs(testDivision, uint32(instance.Pack(63, layer)))
		if len(npcs) != 1 || npcs[0].ObjectID != attendant.Npc.ObjectID {
			t.Fatalf("layer %d published %+v, want the attendant", layer, npcs)
		}
	}
	if npcs := rt.WorldNpcs(testDivision, uint32(instance.Pack(64, 1))); len(npcs) != 0 {
		t.Fatalf("world 64 published %+v, want none", npcs)
	}
}
