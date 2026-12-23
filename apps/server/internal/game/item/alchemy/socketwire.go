/*
===========================================================================

socketwire.go - the socket alchemy request and its answers (#3911)

Port-only, behind SRO_SOCKET_ALCHEMY: the later client's own pair, 0x716A
and 0xB16A.

	request  [1][9]                        stop the insertion
	         [2][9][target][stone][index]  put a stone in a socket
	         [3][8][target][index]         make a socket
	         [4][10][target][index]        destroy a socket's stone
	answer   [2][action][u16 code]         refused
	         [1][1][9]                     the insertion stopped
	         [1][action][target][item]     done

An insertion that starts well has no answer until it completes.

===========================================================================
*/
package alchemy

import (
	"fmt"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	OpSocket       uint16 = 0x716a
	OpSocketResult uint16 = 0xb16a
)

// The request's action byte.
const (
	SocketCancel uint8 = 1
	SocketInsert uint8 = 2
	SocketMake   uint8 = 3
	SocketErase  uint8 = 4
)

const (
	socketSucceeded uint8 = 1
	socketRefused   uint8 = 2
)

// socketShapes is each action's second byte and its number of arguments.
var socketShapes = map[uint8]struct {
	kind      uint8
	arguments int
}{
	SocketCancel: {9, 0},
	SocketInsert: {9, 3},
	SocketMake:   {8, 2},
	SocketErase:  {10, 2},
}

/*
================
SocketRequest

Stone is the stone's bag slot, only for an insertion.
================
*/
type SocketRequest struct {
	Action, Target, Stone, Index uint8
}

/*
================
DecodeSocket
================
*/
func DecodeSocket(p []byte) (SocketRequest, error) {
	if len(p) < 2 {
		return SocketRequest{}, fmt.Errorf("alchemy: truncated socket request")
	}
	shape, known := socketShapes[p[0]]
	if !known || p[1] != shape.kind || len(p) != 2+shape.arguments {
		return SocketRequest{}, fmt.Errorf("alchemy: invalid socket request")
	}
	r := SocketRequest{Action: p[0]}
	switch r.Action {
	case SocketInsert:
		r.Target, r.Stone, r.Index = p[2], p[3], p[4]
	case SocketMake, SocketErase:
		r.Target, r.Index = p[2], p[3]
	}
	return r, nil
}

/*
================
SocketRefusedFrame
================
*/
func SocketRefusedFrame(action uint8, code SocketRefusal) wire.Frame {
	return wire.Frame{Opcode: OpSocketResult, Payload: wire.NewWriter(4).U8(socketRefused).U8(action).U16(uint16(code)).Payload()}
}

/*
================
SocketStoppedFrame
================
*/
func SocketStoppedFrame() wire.Frame {
	return wire.Frame{Opcode: OpSocketResult, Payload: []byte{socketSucceeded, SocketCancel, socketShapes[SocketCancel].kind}}
}

/*
================
SocketFrames

The used material's new count, then the answer with the changed item.
================
*/
func SocketFrames(action, target uint8, out SocketOutcome) []wire.Frame {
	left := uint16(0)
	var item inventory.Item
	for _, row := range out.Items {
		if row.Slot == out.Used {
			left = row.Quantity
		}
		if row.Slot == target {
			item = row
		}
	}
	answer := wire.NewWriter(3).U8(socketSucceeded).U8(action).U8(target).Payload()
	return []wire.Frame{
		{Opcode: OpMaterialCount, Payload: wire.NewWriter(4).U8(out.Used).U8(materialCountField).U16(left).Payload()},
		{Opcode: OpSocketResult, Payload: append(answer, item.Body().Encode()...)},
	}
}
