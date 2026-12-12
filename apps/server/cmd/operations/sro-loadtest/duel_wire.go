/*
===========================================================================

duel_wire.go - the ranked duel's frames as a duel bot reads and sends them

Port-only test tooling for the SRO_PVP_QUEUE end-to-end run (duel.go).
The layouts are item/wire/pvpduel.go's: the request 0x7FE1 the client
sends, the event 0x3FE1 the server answers. The tests round-trip every
event through the server's own encoders, so the two never drift.

===========================================================================
*/

package main

import (
	"errors"
	"fmt"
	"math"
	"time"

	"opensro.online/server/internal/game/item/wire"
)

// The event kinds as the report names them.
const (
	duelKindStatus  = "status"
	duelKindRefusal = "refusal"
	duelKindState   = "duel"
	duelKindLeash   = "leash"
	duelKindResult  = "result"
	duelKindBoard   = "board"
)

// duelStandings is how many standings a status carries (1v1, then 2v2).
const duelStandings = 2

// errDuelShort is a frame that ends before its layout does.
var errDuelShort = errors.New("duel frame ends early")

/*
================
duelFighter
================
*/
type duelFighter struct {
	Side   uint8  `json:"side"`
	Name   string `json:"name"`
	Rating uint16 `json:"rating"`
}

/*
================
duelBoardRow
================
*/
type duelBoardRow struct {
	Rank   uint32 `json:"rank"`
	Name   string `json:"name"`
	Level  uint16 `json:"level"`
	Rating uint16 `json:"rating"`
	Wins   uint32 `json:"wins"`
	Losses uint32 `json:"losses"`
}

/*
================
duelEvent

One decoded 0x3FE1: Kind names which fields it fills.
================
*/
type duelEvent struct {
	At   time.Time `json:"at"`
	Kind string    `json:"kind"`
	// status
	QueuedMode uint8    `json:"queuedMode,omitempty"`
	WaitedMs   uint32   `json:"waitedMs,omitempty"`
	EstimateMs uint32   `json:"estimateMs,omitempty"`
	Ratings    []uint16 `json:"ratings,omitempty"`
	// refusal
	Code uint8 `json:"code,omitempty"`
	// duel
	Mode        uint8         `json:"mode,omitempty"`
	Phase       uint8         `json:"phase,omitempty"`
	Round       uint8         `json:"round,omitempty"`
	Ours        uint8         `json:"ours,omitempty"`
	Theirs      uint8         `json:"theirs,omitempty"`
	PhaseLeftMs uint32        `json:"phaseLeftMs,omitempty"`
	Center      *botPos       `json:"center,omitempty"`
	Radius      uint16        `json:"radius,omitempty"`
	Fighters    []duelFighter `json:"fighters,omitempty"`
	// leash
	Outside       bool   `json:"outside,omitempty"`
	ForfeitLeftMs uint32 `json:"forfeitLeftMs,omitempty"`
	// result
	Outcome *uint8 `json:"outcome,omitempty"`
	Delta   int16  `json:"delta,omitempty"`
	Rating  uint16 `json:"rating,omitempty"`
	// board
	Page  uint16         `json:"page,omitempty"`
	Pages uint16         `json:"pages,omitempty"`
	Total uint32         `json:"total,omitempty"`
	Rows  []duelBoardRow `json:"rows,omitempty"`
	Own   *duelBoardRow  `json:"own,omitempty"`
}

//============================================================================
// Reading
//============================================================================

/*
================
duelReader

A little-endian cursor that remembers its first short read, so a
decoder reads every field and checks once at the end.
================
*/
type duelReader struct {
	data []byte
	err  error
}

/*
================
duelReader.take
================
*/
func (r *duelReader) take(n int) []byte {
	if r.err != nil || len(r.data) < n {
		r.err = errDuelShort
		return make([]byte, n)
	}
	out := r.data[:n]
	r.data = r.data[n:]
	return out
}

func (r *duelReader) u8() uint8 { return r.take(1)[0] }

func (r *duelReader) u16() uint16 {
	b := r.take(2)
	return uint16(b[0]) | uint16(b[1])<<8
}

