/*
===========================================================================

objectselect.go - Package wire.

===========================================================================
*/

package wire

import "fmt"

// Object select/interact plane, C->S opcode 0x745A.
//
// The request is a bare [u32le gid], 4 bytes, with TWO native send sites
// (same opcode, same shape - W3/C3 dual-use pin, server-wave seq 38/51):
//
//   - object select/interact: clicking a world object routes its gid here
//     (live native gateway trace: clicking the spawned NPC_EU_SMITH sent
//     0x745A body 41 0D 03 00 = gid 200001);
//   - stop / clear-marker: the client's CGInterface_SendNpcSelect745A
//     (client 0x692C18) sends the marker id after setting the
//     move-stop-pending byte (+0x4fa); the Action pane's case-5 command
//     feeds it the nearest flagged monster gid (client
//     World_FindClosestNpcWithinRange).
//
// S->C twin 0xB45A (client CPSMission_OnNpcSelectResponse0xB45A) is
// the interaction result that opens the NPC talk window. The browser reconstruction folded its live-CICNPC arm,
// which retires the old "unconsumable
// response" ruling from server-wave seq 51: this server now answers the
// live roster-NPC and monster grants with the typed encoders below. The
// client fold now also hosts its non-character/local-player and
// CITeleportGate arms, but this server still has no proven response body for
// successful player/ground selects and no static teleport-gate authority.
// It therefore emits only the two authority-backed shapes below. The
// grant/silence policy lives in internal/game/action/select.go.
const (
	// OpObjectSelectRequest is the client's object select/interact request.
	OpObjectSelectRequest uint16 = 0x745A
	// OpObjectSelectResult is the S->C interaction result (0xB45A,
	// client CPSMission_OnNpcSelectResponse0xB45A), emitted on live
	// roster-NPC and monster grant paths.
	OpObjectSelectResult uint16 = 0xB45A
)

// ObjectSelectRequestSize is the exact 0x745A body size: one u32 gid.
const ObjectSelectRequestSize = 4

/*
================
DecodeObjectSelectRequest

DecodeObjectSelectRequest parses a 0x745A body: exactly [u32le gid].
================
*/
func DecodeObjectSelectRequest(payload []byte) (uint32, error) {
	if len(payload) != ObjectSelectRequestSize {
		return 0, fmt.Errorf("wire: 0x745A body %d bytes, want exactly %d", len(payload), ObjectSelectRequestSize)
	}
	r := NewReader(payload)
	gid, err := r.U32()
	if err != nil {
		return 0, err
	}
	return gid, nil
}

/*
================
EncodeObjectSelectRefusal

EncodeObjectSelectRefusal is the 0xB45A refusal [u8 result=2][u8 code]
(client 7651F1 consumes it without granting a target; only code 7
shows text).
================
*/
func EncodeObjectSelectRefusal(code uint8) []byte {
	return NewWriter(2).U8(2).U8(code).Payload()
}

/*
================
EncodeNpcObjectSelectResult

EncodeNpcObjectSelectResult composes the S->C 0xB45A grant body for a
live roster NPC, in the field order of the client's folded
CPSMission_OnNpcSelectResponse0xB45A. A live CICNPC dynamic-casts to
CICharactor (CICNPC -> CICNonuser -> CICharactor), so the read takes the
CHARACTER arm and the vitals-mask byte IS present:

	{u8 result=1}{u32le gid}{u8 vitalsMask=0}{u32le capabilityFlags}{u8 npcExtra}

The bytes must stay identical to the client-side oracle
devComposeSyntheticB45A for the same inputs - the harness parity suite consumes
exactly this shape. Deliberate omissions, all pinned by the fold:

  - vitalsMask stays 0. Bit 1 would append an HP dword this server has
    no vitals plane to source, and bits 2/4 (VITAL_INFO_MP /
    VITAL_INFO_ABNORMAL) are ASSERT-FATAL client-side - mirrored as
    throws in the fold, so they must never ride the wire.
  - capabilityFlags never carries 0x40000000 here: a gate pulley's
    grant is EncodeGatePulleySelectResult, which writes the u16 that
    bit promises before npcExtra.
  - npcExtra 0 appends no menu row; a nonzero value forces the 0x38
    talkbox row (client CIFNPCTalk_AppendFlagWarRows). The roster emits
    it only for the Capture
    the Flag registration NPC while sign-up is open (reference server event writer;
    action/flagwar.go owns the value), so no menu action appears that
    retail never granted.

================
*/
func EncodeNpcObjectSelectResult(gid, capabilityFlags uint32, npcExtra uint8) []byte {
	w := NewWriter(11)
	w.U8(1).
		U32(gid).
		U8(0).
		U32(capabilityFlags).
		U8(npcExtra)
	return w.Payload()
}

/*
================
EncodeGatePulleySelectResult

A gate pulley's select grant: the NPC grant with the gate's state word
(bit 1 open) between the capability word and npcExtra,

	{u8 result=1}{u32le gid}{u8 vitalsMask=0}{u32le capabilityFlags}{u16le state}{u8 npcExtra}

The client reads the word, then on bit 0x40000000 the u16 into the talk
window's pulley latch (client 764E8C), and only then the event byte
(client 764EAC); the v1.188 server writes them in the same order (#5504).
state 0 answers for a pulley naming no live gate, matching the latch's
own starting value.
================
*/
func EncodeGatePulleySelectResult(gid, capabilityFlags uint32, state uint16, npcExtra uint8) []byte {
	w := NewWriter(13)
	w.U8(1).
		U32(gid).
		U8(0).
		U32(capabilityFlags).
		U16(state).
		U8(npcExtra)
	return w.Payload()
}

/*
================
EncodeMonsterObjectSelectResult

EncodeMonsterObjectSelectResult composes the non-CICUser character arm
used when a live monster is selected:

	{u8 result=1}{u32le gid}{u8 vitalsMask=1}{u32le currentHP}{u32le flags=0}

Exact CICMonster is not CICNPC, so there is no npcExtra byte. Flags zero
keeps the client's 0x00765054 talk-window branch closed while the common
client CGInterface_SetSelectedTargetGid /
CGInterface_SetInteractionTargetGid selection tail rebuilds the target
HUD.
================
*/
func EncodeMonsterObjectSelectResult(gid, currentHP uint32) []byte {
	w := NewWriter(14)
	w.U8(1).
		U32(gid).
		U8(1).
		U32(currentHP).
		U32(0)
	return w.Payload()
}
