/*
===========================================================================

interaction.go - v1.150 fortress staff request decoding

CGInterface_SendFortressInteraction71E1 emits 0x71E1, and
CPSMission_OnFortressManagerResponse0xB1E1 consumes 0xB1E1. The v1.188
server's dispatcher uses 0x705E and a wider error code, so its packet
layout must not be copied
onto the v1.150 wire. Admission and durable changes belong to the fortress
authority; this file only decodes complete requests.

===========================================================================
*/
package siege

import (
	"encoding/binary"
	"fmt"
)

const (
	OpInteractionRequest  uint16 = 0x71e1
	OpInteractionResponse uint16 = 0xb1e1
)

// The Cave of Discipline doors (#5726 slices 2-4). The stock client's
// sender composes no dungeon action, so these continue the wire in the
// later dispatcher's own numbering - the numbering this package already
// mirrors for every action above - reserving 0x20 (leave) to its own
// slice.
const (
	ActionDungeonQuery  uint8 = 0x1d
	ActionDungeonCreate uint8 = 0x1e
	ActionDungeonEnter  uint8 = 0x1f
)

// The fortress introduction doors (#5341): the later dispatcher's
// read (0x19) and set (0x1A) of the holder guild's introduction text.
// The stock client composes neither; the port's client speaks them
// only behind its Experimental row, and the server answers only
// behind SRO_FORT_INTRODUCTION. 0x1B (the GP history) stays unspoken.
const (
	ActionIntroQuery uint8 = 0x19
	ActionIntroSet   uint8 = 0x1a
)

// ActionBlessing buys a fortress blessing (#4980): the later dispatcher's
// action, {npc, 0x1C, fortress, blessing id}. The stock client composes
// none, and the server answers only behind SRO_FORTRESS_BLESS.
const ActionBlessing uint8 = 0x1c

const (
	ActionTaxQuery uint8 = iota
	ActionTaxRate
	ActionTaxCollect
	ActionStaffQuery
	ActionStaffHire
	ActionSchedule
	ActionRegistrationQuery
	ActionRegister
	ActionWithdraw
	ActionAide
	ActionConstruct
	ActionUpgrade
	ActionRepair
	ActionSmithQuery
	ActionSmithProduce
	ActionSmithCancel
	ActionSmithCollect
	ActionTrainerQuery
	ActionTrainerProduce
	ActionTrainerCancel
	ActionTrainerCollect
	ActionGate
	ActionDismiss
	ActionDemolish
	ActionStructureQuery
)

/*
================
Interaction

The target is an NPC for ordinary staff actions, a summoned object for
dismissal/demolition, and absent from the construction completion request.
Value16 preserves signed tax bits as well as unsigned quantities/gate state.
================
*/
type Interaction struct {
	Action    uint8
	Target    uint32
	Fortress  uint32
	Reference uint32
	Value16   uint16
	Value8    uint8
	Gold      int64
	// Text is the introduction set's payload (action 0x1A), the raw
	// bytes as a string; the handler owns its length check.
	Text string
}

/*
================
DecodeInteraction

703130's construction completion has a different header and must use
DecodeConstruction after the authority identifies a pending construction.
Its bytes can also form a valid ordinary request; never sniff the first byte.
================
*/
func DecodeInteraction(payload []byte) (Interaction, error) {
	var request Interaction
	if len(payload) < 5 {
		return request, fmt.Errorf("truncated fortress interaction")
	}
	request.Target = binary.LittleEndian.Uint32(payload[:4])
	request.Action = payload[4]
	want := 9
	switch request.Action {
	case ActionRegistrationQuery, ActionAide:
		want = 5
	case ActionTaxQuery, ActionStaffQuery, ActionSchedule, ActionSmithQuery,
		ActionTrainerQuery, ActionDismiss, ActionDemolish, ActionStructureQuery,
		ActionDungeonQuery, ActionDungeonCreate, ActionDungeonEnter, ActionIntroQuery:
	case ActionIntroSet:
		// The set carries its text behind a u16 byte count; the
		// exact frame is header plus count plus that many bytes.
		if len(payload) < 11 {
			return Interaction{}, fmt.Errorf("fortress action 0x%02X: got %d bytes, want at least 11", request.Action, len(payload))
		}
		want = 11 + int(binary.LittleEndian.Uint16(payload[9:11]))
	case ActionTaxRate, ActionGate:
		want = 11
	case ActionTaxCollect:
		want = 17
	case ActionStaffHire, ActionRegister, ActionWithdraw:
		want = 10
	case ActionUpgrade:
		want = 14
	case ActionRepair, ActionSmithCancel, ActionTrainerCancel, ActionBlessing:
		want = 13
	case ActionSmithProduce, ActionSmithCollect, ActionTrainerProduce, ActionTrainerCollect:
		want = 15
	default:
		return Interaction{}, fmt.Errorf("unsupported fortress action 0x%02X", request.Action)
	}
	if len(payload) != want {
		return Interaction{}, fmt.Errorf("fortress action 0x%02X: got %d bytes, want %d", request.Action, len(payload), want)
	}
	if want == 5 {
		return request, nil
	}
	request.Fortress = binary.LittleEndian.Uint32(payload[5:9])
	switch request.Action {
	case ActionIntroSet:
		request.Text = string(payload[11:])
	case ActionTaxRate, ActionGate:
		request.Value16 = binary.LittleEndian.Uint16(payload[9:11])
	case ActionTaxCollect:
		request.Gold = int64(binary.LittleEndian.Uint64(payload[9:17]))
	case ActionStaffHire, ActionRegister, ActionWithdraw:
		request.Value8 = payload[9]
	case ActionUpgrade, ActionRepair, ActionSmithCancel, ActionTrainerCancel, ActionBlessing,
		ActionSmithProduce, ActionSmithCollect, ActionTrainerProduce, ActionTrainerCollect:
		request.Reference = binary.LittleEndian.Uint32(payload[9:13])
		if want == 14 {
			request.Value8 = payload[13]
		} else if want == 15 {
			request.Value16 = binary.LittleEndian.Uint16(payload[13:15])
		}
	}
	return request, nil
}

/*
================
DecodeConstruction

The action-0xA completion branch of CGInterface_SendFortressInteraction71E1
has no target GID.
================
*/
func DecodeConstruction(payload []byte) (Interaction, error) {
	if len(payload) != 9 || payload[0] != ActionConstruct {
		return Interaction{}, fmt.Errorf("invalid fortress construction completion")
	}
	return Interaction{
		Action:    ActionConstruct,
		Fortress:  binary.LittleEndian.Uint32(payload[1:5]),
		Reference: binary.LittleEndian.Uint32(payload[5:9]),
	}, nil
}

/*
================
InteractionService

The v1.188 dispatcher's service admission table, restricted to the v1.150
action domain. Zero identifies object actions with their own admission,
never an NPC grant.
================
*/
func InteractionService(action uint8) uint8 {
	switch {
	case action <= ActionSchedule:
		return 0x17
	case action <= ActionWithdraw:
		return 0x18
	case action <= ActionRepair || action == ActionStructureQuery:
		return 0x19
	case action <= ActionSmithCollect:
		return 0x1a
	case action <= ActionTrainerCollect:
		return 0x1b
	case action == ActionGate:
		return 0x1f
	case action == ActionDungeonQuery || action == ActionDungeonCreate || action == ActionDungeonEnter:
		return 0x17
	case action == ActionBlessing:
		return 0x17
	case action == ActionIntroQuery || action == ActionIntroSet:
		// The introduction is the fortress manager's business, as
		// the tax and the cave are (0x17).
		return 0x17
	default:
		return 0
	}
}
