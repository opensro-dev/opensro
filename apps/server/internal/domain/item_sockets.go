/*
===========================================================================

item_sockets.go - an item's sockets and the stones in them (#3911)

Port-only, not native to v1.150, behind SRO_SOCKET_ALCHEMY. The later client
keeps three sockets on an item: not made, made and empty, or filled with one
socket stone at a level. The stone and the level name the skill the item
lends while it is worn.

A fixed array: it copies with its row and compares with ==, so no path that
moves an item can share or drop its stones by accident.

===========================================================================
*/
package domain

// MaxItemSockets is the later client's limit, whatever an item's row says.
const MaxItemSockets = 3

/*
================
ItemSocket

Stone is the socket stone's item id, 0 while the socket is empty; Level is
its rank from 1.
================
*/
type ItemSocket struct {
	Made  bool   `json:"made,omitzero"`
	Stone uint32 `json:"stone,omitzero"`
	Level uint8  `json:"level,omitzero"`
}

/*
================
ItemSockets
================
*/
type ItemSockets [MaxItemSockets]ItemSocket

/*
================
ItemSockets.Made
================
*/
func (s ItemSockets) Made() int {
	made := 0
	for _, socket := range s {
		if socket.Made {
			made++
		}
	}
	return made
}
