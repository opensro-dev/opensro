/*
===========================================================================

battlearena_match.go - the Battle Arena match frames (port-only)

Port-only, not native to v1.150: the later client's own 0x34D2 frames
for a running match, as the v1.188 reference server writes them and
the later client reads them (client 89F860 codes, 89C940 0xFF subs)
(#3910):

  - {4}{u8 mode}{u8 rule}: the arena is set; the client arms its match
    state and, for a rule other than Flag, opens the rank window.
  - {8}{u32 play ms}: the match begins (the clock the client counts).
  - {5}{u8 mode}: the match has ended (UIIT_MGS_ARENA_END).
  - {9}{u8 mode}{u8 outcome}{u8 coins}{u32 skill exp}: one
    participant's result (outcome 1 win, 2 lose, 3 draw).
  - {0xFF}{0x40}{u32 points}: the scorer's "Earn [%d] points".
  - {0xFF}{0x41}{u32 side A}{u32 side B}{u8 n} then n times
    {u8 side}{str name}{u32 points}: the team score and the rank list.
  - {0xFF}{0xF0}{u32 end clock}{u32 now clock}{u8 mode}{u8 rule}: the
    match state; the client re-arms the score windows and its timer
    plate with end - now milliseconds left (the reference server's
    writer puts its match clock and its last tick there; the later
    client subtracts the second from the first, 89D1C4).
  - {0xFF}{0xF1}: the revival notice ("You will now be moved to the
    starting point ... in %d sec(s)"): the reference server's answer to
    a dead fighter's revival request in the arena, never the end.
  - {0xFF}{0xF2}: the reward could not be given (a full bag).

===========================================================================
*/
package wire

// The match codes.
const (
	battleArenaCodeArm    uint8 = 0x04
	battleArenaCodeEnd    uint8 = 0x05
	battleArenaCodeBegin  uint8 = 0x08
	battleArenaCodeResult uint8 = 0x09
)

// The match's 0xFF subs.
const (
	battleArenaSubPoints      uint8 = 0x40
	battleArenaSubScores      uint8 = 0x41
	battleArenaSubSync        uint8 = 0xF0
	battleArenaSubEndGuidance uint8 = 0xF1
	battleArenaSubRewardLost  uint8 = 0xF2
)

/*
================
BattleArenaRankRow

One rank-list row: the scorer's side, name and points.
================
*/
type BattleArenaRankRow struct {
	Side   uint8
	Name   string
	Points uint32
}

/*
================
EncodeBattleArenaArm
================
*/
func EncodeBattleArenaArm(mode, rule uint8) []byte {
	return NewWriter(3).U8(battleArenaCodeArm).U8(mode).U8(rule).Payload()
}

/*
================
EncodeBattleArenaBegin
================
*/
func EncodeBattleArenaBegin(playMs uint32) []byte {
	return NewWriter(5).U8(battleArenaCodeBegin).U32(playMs).Payload()
}

/*
================
EncodeBattleArenaEnd
================
*/
func EncodeBattleArenaEnd(mode uint8) []byte {
	return NewWriter(2).U8(battleArenaCodeEnd).U8(mode).Payload()
}

/*
================
EncodeBattleArenaResult
================
*/
func EncodeBattleArenaResult(mode, outcome, coins uint8, skillExp uint32) []byte {
	return NewWriter(8).U8(battleArenaCodeResult).U8(mode).U8(outcome).U8(coins).U32(skillExp).Payload()
}

/*
================
EncodeBattleArenaPoints
================
*/
func EncodeBattleArenaPoints(points uint32) []byte {
	return NewWriter(6).U8(battleArenaAnswerTag).U8(battleArenaSubPoints).U32(points).Payload()
}

/*
================
EncodeBattleArenaScores
================
*/
func EncodeBattleArenaScores(sideA, sideB uint32, rows []BattleArenaRankRow) []byte {
	w := NewWriter(11 + len(rows)*16).U8(battleArenaAnswerTag).U8(battleArenaSubScores).
		U32(sideA).U32(sideB).U8(uint8(len(rows)))
	for _, row := range rows {
		w.U8(row.Side).Str(row.Name).U32(row.Points)
	}
	return w.Payload()
}

/*
================
EncodeBattleArenaSync

endMs and nowMs are one clock's readings (truncated to 32 bits; only
their difference, the time left, is read).
================
*/
func EncodeBattleArenaSync(endMs, nowMs uint32, mode, rule uint8) []byte {
	return NewWriter(12).U8(battleArenaAnswerTag).U8(battleArenaSubSync).
		U32(endMs).U32(nowMs).U8(mode).U8(rule).Payload()
}

/*
================
EncodeBattleArenaEndGuidance

The {0xFF, 0xF1} revival notice (the client's
UIIT_MGS_ARENA_END_GUIDANCE line, "moved to the starting point of the
Battle Arena in %d sec(s)" with a fixed 10): the answer to a dead
fighter's revival request, which queues the revival
(action/battlearena_revival.go).
================
*/
func EncodeBattleArenaEndGuidance() []byte {
	return NewWriter(2).U8(battleArenaAnswerTag).U8(battleArenaSubEndGuidance).Payload()
}

/*
================
EncodeBattleArenaRewardLost
================
*/
func EncodeBattleArenaRewardLost() []byte {
	return NewWriter(2).U8(battleArenaAnswerTag).U8(battleArenaSubRewardLost).Payload()
}
