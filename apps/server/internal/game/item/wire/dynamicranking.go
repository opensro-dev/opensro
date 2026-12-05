/*
===========================================================================

dynamicranking.go - the Dynamic Ranking feed (port-only, not native)

#4960: with SRO_DYNAMIC_RANKING on, a player's request (0x7FDC, one
board byte) is answered with that board's top fifty (0x3FDC) for the
in-game Dynamic Ranking window. Both opcodes are port-only: no v1.150
client or v1.188 server uses them, server wire and client dispatch
were both searched for them, and a client that predates them drops
the unknown opcode. With the flag off the request is ignored and
nothing is sent.

The boards are the public rankings' level and unique-kills orderings
(agent/publicstats), composed at answer time from the same roster and
kill ledger the site reads, so the window and the site can never
disagree. Every request composes fresh: the window asks when it
opens, picks a board, and asks again while it stays open (the
client's cadence is documented in the window's hud).

Body, little-endian:

	request:  u8 board (0 level, 1 unique kills)
	snapshot: u64 serverNowMs, u8 board, u16 count, count x row
	row:      u8 nameLength, name bytes, u16 level, u32 uniqueKills

===========================================================================
*/

package wire

import (
	"encoding/binary"
)

// OpDynamicRankingRequest is the port-only C->S "show me a board".
const OpDynamicRankingRequest uint16 = 0x7FDC

// OpDynamicRankingSnapshot is the port-only S->C board answer.
const OpDynamicRankingSnapshot uint16 = 0x3FDC

// The boards a request may name, in the window's tab order.
const (
	DynamicRankingBoardLevel   uint8 = 0
	DynamicRankingBoardUniques uint8 = 1
)

// DynamicRankingMaxRows bounds one snapshot: the window's top fifty;
// the order below the fiftieth stays on the site.
const DynamicRankingMaxRows = 50

// DynamicRankingRow is one ranked player: the name as recorded, the
// level and the unique kills the ledger counts for them.
type DynamicRankingRow struct {
	Name        string
	Level       uint16
	UniqueKills uint32
}

/*
================
appendDynamicRankingRow
================
*/
func appendDynamicRankingRow(out []byte, row DynamicRankingRow) []byte {
	name := cutUniqueHistoryName(row.Name)
	out = append(out, uint8(len(name)))
	out = append(out, name...)
	out = binary.LittleEndian.AppendUint16(out, row.Level)
	return binary.LittleEndian.AppendUint32(out, row.UniqueKills)
}

/*
================
EncodeDynamicRankingSnapshot
================
*/
func EncodeDynamicRankingSnapshot(board uint8, rows []DynamicRankingRow, serverNowMs int64) []byte {
	if len(rows) > DynamicRankingMaxRows {
		rows = rows[:DynamicRankingMaxRows]
	}
	out := binary.LittleEndian.AppendUint64(nil, uint64(serverNowMs))
	out = append(out, board)
	out = binary.LittleEndian.AppendUint16(out, uint16(len(rows)))
	for _, row := range rows {
		out = appendDynamicRankingRow(out, row)
	}
	return out
}
