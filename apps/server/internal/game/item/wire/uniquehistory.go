/*
===========================================================================

uniquehistory.go - the Unique History feed (port-only, not native)

#4961: with SRO_UNIQUE_HISTORY on, a player's request (0x7FDA) is
answered with the shard's latest unique kills (0x3FDA) for the in-game
Unique History window. Both opcodes are port-only: no v1.150 client or
v1.188 server uses them, server wire and client dispatch were both
searched for them, and a client that predates them drops the unknown
opcode. With the flag off the request is ignored and nothing is sent.

The rows are the store's unique-kill ledger as recorded at kill time
(the ledger's caller names the killer), newest first, capped at the
window's hundred. No respawn delay is carried: when a dead unique
returns stays secret (owner, 2026-10-11).

Body, little-endian:

	request:  (empty)
	snapshot: u64 serverNowMs, u16 count, count x row
	row:      u32 refObjID, u8 nameLength, name bytes,
	          u8 killerLength, killer bytes, u64 atMs

===========================================================================
*/

package wire

import (
	"encoding/binary"
	"unicode/utf8"
)

// OpUniqueHistoryRequest is the port-only C->S "show me the history".
const OpUniqueHistoryRequest uint16 = 0x7FDA

// OpUniqueHistorySnapshot is the port-only S->C latest-kills answer.
const OpUniqueHistorySnapshot uint16 = 0x3FDA

// UniqueHistoryMaxRows bounds one snapshot: the window's latest hundred
// kills; older kills stay in the ledger but out of the window.
const UniqueHistoryMaxRows = 100

// uniqueHistoryMaxName bounds a name's bytes (a u8 length).
const uniqueHistoryMaxName = 64

// UniqueHistoryRow is one recorded unique kill: the unique's display
// name as the server resolves it now (empty only when the template row
// is gone), the killer the ledger recorded, and the kill's server time.
type UniqueHistoryRow struct {
	RefObjID uint32
	Name     string
	Killer   string
	AtMs     int64
}

/*
================
cutUniqueHistoryName

A name to its byte bound, cut on a character boundary: the window
decodes names as strict UTF-8 and refuses the whole answer over a
split character, so a long name shortens instead of breaking it.
================
*/
func cutUniqueHistoryName(name string) string {
	if len(name) <= uniqueHistoryMaxName {
		return name
	}
	name = name[:uniqueHistoryMaxName]
	for !utf8.ValidString(name) {
		name = name[:len(name)-1]
	}
	return name
}

/*
================
appendUniqueHistoryRow
================
*/
func appendUniqueHistoryRow(out []byte, row UniqueHistoryRow) []byte {
	name := cutUniqueHistoryName(row.Name)
	killer := cutUniqueHistoryName(row.Killer)
	out = binary.LittleEndian.AppendUint32(out, row.RefObjID)
	out = append(out, uint8(len(name)))
	out = append(out, name...)
	out = append(out, uint8(len(killer)))
	out = append(out, killer...)
	return binary.LittleEndian.AppendUint64(out, uint64(row.AtMs))
}

/*
================
EncodeUniqueHistorySnapshot
================
*/
func EncodeUniqueHistorySnapshot(rows []UniqueHistoryRow, serverNowMs int64) []byte {
	if len(rows) > UniqueHistoryMaxRows {
		rows = rows[:UniqueHistoryMaxRows]
	}
	out := binary.LittleEndian.AppendUint64(nil, uint64(serverNowMs))
	out = binary.LittleEndian.AppendUint16(out, uint16(len(rows)))
	for _, row := range rows {
		out = appendUniqueHistoryRow(out, row)
	}
	return out
}
