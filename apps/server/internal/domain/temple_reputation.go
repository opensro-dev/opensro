/*
===========================================================================

temple_reputation.go - the Egypt temple area standings (v1.188 rule)

One division's four area-point totals, matching the shard's
_AssociationReputation rows: the Anubis and Haroeris associations, each
with the Trader/Hunter and Robber (Thief) union values. The game server
persists them through _UpdateAssociationReputation (the pinned shard
backup, sha256 b4d85a04...), whose four parameters name these fields;
the row also holds PriorOccupation, which no port path uses yet.

===========================================================================
*/
package domain

// TempleReputation is one division's four Egypt temple area-point totals,
// plus each area's last opened gate period (port-only: the window start
// in Unix ms, zero for never). The period start is saved with the reset
// it caused, so a restart inside a window never opens it a second time.
type TempleReputation struct {
	AnubisTraderHunter    int32 `json:"anubisTraderHunter"`
	AnubisRobber          int32 `json:"anubisRobber"`
	HaroerisTraderHunter  int32 `json:"haroerisTraderHunter"`
	HaroerisRobber        int32 `json:"haroerisRobber"`
	AnubisPeriodStartMs   int64 `json:"anubisPeriodStartMs,omitempty"`
	HaroerisPeriodStartMs int64 `json:"haroerisPeriodStartMs,omitempty"`
}
