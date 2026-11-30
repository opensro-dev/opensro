/*
===========================================================================

battlearena.go - the Battle Arena registration wire (port-only)

Port-only, not native to v1.150: the v1.150 client has no Battle Arena.
These are the later client's own frames, as the v1.188 reference server
reads and writes them (#3910):

  - C->S 0x74D3, the application. {u8 action}: action 2 cancels. An
    apply is {u8 1}{u8 mode}{u8 rule}; a guild apply (mode 2) names its
    entrants after that, {u32 gid} each, up to the end of the body.
  - S->C 0x34D2, the arena channel (client handler 89F860). A refusal is
    {0xFF}{u8 code}; an accepted apply or cancel is
    {0xFF}{0x00}{u8 mode}{u8 action} (client 89C940 case 0). The window
    notices are {u8 notice}{u8 mode}{u16 mask}: open 2, closed 3, the
    alarms 0xD and 0xE, the reminder 0xF. The u16 is the manager's rule
    mask, zeroed by the close; the client's alarm text carries its own
    minutes (5, 1).
  - The arena manager's select result (0xB45A) carries one more u16 after
    the NPC tail, its state for the selecting player: 0x8000 while that
    player holds an application, else the current mode (4 with no window
    open) OR the window's rule mask.

===========================================================================
*/
package wire

import "errors"

// The arena opcodes.
const (
	OpBattleArenaRequest uint16 = 0x74D3
	OpBattleArenaNotice  uint16 = 0x34D2
)

// battleArenaAnswerTag leads every answer frame (0x34D2 {0xFF, ...}).
const battleArenaAnswerTag uint8 = 0xFF

// battleArenaApply is the apply action byte; battleArenaGuildMode the
// mode whose body lists entrants.
const (
	battleArenaApply     = 1
	battleArenaGuildMode = 2
)

// ErrBattleArenaBody refuses a 0x74D3 body the reader cannot take.
var ErrBattleArenaBody = errors.New("battle arena request body is malformed")

/*
================
BattleArenaRequest

One decoded 0x74D3: the action, and for an apply the mode, the rule
and a guild's entrants.
================
*/
type BattleArenaRequest struct {
	Action   uint8
	Mode     uint8
	Rule     uint8
	Entrants []uint32
}

/*
================
DecodeBattleArenaRequest

Reads a 0x74D3 body. A cancel is the action byte alone; an apply
carries mode and rule, and a guild apply the entrant identities that
follow, four bytes each, to the end of the body (a trailing remainder
shorter than four bytes is ignored, as the reference reader's loop
stops on it).
================
*/
func DecodeBattleArenaRequest(payload []byte) (BattleArenaRequest, error) {
	r := NewReader(payload)
	action, err := r.U8()
	if err != nil {
		return BattleArenaRequest{}, ErrBattleArenaBody
	}
	request := BattleArenaRequest{Action: action}
	if action != battleArenaApply {
		return request, nil
	}
	if request.Mode, err = r.U8(); err != nil {
		return BattleArenaRequest{}, ErrBattleArenaBody
	}
	if request.Rule, err = r.U8(); err != nil {
		return BattleArenaRequest{}, ErrBattleArenaBody
	}
	if request.Mode != battleArenaGuildMode {
		return request, nil
	}
	for r.Remaining() >= 4 {
		gid, _ := r.U32()
		request.Entrants = append(request.Entrants, gid)
	}
	return request, nil
}

/*
================
EncodeBattleArenaRefusal

{0xFF}{u8 code}.
================
*/
func EncodeBattleArenaRefusal(code uint8) []byte {
	return NewWriter(2).U8(battleArenaAnswerTag).U8(code).Payload()
}

/*
================
EncodeBattleArenaAccepted

{0xFF}{0x00}{u8 mode}{u8 action}: an apply (action 1) or a cancel
(action 2) the arena took.
================
*/
func EncodeBattleArenaAccepted(mode, action uint8) []byte {
	return NewWriter(4).U8(battleArenaAnswerTag).U8(0).U8(mode).U8(action).Payload()
}

/*
================
EncodeBattleArenaNotice

{u8 notice}{u8 mode}{u16 mask}: a window notice.
================
*/
func EncodeBattleArenaNotice(notice, mode uint8, mask uint16) []byte {
	return NewWriter(4).U8(notice).U8(mode).U16(mask).Payload()
}

/*
================
AppendArenaManagerState

The arena manager's select result: the NPC grant body with the
manager's state word after it.
================
*/
func AppendArenaManagerState(npcSelect []byte, state uint16) []byte {
	return append(npcSelect, NewWriter(2).U16(state).Payload()...)
}
