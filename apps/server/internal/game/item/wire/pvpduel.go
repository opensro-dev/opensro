/*
===========================================================================

pvpduel.go - the ranked duel's frames (port-only, custom)

SRO_PVP_QUEUE (owner request 2026-12-11). Two port-only opcodes, free on
both sides: no v1.150 client or v1.188 server uses them, the server's
wire and the client's dispatch were searched, and a client that
predates them drops the unknown opcode. With the switch off the request
is ignored and nothing is sent, so the client shows no duel icon (it
shows one once a status answer arrives).

Request (C->S 0x7FE1), little-endian, u8 command first:

	join:   u8 1, u8 mode (1 1v1, 2 2v2)
	leave:  u8 2
	status: u8 3, [u8 flags]
	board:  u8 4, u8 mode, u16 page
	matches: u8 5, u16 page        (the live matches, to watch one)
	watch:   u8 6, u32 matchID     (spectate it)
	unwatch: u8 7                  (leave spectating)
	surrender: u8 8                (give the running match up)
	ready:   u8 9                  (ready for the round: end the warmup)

	A status ask's flags byte, bit 0 (PvpDuelStatusLobby), asks for the
	lobby word as well, at once and at every change after. Bit 1
	(PvpDuelStatusReady) says the client knows event 10. A client that
	predates them sends no flags and never hears event 7 or 10, which it
	would refuse.

Event (S->C 0x3FE1), u8 kind first:

	status:  u8 1, u8 queuedMode (0 none), u32 waitedMs, u32 estimateMs,
	         2 x standing (1v1 then 2v2)
	refusal: u8 2, u8 code
	duel:    u8 3, u8 mode, u8 phase, u8 round, u8 ours, u8 theirs,
	         u32 phaseLeftMs, u16 region, f32 x, f32 z, u16 radius,
	         u8 count, count x fighter
	leash:   u8 4, u8 outside, u32 forfeitLeftMs
	result:  u8 5, u8 outcome, i16 delta, u16 rating
	board:   u8 6, u8 mode, u16 page, u16 pages, u32 total, u8 count,
	         count x row, u8 hasOwn, [row]
	lobby:   u8 7, u16 queued1v1, u16 queued2v2, u16 matches
	matches: u8 8, u16 page, u16 pages, u8 count, count x live
	watch:   u8 9, u32 matchID (0: not watching)
	ready:   u8 10, u8 mine, u8 ready, u8 fighters (this warmup's count)

	A client older than the spectators never sends 5 to 7 and so never
	hears events 8 and 9; a spectator hears its match as duel states
	(event 3) seen from the first side, never a leash or a result.

	standing: u16 rating, u32 wins, u32 losses, u32 rank
	fighter:  u8 side (0 ours, 1 theirs), u8 nameLength, name, u16 rating
	row:      u32 rank, u8 nameLength, name, u16 level, u16 rating,
	          u32 wins, u32 losses
	live:     u32 id, u8 mode, u8 phase, u8 round, u8 firstWins,
	          u8 secondWins, u8 count, count x fighter (side 0 first)

===========================================================================
*/

package wire

import (
	"encoding/binary"
	"math"
)

// The duel's opcodes.
const (
	OpPvpDuelRequest uint16 = 0x7FE1
	OpPvpDuelEvent   uint16 = 0x3FE1
)

// Request commands.
const (
	PvpDuelJoin   uint8 = 1
	PvpDuelLeave  uint8 = 2
	PvpDuelStatus uint8 = 3
	PvpDuelBoard  uint8 = 4
	// The spectators' requests (owner, 2026-12-12).
	PvpDuelMatches uint8 = 5
	PvpDuelWatch   uint8 = 6
	PvpDuelUnwatch uint8 = 7
	// A fighter gives the match up.
	PvpDuelSurrender uint8 = 8
	// A fighter is ready for the round.
	PvpDuelReady uint8 = 9
)

// PvpDuelStatusLobby is the status ask's flag for the lobby word.
const PvpDuelStatusLobby uint8 = 1

// PvpDuelStatusReady is the status ask's flag of a client that knows the
// ready count (event 10).
const PvpDuelStatusReady uint8 = 2

// Event kinds.
const (
	PvpDuelEventStatus  uint8 = 1
	PvpDuelEventRefusal uint8 = 2
	PvpDuelEventDuel    uint8 = 3
	PvpDuelEventLeash   uint8 = 4
	PvpDuelEventResult  uint8 = 5
	PvpDuelEventBoard   uint8 = 6
	PvpDuelEventLobby   uint8 = 7
	PvpDuelEventMatches uint8 = 8
	PvpDuelEventWatch   uint8 = 9
	PvpDuelEventReady   uint8 = 10
)

