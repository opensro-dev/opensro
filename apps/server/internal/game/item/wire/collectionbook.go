/*
===========================================================================

collectionbook.go - the Collection Book's registered-slot snapshot
(the frame is the port's own, port choice 3)

#4898. The book is native to v1.188: it rides the player serialization at
login (research/findings/forgotten-world-collection-book-v1188.md,
section 3). The port's own bootstrap does not carry it, so the shard sends
the character's book as its own frame instead: once at enter-world and
again after every registration. Only this frame is the port's own; its
opcode 0x3FD4 is new: no v1.150 client or v1.188 server uses it, and a
client that predates it drops the unknown frame. With SRO_CAP110_TEMPLE
off nothing is ever sent.

Body, little-endian:

	u8  themeCount
	themeCount x { u32 themeID, u32 mask }

Only a theme with a non-zero mask is carried, sorted by theme ID. Bit
slot-1 of a theme's mask is the slot the player registered
(collectionbook.Register).

===========================================================================
*/

package wire

import (
	"encoding/binary"
	"slices"
)

// OpCollectionBookSnapshot is the port's own S->C registered-slot snapshot.
const OpCollectionBookSnapshot uint16 = 0x3FD4

// CollectionBookMaxThemes bounds one snapshot (a u8 count).
const CollectionBookMaxThemes = 255

/*
================
EncodeCollectionBookSnapshot

The character's theme masks as one frame body. An empty book is a valid
snapshot (themeCount 0): the client then knows the shard runs the book
with nothing registered. The map is not modified.
================
*/
func EncodeCollectionBookSnapshot(book map[uint32]uint32) []byte {
	themes := make([]uint32, 0, len(book))
	for themeID, mask := range book {
		if mask != 0 {
			themes = append(themes, themeID)
		}
	}
	slices.Sort(themes)
	if len(themes) > CollectionBookMaxThemes {
		themes = themes[:CollectionBookMaxThemes]
	}
	out := make([]byte, 0, 1+8*len(themes))
	out = append(out, uint8(len(themes)))
	for _, themeID := range themes {
		out = binary.LittleEndian.AppendUint32(out, themeID)
		out = binary.LittleEndian.AppendUint32(out, book[themeID])
	}
	return out
}
