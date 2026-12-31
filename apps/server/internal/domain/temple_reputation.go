/*
===========================================================================

temple_reputation.go - the Egypt temple area standings (v1.188 rule)

One division's four area-point totals, matching the shard's
_AssociationReputation rows: the Anubis and Haroeris associations, each
with the Trader/Hunter and Robber (Thief) union values. The game server
persists them through _UpdateAssociationReputation (the pinned shard
backup, sha256 b4d85a04...), whose four parameters name these fields.
The table also has a PriorOccupation column in the native schema and
the reference server's descriptor, but its loader reads only Reputation
and its update proc writes only the four totals, so the port does not
carry it.

===========================================================================
*/
package domain

// TempleReputation is one division's four Egypt temple area-point totals,
// plus each area's last opened gate period (port-only: the gate-open
// instant in Unix ms, zero for never, and the entrance state it decided).
// Both are saved with the reset they caused, so a restart later in a window
// never opens it again and still knows who may enter.
type TempleReputation struct {
	AnubisTraderHunter    int32 `json:"anubisTraderHunter"`
	AnubisRobber          int32 `json:"anubisRobber"`
	HaroerisTraderHunter  int32 `json:"haroerisTraderHunter"`
	HaroerisRobber        int32 `json:"haroerisRobber"`
	AnubisPeriodStartMs   int64 `json:"anubisPeriodStartMs,omitempty"`
	HaroerisPeriodStartMs int64 `json:"haroerisPeriodStartMs,omitempty"`
	AnubisPeriodState     uint8 `json:"anubisPeriodState,omitempty"`
	HaroerisPeriodState   uint8 `json:"haroerisPeriodState,omitempty"`
}