// Refusal codes; the client words each one.
const (
	PvpDuelRefuseBusy        uint8 = 1  // dead, in a trade, a stall, an instance or an event
	PvpDuelRefuseLevel       uint8 = 2  // below the PvP level floor
	PvpDuelRefuseJobSuit     uint8 = 3  // wearing a job suit
	PvpDuelRefuseQueued      uint8 = 4  // already queued
	PvpDuelRefuseParty       uint8 = 5  // 2v2 needs a party of exactly two
	PvpDuelRefuseLeader      uint8 = 6  // only the party leader queues 2v2
	PvpDuelRefusePartner     uint8 = 7  // the partner cannot queue now
	PvpDuelRefuseNotReady    uint8 = 8  // the found match fell through on this side
	PvpDuelRefuseOpponent    uint8 = 9  // the opponent was not ready: back in queue
	PvpDuelRefusePartyChange uint8 = 10 // the party changed: queue left
	PvpDuelRefuseEscape      uint8 = 11 // no escape inside a duel
	PvpDuelRefuseCape        uint8 = 12 // wearing a PvP cape (free battle)
	PvpDuelRefuseMatchGone   uint8 = 13 // the match to watch is over
)

// Duel phases.
const (
	PvpDuelPhaseCountdown uint8 = 1
	PvpDuelPhaseFight     uint8 = 2
	PvpDuelPhaseReset     uint8 = 3
	PvpDuelPhaseOver      uint8 = 4
)

// Result outcomes.
const (
	PvpDuelLoss uint8 = 0
	PvpDuelWin  uint8 = 1
	PvpDuelVoid uint8 = 2
)

// The duel's sides as a fighter row names them.
const (
	PvpDuelSideOurs   uint8 = 0
	PvpDuelSideTheirs uint8 = 1
)

// maxPvpName bounds a name on the wire (one length byte).
const maxPvpName = 255

/*
================
PvpDuelStanding
================
*/
type PvpDuelStanding struct {
	Rating uint16
	Wins   uint32
	Losses uint32
	Rank   uint32
}

/*
================
PvpDuelStatusInfo
================
*/
type PvpDuelStatusInfo struct {
	QueuedMode uint8
	WaitedMs   uint32
	EstimateMs uint32
	Standings  [2]PvpDuelStanding
}

/*
================
PvpDuelFighter
================
*/
type PvpDuelFighter struct {
	Side   uint8
	Name   string
	Rating uint16
}

/*
================
PvpDuelState
================
*/
type PvpDuelState struct {
	Meter       *DuelMeter
	Mode        uint8
	Phase       uint8
	Round       uint8
	Ours        uint8
	Theirs      uint8
	PhaseLeftMs uint32
	Region      uint16
	X, Z        float32
	Radius      uint16
	Fighters    []PvpDuelFighter
}

/*
================
PvpDuelBoardRow
================
*/
type PvpDuelBoardRow struct {
	Rank   uint32
	Name   string
	Level  uint16
	Rating uint16
	Wins   uint32
	Losses uint32
}

/*
================
PvpDuelBoardPage
================
*/
type PvpDuelBoardPage struct {
	Mode  uint8
	Page  uint16
	Pages uint16
	Total uint32
	Rows  []PvpDuelBoardRow
	Own   *PvpDuelBoardRow
}

/*
================
pvpName
================
*/
func pvpName(out []byte, name string) []byte {
	if len(name) > maxPvpName {
		name = name[:maxPvpName]
	}
	out = append(out, byte(len(name)))
	return append(out, name...)
}

/*
================
EncodePvpDuelStatus
================
*/
func EncodePvpDuelStatus(s PvpDuelStatusInfo) []byte {
	out := []byte{PvpDuelEventStatus, s.QueuedMode}
	out = binary.LittleEndian.AppendUint32(out, s.WaitedMs)
	out = binary.LittleEndian.AppendUint32(out, s.EstimateMs)
	for _, st := range s.Standings {
		out = binary.LittleEndian.AppendUint16(out, st.Rating)
		out = binary.LittleEndian.AppendUint32(out, st.Wins)
		out = binary.LittleEndian.AppendUint32(out, st.Losses)
		out = binary.LittleEndian.AppendUint32(out, st.Rank)
	}
	return out
}

/*
================
PvpDuelLobby

The division's queue at a glance (owner, 2026-12-12: the count on the
duel icon, and per mode in its window): players queued per mode (1v1,
2v2) and the matches running.
================
*/
type PvpDuelLobby struct {
	Queued  [2]uint16
	Matches uint16
}

/*
================
EncodePvpDuelLobby

7, u16 queued1v1, u16 queued2v2, u16 matches.
================
*/
func EncodePvpDuelLobby(l PvpDuelLobby) []byte {
	out := []byte{PvpDuelEventLobby}
	out = binary.LittleEndian.AppendUint16(out, l.Queued[0])
	out = binary.LittleEndian.AppendUint16(out, l.Queued[1])
	return binary.LittleEndian.AppendUint16(out, l.Matches)
}

/*
================
EncodePvpDuelRefusal
================
*/
func EncodePvpDuelRefusal(code uint8) []byte {
	return []byte{PvpDuelEventRefusal, code}
}

// DuelMeter orders both sums like the score. Only spectators receive
// the optional current/maximum HP pair per fighter in roster order.
type DuelMeter struct {
	Damage [2]uint32
	HP     [2]uint16
	Vitals [][2]uint32
}