func (r *duelReader) u32() uint32 {
	b := r.take(4)
	return uint32(b[0]) | uint32(b[1])<<8 | uint32(b[2])<<16 | uint32(b[3])<<24
}

func (r *duelReader) f32() float32 { return math.Float32frombits(r.u32()) }

func (r *duelReader) name() string { return string(r.take(int(r.u8()))) }

/*
================
duelReader.row
================
*/
func (r *duelReader) row() duelBoardRow {
	return duelBoardRow{Rank: r.u32(), Name: r.name(), Level: r.u16(), Rating: r.u16(), Wins: r.u32(), Losses: r.u32()}
}

//============================================================================
// Events
//============================================================================

/*
================
decodeDuelEvent

One 0x3FE1 payload, stamped with its arrival.
================
*/
func decodeDuelEvent(payload []byte, at time.Time) (duelEvent, error) {
	r := &duelReader{data: payload}
	kind := r.u8()
	event := duelEvent{At: at}
	switch kind {
	case wire.PvpDuelEventStatus:
		event = decodeDuelStatus(r, event)
	case wire.PvpDuelEventRefusal:
		event.Kind, event.Code = duelKindRefusal, r.u8()
	case wire.PvpDuelEventDuel:
		event = decodeDuelState(r, event)
	case wire.PvpDuelEventLeash:
		event.Kind, event.Outside, event.ForfeitLeftMs = duelKindLeash, r.u8() != 0, r.u32()
	case wire.PvpDuelEventResult:
		outcome := r.u8()
		event.Kind, event.Outcome, event.Delta, event.Rating = duelKindResult, &outcome, int16(r.u16()), r.u16()
	case wire.PvpDuelEventBoard:
		event = decodeDuelBoard(r, event)
	default:
		return event, fmt.Errorf("duel event kind %d", kind)
	}
	if r.err != nil {
		return event, fmt.Errorf("duel %s: %w", event.Kind, r.err)
	}
	return event, nil
}

/*
================
decodeDuelStatus
================
*/
func decodeDuelStatus(r *duelReader, event duelEvent) duelEvent {
	event.Kind, event.QueuedMode, event.WaitedMs, event.EstimateMs = duelKindStatus, r.u8(), r.u32(), r.u32()
	for range duelStandings {
		event.Ratings = append(event.Ratings, r.u16())
		r.take(12) // wins, losses, rank
	}
	return event
}

/*
================
decodeDuelState
================
*/
func decodeDuelState(r *duelReader, event duelEvent) duelEvent {
	event.Kind = duelKindState
	event.Mode, event.Phase, event.Round, event.Ours, event.Theirs = r.u8(), r.u8(), r.u8(), r.u8(), r.u8()
	event.PhaseLeftMs = r.u32()
	center := botPos{Region: r.u16()}
	center.X, center.Z = float64(r.f32()), float64(r.f32())
	event.Center, event.Radius = &center, r.u16()
	count := int(r.u8())
	for range count {
		event.Fighters = append(event.Fighters, duelFighter{Side: r.u8(), Name: r.name(), Rating: r.u16()})
	}
	return event
}

/*
================
decodeDuelBoard
================
*/
func decodeDuelBoard(r *duelReader, event duelEvent) duelEvent {
	event.Kind, event.Mode, event.Page, event.Pages, event.Total = duelKindBoard, r.u8(), r.u16(), r.u16(), r.u32()
	count := int(r.u8())
	for range count {
		event.Rows = append(event.Rows, r.row())
	}
	if r.u8() == 1 {
		own := r.row()
		event.Own = &own
	}
	return event
}

//============================================================================
// Requests
//============================================================================

/*
================
encodeDuelJoin

The queue join: [u8 join][u8 mode]. A 2v2 leader's join queues the party.
================
*/
func encodeDuelJoin(mode uint8) []byte { return []byte{wire.PvpDuelJoin, mode} }

/*
================
encodeDuelBoard

The board request: [u8 board][u8 mode][u16 page], pages from 0.
================
*/
func encodeDuelBoard(mode uint8, page uint16) []byte {
	return []byte{wire.PvpDuelBoard, mode, byte(page), byte(page >> 8)}
}
