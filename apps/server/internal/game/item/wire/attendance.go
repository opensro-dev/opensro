/*
===========================================================================

attendance.go - the attendance calendar snapshot and request (port-only)

#3255: with SRO_ATTENDANCE on, every entered session is kept told of its
character's attendance month for the client's calendar window: one
snapshot (0x3FD2) on first sight and whenever the month changes - a
check-in, a claim, the 04:00 UTC day turn. The client marks today or
claims a reward with 0x7FD2. 0x3FD2/0x7FD2 are port-only: no v1.150
client or v1.188 server uses them (0x3FC0..0x3FD1 and 0x7FCA/0x7FCF are
the band's other port-only allocations, server wire and client dispatch
searched). A client that predates them drops 0x3FD2 and never sends
0x7FD2, so no release-protocol bump carries them. With the flag off
nothing is ever sent and 0x7FD2 is ignored.

Snapshot body, little-endian:

	u32 monthKey (YYYYMM of the attendance month)
	u8 today (day of the month, 1..31)
	u8 daysInMonth (the END marker's day)
	u32 checked (bit d-1 set for each checked day d)
	u8 continuityClaimed, u8 accumulationClaimed (bit i set for each
		received tier i)
	u8 continuityTiers, then that many tiers
	u8 accumulationTiers, then that many tiers
		tier: u8 days, u8 items, then that many
			(u16 count, u16 codenameLen, codename)
	u64 nextResetMs (the next 04:00 UTC day turn)
	u64 serverNowMs (the build instant; the client anchors its
		countdown on it. It rides last so the sender's changed-bytes
		check can ignore it)

Request body (0x7FD2):

	empty or u8 0                 check in today
	u8 1, u8 tierIndex            claim continuity tier
	u8 2, u8 tierIndex            claim accumulation tier

===========================================================================
*/

package wire

import "encoding/binary"

// OpAttendanceSnapshot is the port-only S->C attendance calendar snapshot.
const OpAttendanceSnapshot uint16 = 0x3FD2

// OpAttendanceCheckIn is the port-only C->S attendance request.
const OpAttendanceCheckIn uint16 = 0x7FD2

// The 0x7FD2 operation bytes.
const (
	AttendanceOpCheckIn           = 0
	AttendanceOpClaimContinuity   = 1
	AttendanceOpClaimAccumulation = 2
)

// AttendanceClockBytes is the trailing serverNowMs a changed-bytes check skips.
const AttendanceClockBytes = 8

// The body's field limits: a u8 list length and day count, a u16 item
// count and codename length.
const (
	attendanceMaxList     = 0xff
	attendanceMaxDays     = 0xff
	attendanceMaxCount    = 0xffff
	attendanceMaxCodename = 0xffff
)

/*
================
AttendanceReward

One item a tier pays: its codename and count.
================
*/
type AttendanceReward struct {
	Codename string
	Count    int
}

/*
================
AttendanceTier

One reward row: the day threshold and the items it pays.
================
*/
type AttendanceTier struct {
	Days    int
	Rewards []AttendanceReward
}

/*
================
AttendanceSnapshot

One account's attendance month, encoded by EncodeAttendanceSnapshot.
================
*/
type AttendanceSnapshot struct {
	MonthKey            int
	Today               int
	DaysInMonth         int
	Checked             uint32
	ContinuityClaimed   uint8
	AccumulationClaimed uint8
	ContinuityTiers     []AttendanceTier
	AccumulationTiers   []AttendanceTier
	NextResetMs         int64
	ServerNowMs         int64
}

/*
================
EncodeAttendanceSnapshot

The snapshot's bytes. Tier thresholds clamp to the u8 the body carries,
item counts to the u16; tier and item lists are cut at 255 entries and
codenames at 0xffff bytes.
================
*/
func EncodeAttendanceSnapshot(s AttendanceSnapshot) []byte {
	out := make([]byte, 0, 64)
	out = binary.LittleEndian.AppendUint32(out, uint32(max(0, s.MonthKey)))
	out = append(out, byte(min(max(0, s.Today), 0xff)), byte(min(max(0, s.DaysInMonth), 0xff)))
	out = binary.LittleEndian.AppendUint32(out, s.Checked)
	out = append(out, s.ContinuityClaimed, s.AccumulationClaimed)
	out = appendAttendanceTiers(out, s.ContinuityTiers)
	out = appendAttendanceTiers(out, s.AccumulationTiers)
	out = binary.LittleEndian.AppendUint64(out, uint64(max(0, s.NextResetMs)))
	out = binary.LittleEndian.AppendUint64(out, uint64(max(0, s.ServerNowMs)))
	return out
}

/*
================
appendAttendanceTiers

One tier list: its length, then each tier's days and items.
================
*/
func appendAttendanceTiers(out []byte, tiers []AttendanceTier) []byte {
	tiers = tiers[:min(len(tiers), attendanceMaxList)]
	out = append(out, byte(len(tiers)))
	for _, tier := range tiers {
		out = append(out, byte(min(max(0, tier.Days), attendanceMaxDays)))
		out = appendAttendanceRewards(out, tier.Rewards)
	}
	return out
}

/*
================
appendAttendanceRewards

One tier's items: their number, then each count and codename.
================
*/
func appendAttendanceRewards(out []byte, rewards []AttendanceReward) []byte {
	rewards = rewards[:min(len(rewards), attendanceMaxList)]
	out = append(out, byte(len(rewards)))
	for _, reward := range rewards {
		out = binary.LittleEndian.AppendUint16(out, uint16(min(max(0, reward.Count), attendanceMaxCount)))
		codename := []byte(reward.Codename)
		codename = codename[:min(len(codename), attendanceMaxCodename)]
		out = binary.LittleEndian.AppendUint16(out, uint16(len(codename)))
		out = append(out, codename...)
	}
	return out
}
