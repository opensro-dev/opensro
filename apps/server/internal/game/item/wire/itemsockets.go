/*
===========================================================================

itemsockets.go - an item's sockets on the wire (#3911)

Port-only, behind SRO_SOCKET_ALCHEMY. The later client's item record lists
the made sockets after the magic options: a count, then per socket its index
and two words. The v1.150 record has no such list, so the port appends one
to an equipment body and marks the body with a flag in its reference; a body
without a made socket is byte for byte the native one.

	[u8 count] count x [u8 index][u32 stone item id, 0 empty][u8 level]

===========================================================================
*/
package wire

import (
	"fmt"

	"opensro.online/server/internal/domain"
)

const socketEntrySize = 1 + 4 + 1

/*
================
carriesSockets
================
*/
func (b ItemBody) carriesSockets() bool {
	return (b.TypeFlags == 0 || !IsEtcBand(b.TypeFlags)) && !IsCosSummoner(b.TypeFlags) &&
		!IsMonsterCapsule(b.TypeFlags) && !IsMagicCube(b.TypeFlags) && b.Sockets.Made() > 0
}

/*
================
writeSockets
================
*/
func writeSockets(w *Writer, sockets domain.ItemSockets) {
	w.U8(uint8(sockets.Made()))
	for index, socket := range sockets {
		if socket.Made {
			w.U8(uint8(index)).U32(socket.Stone).U8(socket.Level)
		}
	}
}

/*
================
readSockets
================
*/
func readSockets(r *Reader) (domain.ItemSockets, error) {
	var sockets domain.ItemSockets
	count, err := r.U8()
	if err != nil {
		return sockets, err
	}
	for range count {
		index, err := r.U8()
		if err != nil {
			return sockets, err
		}
		stone, err := r.U32()
		if err != nil {
			return sockets, err
		}
		level, err := r.U8()
		if err != nil {
			return sockets, err
		}
		if int(index) >= len(sockets) || sockets[index].Made {
			return sockets, fmt.Errorf("wire: item socket %d is out of range or listed twice", index)
		}
		sockets[index] = domain.ItemSocket{Made: true, Stone: stone, Level: level}
	}
	return sockets, nil
}
