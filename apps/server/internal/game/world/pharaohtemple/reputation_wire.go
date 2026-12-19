/*
===========================================================================

reputation_wire.go - the Temple area Point window's wire frames (#5994)

The v1.696 client's AP icon (client RVA 0x680e70) sends the C->S ask
0x74DF with the one-byte body {1} (client RVA 0x947cd0). Its handler
(client RVA 0xa05240) reads the S->C answer 0xB4DF:

	mode byte 0
	for each of the two areas (Anubis then Haroeris):
	  u8 state, 4-byte schedule A, 4-byte schedule B,
	  u32 Trader/Hunter total, u32 Robber total

The client stores the fields at client RVA 0x5258b0 and 0x525f60, and
the window (client RVA 0xa559a0) shows the state label and the two
totals. Each 4-byte schedule stamp is month, day, hour, minute in shard
local time, read from the association's schedule define (Anubis & Isis
for Anubis, Haroeris & Seth for Haroeris) by schedule_stamps.go: the
first is the next window's opening and the second the latest opening at
or before now, both shifted by the world open time. The native slot
fill (client RVA 0xa56820) puts the first stamp under "Next Entering
time confirm" and prints the second then the first around " ~ " under
"AP". Mode byte 1 is the notice variant (the client reads one more
byte, 1 opening the notice dialog); this server does not send it.

The second answer opcode 0xB4E0 is four little-endian dwords in area
order (Anubis Trader/Hunter, Anubis Robber, Haroeris Trader/Hunter,
Haroeris Robber), with no mode byte; the v1.188 shard server builds it
16 bytes long from the same two rows.

The 0x74DF ask also has a second tag (0 + u32) from another client call
site (client RVA 0x92e7ed); what it asks is not decoded yet and is
refused silently, as an unknown area request would be.

===========================================================================
*/
package pharaohtemple

import "encoding/binary"

// OpTempleReputationRequest is the native C->S AP window ask (the AP
// icon click: one byte, 1).
const OpTempleReputationRequest uint16 = 0x74DF

// OpTempleReputationSnapshot is the native S->C Temple area Point
// answer: the two areas' state, schedule bytes and totals.
const OpTempleReputationSnapshot uint16 = 0xB4DF

// OpTempleReputationTotals is the native S->C totals-only answer: the
// four totals as little-endian dwords, no state or schedule bytes.
const OpTempleReputationTotals uint16 = 0xB4E0

/*
================
DecodeTempleReputationRequest

Whether the payload is the AP window's ask (the one-byte tag 1). The
other 0x74DF tag is not one.
================
*/
func DecodeTempleReputationRequest(payload []byte) bool {
	return len(payload) == 1 && payload[0] == 1
}

/*
================
EncodeTempleReputationSnapshot

One 0xB4DF mode-0 body: both associations in the window's slot order
(Anubis first, Haroeris second), each with its state, two 4-byte
schedule stamps and its Trader/Hunter then Robber total.
================
*/
func EncodeTempleReputationSnapshot(snapshot Snapshot) []byte {
	out := []byte{0}
	for _, entry := range []Entry{snapshot.Anubis, snapshot.Haroeris} {
		out = append(out, entry.State)
		out = append(out, entry.Start[:]...)
		out = append(out, entry.End[:]...)
		out = binary.LittleEndian.AppendUint32(out, uint32(entry.Hunter))
		out = binary.LittleEndian.AppendUint32(out, uint32(entry.Robber))
	}
	return out
}

/*
================
EncodeTempleReputationTotals

One 0xB4E0 body: the four totals as little-endian dwords in area
order, matching _AssociationReputation's columns.
================
*/
func EncodeTempleReputationTotals(standing Standing) []byte {
	out := make([]byte, 0, 16)
	for _, value := range []int32{
		standing.AnubisTraderHunter, standing.AnubisRobber,
		standing.HaroerisTraderHunter, standing.HaroerisRobber,
	} {
		out = binary.LittleEndian.AppendUint32(out, uint32(value))
	}
	return out
}
