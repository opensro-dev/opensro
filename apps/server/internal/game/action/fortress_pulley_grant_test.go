/*
===========================================================================

fortress_pulley_grant_test.go - a gate pulley's 0xB45A select grant

Pins the native field order of a pulley's grant: the gate's u16 state
word comes before the u8 event byte (#5504).

===========================================================================
*/

package action

import (
	"bytes"
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	pulleyGrantTestRef      = 19566  // STRUCTURE_GATE_PULLEY_JA_01, names gateFixture's zone 88
	pulleyGrantTestGid      = 900001 // a gid no fixture roster row uses
	pulleyGrantTestOpenWord = 2      // the gate state word an open request writes
)

/*
================
TestGatePulleyGrantWritesTheStateWordBeforeTheEventByte

Red before #5504: the port appended the gate state after the event byte.
The client reads the u32 word, then (bit 0x40000000) the u16 pulley latch
at client 764E8C, and only then the u8 event byte at client 764EAC; the
v1.188 server's select writer has the same order. With the gate open the
grant is [1][gid][0][word][u16 2][u8 0].
================
*/
func TestGatePulleyGrantWritesTheStateWordBeforeTheEventByte(t *testing.T) {
	rt, c, jangan, _ := gateFixture(t)
	operator := gateMember(rt, c, domain.GuildFortressRoleCommander)
	opened := rt.fortressGatePulley(testDivision, operator, simulation.NpcDef{RefObjID: pulleyGrantTestRef},
		siege.Interaction{Action: siege.ActionGate, Fortress: jangan, Value16: pulleyGrantTestOpenWord})
	if len(opened.Frames) == 0 || opened.Frames[0].Payload[1] != 1 {
		t.Fatalf("the pulley did not open the gate: %+v", opened)
	}

	pulley := simulation.NpcDef{
		ObjectID:  pulleyGrantTestGid,
		RefObjID:  pulleyGrantTestRef,
		TidWord:   0x0146,
		Codename:  "STRUCTURE_GATE_PULLEY_JA_01",
		TalkFlags: simulation.NpcTalkFlagGatePulley,
	}
	pulley.Services = pulley.Services.With(simulation.NpcServiceGatePulley)
	world := instance.ID(domain.CharacterWorldInstance(operator)).Definition()
	rt.worldNpcs = append(rt.worldNpcs, simulation.WorldNpc{World: world, Npc: pulley})
	rt.NpcSpawn.AtPlayer = true

	outcome := rt.HandleObjectSelect(testDivision, operator, selectBody(pulley.ObjectID))
	if outcome.Refusal != "" || len(outcome.Frames) != 1 || outcome.Frames[0].Opcode != wire.OpObjectSelectResult {
		t.Fatalf("pulley select = %+v, want one 0xB45A grant", outcome)
	}
	want := []byte{0x01}
	want = binary.LittleEndian.AppendUint32(want, pulley.ObjectID)
	want = append(want, 0x00)
	want = binary.LittleEndian.AppendUint32(want, simulation.NpcTalkFlagGatePulley)
	want = binary.LittleEndian.AppendUint16(want, pulleyGrantTestOpenWord)
	want = append(want, 0x00)
	if got := outcome.Frames[0].Payload; !bytes.Equal(got, want) {
		t.Fatalf("pulley grant\n got % X\nwant % X (state word at 10..11, event byte at 12)", got, want)
	}
}
