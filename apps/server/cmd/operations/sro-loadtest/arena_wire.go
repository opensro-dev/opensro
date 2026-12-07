/*
===========================================================================

arena_wire.go - the arena bot's frames: what it reads and what it sends

Port-only test tooling for the Battle Arena (#3910): never part of the
GameWorld. Every C->S body is built by the server's own encoder where
one exists (wire.SkillAction, wire.ItemMoveRequest,
simulation.EncodeClientMovementRequest); the rest are composed here in
the exact shape the server's decoder reads, and arena_test.go proves
each one round-trips through that decoder. The S->C side reads the
0x34D2 arena notices in the layouts the server's encoders write
(item/wire battlearena*.go), the spawn rows' identity prefix, the
movement acknowledgement and the life-state refresh.

===========================================================================
*/

package main

import (
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The frames the arena bot reads, named by their owners.
const (
	opArenaNotice        = wire.OpBattleArenaNotice
	opSingleObjectSpawn  = wire.OpSingleObjectSpawn
	opObjectListStart    = enterworld.OpcodeObjectListStart
	opObjectListChunk    = enterworld.OpcodeObjectListChunk
	opObjectListFinalize = enterworld.OpcodeObjectListFinalize
	opObjectDespawn      = wire.OpObjectDespawn
	opObjectStateRefresh = wire.OpObjectStateRefresh
	opMovementAck        = simulation.OpMovementAck
	opGidLatch           = enterworld.OpcodeServerClockGidLatch
	opResetClient        = enterworld.OpcodeResetClient
	opResetClientAck     = enterworld.OpcodeResetClientAck
	opObjectSelectResult = wire.OpObjectSelectResult
	opItemMoveResponse   = wire.OpItemMoveResponse
	opSkillCastResult    = wire.OpSkillCastResult
	opMovementRequest    = simulation.OpClientMovementRequest
	opGmCommand          = gmcommand.OpGmCommand
)

// The arena notice codes and answer subs (the server's 0x34D2 writers;
// the VSRO client's handler 89F860 and its 0xFF sub switch 89C940).
const (
	arenaCodeOpenFirst  = 0x00
	arenaCodeOpenLast   = 0x02
	arenaCodeClosed     = 0x03
	arenaCodeArm        = 0x04
	arenaCodeEnd        = 0x05
	arenaCodeIgnoredA   = 0x06
	arenaCodeIgnoredB   = 0x07
	arenaCodeBegin      = 0x08
	arenaCodeResult     = 0x09
	arenaCodeJoining    = 0x0B
	arenaCodeJoiningToo = 0x0C
	arenaCodeAlarmFive  = 0x0D
	arenaCodeAlarmOne   = 0x0E
	arenaCodePeriod     = 0x0F
	arenaCodeGuidance   = 0x10
	arenaCodeAnswer     = 0xFF

	arenaSubAck          = 0x00
	arenaSubPoints       = 0x40
	arenaSubScores       = 0x41
	arenaSubTakenOurs    = 0x80
	arenaSubTakenTheirs  = 0x81
	arenaSubActionBegun  = 0x82
	arenaSubDropped      = 0x83
	arenaSubPlaced       = 0x84
	arenaSubTakeBusy     = 0x85
	arenaSubPlaceBusy    = 0x86
	arenaSubSafeZone     = 0x87
	arenaSubFlagScores   = 0x88
	arenaSubAlreadyCarry = 0x89
	arenaSubSync         = 0xF0
	arenaSubEndGuidance  = 0xF1
	arenaSubRewardLost   = 0xF2
)

// The arena request actions (0x74D3's first byte) and the guild mode,
// whose apply lists entrants.
const (
	arenaActionApply  = 1
	arenaActionCancel = 2
	arenaModeGuild    = 2
)

// The spawn row's identity prefix (client decodeCharacterSpawn, the
// server's non-player row writer): u32 refObjID, then for a fortress
// structure 10 bytes of hit points, event zone and state, then u32
// gid, u16 region, three f32 and the u16 heading.
const (
	spawnRefBytes       = 4
	spawnStructureBytes = 10
	spawnPrefixBytes    = 4 + 2 + 4*3 + 2
)

// npcShopMask is the NPC action mask that opens a shop (the talk
// window's first option, npccapability.go NpcTalkFlagShop).
const npcShopMask uint32 = simulation.NpcTalkFlagShop

// The arena manager's select answer grows by the u16 state word
// (wire.AppendArenaManagerState); its registered bit.
const arenaManagerRegistered uint16 = 0x8000

/*
================
arenaRankRow
================
*/
type arenaRankRow struct {
	Side   uint8  `json:"side"`
	Name   string `json:"name"`
	Points uint32 `json:"points"`
}

/*
================
arenaEvent

One decoded 0x34D2 frame, as a timestamped JSON line. Only the fields
its code carries are set; Raw keeps the bytes of a code the bot does
not read.
================
*/
type arenaEvent struct {
	At       time.Time      `json:"at"`
	Code     uint8          `json:"code"`
	Sub      *uint8         `json:"sub,omitempty"`
	Kind     string         `json:"kind"`
	Mode     *uint8         `json:"mode,omitempty"`
	Rule     *uint8         `json:"rule,omitempty"`
	Mask     *uint16        `json:"mask,omitempty"`
	Word     *uint16        `json:"word,omitempty"`
	Action   *uint8         `json:"action,omitempty"`
	Refusal  *uint8         `json:"refusal,omitempty"`
	PlayMs   *uint32        `json:"playMs,omitempty"`
	LeftMs   *uint32        `json:"leftMs,omitempty"`
	Outcome  *uint8         `json:"outcome,omitempty"`
	Coins    *uint8         `json:"coins,omitempty"`
	SkillExp *uint32        `json:"skillExp,omitempty"`
	Points   *uint32        `json:"points,omitempty"`
	ScoreA   *uint32        `json:"scoreA,omitempty"`
	ScoreB   *uint32        `json:"scoreB,omitempty"`
	Side     *uint8         `json:"side,omitempty"`
	Name     string         `json:"name,omitempty"`
	Ranks    []arenaRankRow `json:"ranks,omitempty"`
	Raw      string         `json:"raw,omitempty"`
}

// The pointer helpers keep arenaEvent's optional fields one line each.
func u8p(v uint8) *uint8    { return &v }
func u16p(v uint16) *uint16 { return &v }
func u32p(v uint32) *uint32 { return &v }

/*
================
decodeArenaNotice

Reads one 0x34D2 body. A short or unknown body is an error the caller
logs with its bytes; the bot never guesses a field.
================
*/
func decodeArenaNotice(payload []byte, at time.Time) (arenaEvent, error) {
	r := wire.NewReader(payload)
	code, err := r.U8()
	if err != nil {
		return arenaEvent{}, err
	}
	event := arenaEvent{At: at, Code: code}
	switch {
	case code <= arenaCodeOpenLast, code == arenaCodeClosed, code == arenaCodeAlarmFive,
		code == arenaCodeAlarmOne, code == arenaCodePeriod:
		mode, err := r.U8()
		if err != nil {
			return arenaEvent{}, err
		}
		word, err := r.U16()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Mode = u8p(mode)
		switch code {
		case arenaCodeClosed:
			event.Kind = "closed"
			event.Word = u16p(word)
		case arenaCodeAlarmFive, arenaCodeAlarmOne:
			event.Kind = "alarm"
			event.Word = u16p(word)
		case arenaCodePeriod:
			event.Kind = "period"
			event.Mask = u16p(word)
		default:
			event.Kind = "open"
			event.Mask = u16p(word)
		}
	case code == arenaCodeArm:
		mode, _ := r.U8()
		rule, err := r.U8()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Mode, event.Rule = "arm", u8p(mode), u8p(rule)
	case code == arenaCodeEnd, code == arenaCodeIgnoredA, code == arenaCodeIgnoredB,
		code == arenaCodeJoining, code == arenaCodeJoiningToo:
		mode, err := r.U8()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Mode = u8p(mode)
		event.Kind = map[uint8]string{arenaCodeEnd: "end", arenaCodeJoining: "joining", arenaCodeJoiningToo: "joining"}[code]
		if event.Kind == "" {
			event.Kind = "ignored"
		}
	case code == arenaCodeBegin:
		playMs, err := r.U32()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.PlayMs = "begin", u32p(playMs)
	case code == arenaCodeResult:
		mode, _ := r.U8()
		outcome, _ := r.U8()
		coins, _ := r.U8()
		skillExp, err := r.U32()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Mode, event.Outcome, event.Coins, event.SkillExp = "result", u8p(mode), u8p(outcome), u8p(coins), u32p(skillExp)
	case code == arenaCodeAnswer:
		return decodeArenaAnswer(r, event)
	default:
		event.Kind = "unread"
		event.Raw = hex.EncodeToString(payload)
	}
	return event, nil
}

/*
================
decodeArenaAnswer

The {0xFF, sub, ...} answers: the ack, the refusals, the Score events
and the Flag events.
================
*/
func decodeArenaAnswer(r *wire.Reader, event arenaEvent) (arenaEvent, error) {
	sub, err := r.U8()
	if err != nil {
		return arenaEvent{}, err
	}
	event.Sub = u8p(sub)
	twoScores := func() error {
		a, err := r.U32()
		if err != nil {
			return err
		}
		b, err := r.U32()
		if err != nil {
			return err
		}
		event.ScoreA, event.ScoreB = u32p(a), u32p(b)
		return nil
	}
	switch sub {
	case arenaSubAck:
		mode, _ := r.U8()
		action, err := r.U8()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Mode, event.Action = "ack", u8p(mode), u8p(action)
	case arenaSubPoints:
		points, err := r.U32()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Points = "points", u32p(points)
	case arenaSubScores:
		if err := twoScores(); err != nil {
			return arenaEvent{}, err
		}
		count, err := r.U8()
		if err != nil {
			return arenaEvent{}, err
		}
		for range int(count) {
			side, _ := r.U8()
			name, _ := r.Str()
			points, err := r.U32()
			if err != nil {
				return arenaEvent{}, err
			}
			event.Ranks = append(event.Ranks, arenaRankRow{Side: side, Name: name, Points: points})
		}
		event.Kind = "scores"
	case arenaSubTakenOurs:
		name, err := r.Str()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Name = "flag-taken-ours", name
	case arenaSubPlaced:
		side, _ := r.U8()
		name, err := r.Str()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Side, event.Name = "flag-placed", u8p(side), name
	case arenaSubFlagScores:
		if err := twoScores(); err != nil {
			return arenaEvent{}, err
		}
		event.Kind = "flag-scores"
	case arenaSubSync:
		// {u32 end clock}{u32 now clock}: the time left, no scores.
		end, _ := r.U32()
		now, err := r.U32()
		if err != nil {
			return arenaEvent{}, err
		}
		event.LeftMs = u32p(end - now)
		mode, _ := r.U8()
		rule, err := r.U8()
		if err != nil {
			return arenaEvent{}, err
		}
		event.Kind, event.Mode, event.Rule = "sync", u8p(mode), u8p(rule)
	default:
		event.Kind = map[uint8]string{
			arenaSubTakenTheirs:  "flag-taken-theirs",
			arenaSubActionBegun:  "flag-action-begun",
			arenaSubDropped:      "flag-dropped",
			arenaSubTakeBusy:     "flag-take-busy",
			arenaSubPlaceBusy:    "flag-place-busy",
			arenaSubSafeZone:     "flag-safe-zone",
			arenaSubAlreadyCarry: "flag-already-carrying",
			arenaSubEndGuidance:  "end-guidance",
			arenaSubRewardLost:   "reward-lost",
		}[sub]
		if event.Kind == "" {
			event.Kind, event.Refusal = "refusal", u8p(sub)
		}
	}
	return event, nil
}

/*
================
spawnIdentity

The identity and place every non-player spawn row opens with: what
the bot needs to find an NPC, a monster or a pole by its reference.
================
*/
type spawnIdentity struct {
	RefObjID uint32
	Gid      uint32
	Pos      botPos
}

/*
================
decodeSpawnIdentity

Reads the prefix of an npc, monster, cos, teleport or structure row
(structure says whether the 10-byte structure block follows the
reference). Player rows have another layout (wire.DecodePlayerSpawnRow).
================
*/
func decodeSpawnIdentity(payload []byte, structure bool) (spawnIdentity, error) {
	at := spawnRefBytes
	if structure {
		at += spawnStructureBytes
	}
	if len(payload) < at+spawnPrefixBytes {
		return spawnIdentity{}, fmt.Errorf("spawn row of %d bytes is shorter than its identity prefix", len(payload))
	}
	id := spawnIdentity{RefObjID: binary.LittleEndian.Uint32(payload)}
	id.Gid = binary.LittleEndian.Uint32(payload[at:])
	id.Pos = botPos{
		Region: binary.LittleEndian.Uint16(payload[at+4:]),
		X:      float64(math.Float32frombits(binary.LittleEndian.Uint32(payload[at+6:]))),
		Y:      float64(math.Float32frombits(binary.LittleEndian.Uint32(payload[at+10:]))),
		Z:      float64(math.Float32frombits(binary.LittleEndian.Uint32(payload[at+14:]))),
	}
	if id.Gid == 0 {
		return spawnIdentity{}, fmt.Errorf("spawn row names gid 0")
	}
	return id, nil
}

/*
================
movementAck

One 0xB738 body (simulation.BuildMovementAckPayload): who moved, the
destination of a destination move, and the source block.
================
*/
type movementAck struct {
	Gid         uint32
	Destination *botPos
	Source      *botPos
}

/*
================
decodeMovementAck
================
*/
func decodeMovementAck(payload []byte) (movementAck, error) {
	r := wire.NewReader(payload)
	gid, err := r.U32()
	if err != nil {
		return movementAck{}, err
	}
	out := movementAck{Gid: gid}
	mode, err := r.U8()
	if err != nil {
		return movementAck{}, err
	}
	if mode == simulation.MovementAckAngularMode {
		if _, err := r.U8(); err != nil {
			return movementAck{}, err
		}
		if _, err := r.U16(); err != nil {
			return movementAck{}, err
		}
	} else {
		region, _ := r.U16()
		x, _ := r.U16()
		y, _ := r.U16()
		z, err := r.U16()
		if err != nil {
			return movementAck{}, err
		}
		out.Destination = &botPos{Region: region, X: float64(int16(x)), Y: float64(int16(y)), Z: float64(int16(z))}
	}
	hasSource, err := r.U8()
	if err != nil {
		return movementAck{}, err
	}
	if hasSource == 1 {
		region, _ := r.U16()
		x, _ := r.F32()
		y, _ := r.F32()
		z, err := r.F32()
		if err != nil {
			return movementAck{}, err
		}
		out.Source = &botPos{Region: region, X: float64(x), Y: float64(y), Z: float64(z)}
	}
	return out, nil
}

//============================================================================
// C->S bodies
//============================================================================

/*
================
encodeArenaApply

0x74D3 apply: {1, mode, rule}, and for a guild the entrants' gids
(wire.DecodeBattleArenaRequest reads exactly this).
================
*/
func encodeArenaApply(mode, rule uint8, entrants []uint32) []byte {
	w := wire.NewWriter(3 + 4*len(entrants)).U8(arenaActionApply).U8(mode).U8(rule)
	if mode == arenaModeGuild {
		for _, gid := range entrants {
			w.U32(gid)
		}
	}
	return w.Payload()
}

/*
================
encodeArenaCancel
================
*/
func encodeArenaCancel() []byte {
	return []byte{arenaActionCancel}
}

/*
================
encodeObjectSelect

0x745A {u32 gid} (wire.DecodeObjectSelectRequest).
================
*/
func encodeObjectSelect(gid uint32) []byte {
	return wire.NewWriter(4).U32(gid).Payload()
}

/*
================
encodeNpcAction

0x7338 {u32 npc gid, u32 capability mask} (wire.DecodeNpcActionRequest).
================
*/
func encodeNpcAction(gid, mask uint32) []byte {
	return wire.NewWriter(8).U32(gid).U32(mask).Payload()
}

/*
================
encodeMoveTo

0x7738 ground click, through the server's own encoder.
================
*/
func encodeMoveTo(pos botPos) []byte {
	return simulation.EncodeClientMovementRequest(simulation.MovementRequest{
		Mode: simulation.MovementAckDestinationMode, RegionID: pos.Region, X: pos.X, Y: pos.Y, Z: pos.Z,
	})
}

/*
================
encodeAngularStep

0x7738's angular form: walk along a heading. The bot sends it once
after a teleport to learn its own position from the acknowledgement's
source block, then stops with a destination move.
================
*/
func encodeAngularStep(heading uint16) []byte {
	return wire.NewWriter(simulation.ClientAngularMovementRequestSize).
		U8(simulation.MovementAckAngularMode).U8(simulation.AngularFlagGo).U16(heading).Payload()
}

/*
================
encodeAttack

0x72CD skill action at a target, through wire.SkillAction.Encode.
================
*/
func encodeAttack(skillID, target uint32) []byte {
	return wire.SkillAction{ActionId: skillID, HasTarget: true, TargetGid: target}.Encode()
}

/*
================
encodeRebirth

0x32DC {choice}: 1 revives at the appointed point (the arena's gate).
================
*/
func encodeRebirth() []byte {
	return []byte{wire.RebirthAtSpecifiedPoint}
}

/*
================
encodeGmMoveToNpc

0x75B6 /movetonpc codename: the GM tool that finds an NPC by codename,
so the bot never needs a fixed reference id.
================
*/
func encodeGmMoveToNpc(codename string) []byte {
	return wire.NewWriter(3 + len(codename)).U8(gmcommand.SubMoveToNPC).Str(codename).Payload()
}

/*
================
encodeShopBuy

0x706D shop buy (wire.ItemMoveRequest.Encode): tab, slot, one piece,
from the NPC whose shop is open.
================
*/
func encodeShopBuy(tab, slot uint8, npc uint32) ([]byte, error) {
	return wire.ItemMoveRequest{
		MovementType: wire.MoveTypeShopBuy, ShopTab: tab, ShopSlot: slot, Quantity: 1, NpcGID: npc,
	}.Encode()
}
