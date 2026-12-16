/*
===========================================================================

eventcall.go - the event calls' frames (port-only, custom)

SRO_EVENT_CALLS (owner request 2026-12-17: "the same mechanism for CTF
registration, as in PVP kings ... you don't have to be in town to do
it ... same for battle arena, and other events"). An event's countdown
and each registration post a chat line whose "Click here" joins the
event from wherever the player stands. Both opcodes are free on both
sides: no v1.150 client or v1.188 server uses them, and a client that
predates them drops the unknown channel and never sends the request.

Call (S->C 0x3667 on channel 0x88), chat only, never a banner:

	u8 0x88, u8 event, u8 option, u16 units, units x UTF-16 text

	The text ends in "Click here to join!"; the client links "Click
	here" to a join request for the event and option the call names.

Join request (C->S 0x7FE2), little-endian:

	u8 event, u8 option

	The event is one of the EventCall ids below. The option is the
	Battle Arena window's mode; the other events send 0. The answer is
	the event's own (the flag war's join result, the arena's 0x34D2,
	the Styria manager's notice), or a plain notice for a refusal no
	event answer carries.

===========================================================================
*/

package wire

import (
	"errors"
	"unicode/utf16"
)

const (
	// EventCallChannel is the 0x3667 channel of an event call. The
	// browser client shows it in chat as channel 7 with its join link;
	// an older client drops the unknown channel.
	EventCallChannel = 0x88
	// OpEventJoinRequest is the C->S join request a call's link sends.
	OpEventJoinRequest uint16 = 0x7FE2
	// eventJoinBody is the request's size: event and option bytes.
	eventJoinBody = 2
	// eventCallHead is the call's fixed head: channel, event, option
	// and the text's unit count.
	eventCallHead = 5
)

// The events a call names.
const (
	EventCallFlagWar     uint8 = 1
	EventCallBattleArena uint8 = 2
	EventCallStyria      uint8 = 3
)

// ErrEventJoinBody refuses a join request of the wrong size.
var ErrEventJoinBody = errors.New("event join request must be two bytes")

/*
================
EventCallFrame

The call for event and option. ok is false for a text over the notice
budget, which the caller drops rather than cuts: a cut line could lose
its link.
================
*/
func EventCallFrame(event, option uint8, message string) (Frame, bool) {
	text := utf16.Encode([]rune(message))
	if len(text) > noticeTextUnits {
		return Frame{}, false
	}
	w := NewWriter(eventCallHead + 2*len(text)).U8(EventCallChannel).U8(event).U8(option).U16(uint16(len(text)))
	for _, ch := range text {
		w.U16(ch)
	}
	return Frame{Opcode: 0x3667, Payload: w.Payload()}, true
}

/*
================
DecodeEventJoin

The join request's event and option.
================
*/
func DecodeEventJoin(payload []byte) (event, option uint8, err error) {
	if len(payload) != eventJoinBody {
		return 0, 0, ErrEventJoinBody
	}
	return payload[0], payload[1], nil
}
