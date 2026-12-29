/*
===========================================================================

awakenwire.go - the Awaken Stone request and its answers (#4574)

Port-only, behind SRO_AWAKEN_STONES: the later client's own pair, 0x7568 and
0xB568, whose second byte 0x14 is the upgrade.

	request  [2][0x14]                          stop the upgrade
	         [1][0x14][2][gear][stone]          upgrade
	answer   [2][0x14][u16 code]                refused
	         [1][0x14][2]                       the upgrade stopped
	         [1][0x14][1][1][stone][u16 left]
	             [u32 made][gear][stone][item]  done; item only when made is 1

An upgrade that starts well has no answer until it completes.

===========================================================================
*/
package alchemy

import (
	"fmt"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	OpAwaken       uint16 = 0x7568
	OpAwakenResult uint16 = 0xb568
)

const (
	awakenStart uint8 = 1
	awakenStop  uint8 = 2
	awakenKind  uint8 = 0x14

	awakenSucceeded uint8 = 1
	awakenRefused   uint8 = 2
	awakenFinished  uint8 = 1
	awakenStopped   uint8 = 2

	awakenStopLength  = 2
	awakenStartLength = 5
	// The gear and the stone; the answer names the one stack that changed.
	awakenSlots         uint8 = 2
	awakenChangedStacks uint8 = 1
	awakenAnswerSize          = 13
)

/*
================
AwakenRequest
================
*/
type AwakenRequest struct {
	Stop          bool
	Target, Stone uint8
}

/*
================
DecodeAwaken
================
*/
func DecodeAwaken(p []byte) (AwakenRequest, error) {
	if len(p) < awakenStopLength || p[1] != awakenKind {
		return AwakenRequest{}, fmt.Errorf("alchemy: invalid awaken request")
	}
	switch {
	case p[0] == awakenStop && len(p) == awakenStopLength:
		return AwakenRequest{Stop: true}, nil
	case p[0] == awakenStart && len(p) == awakenStartLength && p[2] == awakenSlots:
		return AwakenRequest{Target: p[3], Stone: p[4]}, nil
	}
	return AwakenRequest{}, fmt.Errorf("alchemy: invalid awaken request")
}

/*
================
AwakenRefusedFrame
================
*/
func AwakenRefusedFrame(code AwakenRefusal) wire.Frame {
	return wire.Frame{Opcode: OpAwakenResult, Payload: wire.NewWriter(4).U8(awakenRefused).U8(awakenKind).U16(uint16(code)).Payload()}
}

/*
================
AwakenStoppedFrame
================
*/
func AwakenStoppedFrame() wire.Frame {
	return wire.Frame{Opcode: OpAwakenResult, Payload: []byte{awakenSucceeded, awakenKind, awakenStopped}}
}

/*
================
AwakenFrame

The finished attempt: the stones left, then the new item if there is one.
================
*/
func AwakenFrame(out AwakenOutcome) wire.Frame {
	left := uint16(0)
	if at, held := slotIndex(out.Items, out.Stone); held {
		left = out.Items[at].Quantity
	}
	made := uint32(0)
	var body []byte
	if at, held := slotIndex(out.Items, out.Target); held && out.Success {
		made, body = 1, itemBody(out.Items[at])
	}
	answer := wire.NewWriter(awakenAnswerSize).U8(awakenSucceeded).U8(awakenKind).U8(awakenFinished).
		U8(awakenChangedStacks).U8(out.Stone).U16(left).
		U32(made).U8(out.Target).U8(out.Stone).Payload()
	return wire.Frame{Opcode: OpAwakenResult, Payload: append(answer, body...)}
}

/*
================
itemBody
================
*/
func itemBody(item inventory.Item) []byte { return item.Body().Encode() }