/*
================
EncodePvpDuelState
================
*/
func EncodePvpDuelState(s PvpDuelState) []byte {
	out := []byte{PvpDuelEventDuel, s.Mode, s.Phase, s.Round, s.Ours, s.Theirs}
	out = binary.LittleEndian.AppendUint32(out, s.PhaseLeftMs)
	out = binary.LittleEndian.AppendUint16(out, s.Region)
	out = binary.LittleEndian.AppendUint32(out, math.Float32bits(s.X))
	out = binary.LittleEndian.AppendUint32(out, math.Float32bits(s.Z))
	out = binary.LittleEndian.AppendUint16(out, s.Radius)
	out = append(out, byte(len(s.Fighters)))
	for _, f := range s.Fighters {
		out = append(out, f.Side)
		out = pvpName(out, f.Name)
		out = binary.LittleEndian.AppendUint16(out, f.Rating)
	}
	if m := s.Meter; m != nil {
		for _, damage := range m.Damage {
			out = binary.LittleEndian.AppendUint32(out, damage)
		}
		for _, share := range m.HP {
			out = binary.LittleEndian.AppendUint16(out, share)
		}
		for _, v := range m.Vitals {
			out = binary.LittleEndian.AppendUint32(out, v[0])
			out = binary.LittleEndian.AppendUint32(out, v[1])
		}
	}
	return out
}

/*
================
EncodePvpDuelLeash
================
*/
func EncodePvpDuelLeash(outside bool, forfeitLeftMs uint32) []byte {
	out := []byte{PvpDuelEventLeash, 0}
	if outside {
		out[1] = 1
	}
	return binary.LittleEndian.AppendUint32(out, forfeitLeftMs)
}

/*
================
EncodePvpDuelResult
================
*/
func EncodePvpDuelResult(outcome uint8, delta int16, rating uint16) []byte {
	out := []byte{PvpDuelEventResult, outcome}
	out = binary.LittleEndian.AppendUint16(out, uint16(delta))
	return binary.LittleEndian.AppendUint16(out, rating)
}

/*
================
pvpBoardRow
================
*/
func pvpBoardRow(out []byte, r PvpDuelBoardRow) []byte {
	out = binary.LittleEndian.AppendUint32(out, r.Rank)
	out = pvpName(out, r.Name)
	out = binary.LittleEndian.AppendUint16(out, r.Level)
	out = binary.LittleEndian.AppendUint16(out, r.Rating)
	out = binary.LittleEndian.AppendUint32(out, r.Wins)
	return binary.LittleEndian.AppendUint32(out, r.Losses)
}

/*
================
EncodePvpDuelBoard
================
*/
func EncodePvpDuelBoard(p PvpDuelBoardPage) []byte {
	out := []byte{PvpDuelEventBoard, p.Mode}
	out = binary.LittleEndian.AppendUint16(out, p.Page)
	out = binary.LittleEndian.AppendUint16(out, p.Pages)
	out = binary.LittleEndian.AppendUint32(out, p.Total)
	out = append(out, byte(len(p.Rows)))
	for _, r := range p.Rows {
		out = pvpBoardRow(out, r)
	}
	if p.Own == nil {
		return append(out, 0)
	}
	return pvpBoardRow(append(out, 1), *p.Own)
}

/*
================
PvpDuelLive

One running match in the spectators' list: its id, mode, phase, round,
each side's round wins and its fighters (Side 0 the first side).
================
*/
type PvpDuelLive struct {
	ID       uint32
	Mode     uint8
	Phase    uint8
	Round    uint8
	Wins     [2]uint8
	Fighters []PvpDuelFighter
}

/*
================
PvpDuelLivePage
================
*/
type PvpDuelLivePage struct {
	Page    uint16
	Pages   uint16
	Matches []PvpDuelLive
}

/*
================
EncodePvpDuelMatches
================
*/
func EncodePvpDuelMatches(p PvpDuelLivePage) []byte {
	out := []byte{PvpDuelEventMatches}
	out = binary.LittleEndian.AppendUint16(out, p.Page)
	out = binary.LittleEndian.AppendUint16(out, p.Pages)
	out = append(out, byte(len(p.Matches)))
	for _, m := range p.Matches {
		out = binary.LittleEndian.AppendUint32(out, m.ID)
		out = append(out, m.Mode, m.Phase, m.Round, m.Wins[0], m.Wins[1], byte(len(m.Fighters)))
		for _, f := range m.Fighters {
			out = append(out, f.Side)
			out = pvpName(out, f.Name)
			out = binary.LittleEndian.AppendUint16(out, f.Rating)
		}
	}
	return out
}

/*
================
EncodePvpDuelWatch

The match a spectator watches now, 0 for none.
================
*/
func EncodePvpDuelWatch(matchID uint32) []byte {
	return binary.LittleEndian.AppendUint32([]byte{PvpDuelEventWatch}, matchID)
}

/*
================
EncodePvpDuelReady

How many of the match's fighters are ready for the round, and whether
the one told is among them.
================
*/
func EncodePvpDuelReady(mine bool, ready, fighters uint8) []byte {
	out := []byte{PvpDuelEventReady, 0, ready, fighters}
	if mine {
		out[1] = 1
	}
	return out
}
