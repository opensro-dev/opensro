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

Private cancellation uses channel 0x89 with a u32 application sequence
after option. Echoing those six bytes withdraws that application only.

Progress (0x8a) adds seconds u16, alert u8 and invitation u32 before the
text length. Only this extension enables the eight-byte view receipt.
It cannot join (two bytes) or withdraw (six bytes).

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
	"encoding/binary"
	"errors"
	"unicode/utf16"
)

const (
	// EventCallChannel is the 0x3667 channel of an event call. The
	// browser client shows it in chat as channel 7 with its join link;
	// an older client drops the unknown channel.
	EventCallChannel   = 0x88
	EventCancelChannel = 0x89
	// Older clients ignore this additional status channel. The original
	// join and cancel messages remain byte-for-byte compatible.
	EventChatOpcode      = 0x3667
	EventProgressChannel = 0x8a
	EventViewMarker      = 0xec
	EventViewBytes       = 8 // event, option, marker, stage, invitation u32
	EventViewStageOffset = 3
	EventViewIDOffset    = 4
	eventProgressHead    = eventCallHead + 7
	EventCancelBody      = eventJoinBody + 4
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
	return eventLinkFrame(EventCallChannel, event, option, 0, message)
}

/*
================
EventCancelFrame
================
*/
func EventCancelFrame(event, option uint8, seq int64, message string) (Frame, bool) {
	if seq <= 0 || int64(uint32(seq)) != seq {
		return Frame{}, false
	}
	return eventLinkFrame(EventCancelChannel, event, option, uint32(seq), message)
}

/*
================
DecodeEventCancel
================
*/
func DecodeEventCancel(payload []byte) (event, option uint8, seq int64, ok bool) {
	if len(payload) != EventCancelBody {
		return 0, 0, 0, false
	}
	seq = int64(binary.LittleEndian.Uint32(payload[eventJoinBody:]))
	return payload[0], payload[1], seq, seq > 0
}

/*
================
eventLinkFrame
================
*/
func eventLinkFrame(channel, event, option uint8, seq uint32, message string) (Frame, bool) {
	text := utf16.Encode([]rune(message))
	if len(text) > noticeTextUnits {
		return Frame{}, false
	}
	w := NewWriter(eventCallHead + 2*len(text) + 4).U8(channel).U8(event).U8(option)
	if seq != 0 {
		w.U32(seq)
	}
	w.U16(uint16(len(text)))
	for _, ch := range text {
		w.U16(ch)
	}
	return Frame{Opcode: EventChatOpcode, Payload: w.Payload()}, true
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

/*
================
EventProgressFrame

A changing line, with a relative clock so a skewed device clock is harmless.
================
*/
func EventProgressFrame(event, option uint8, seconds uint16, alert bool, invitation uint32, message string) (Frame, bool) {
	text := utf16.Encode([]rune(message))
	if len(text) > noticeTextUnits {
		return Frame{}, false
	}
	var flag uint8
	if alert {
		flag = 1
	}
	w := NewWriter(eventProgressHead + 2*len(text)).U8(EventProgressChannel).U8(event).U8(option).U16(seconds).U8(flag).U32(invitation).U16(uint16(len(text)))
	for _, ch := range text {
		w.U16(ch)
	}
	return Frame{Opcode: EventChatOpcode, Payload: w.Payload()}, true
}
