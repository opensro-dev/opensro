/*
===========================================================================

fortress_apply.go - a guild applying to, or withdrawing from, a fortress war

The fortress official takes applications through 0x71E1 (v1.150
CGInterface_SendFortressInteraction71E1 703130; v1.188's 0x705E):
[u32 npc gid][u8 subtype][u32 fortress][u8 kind], subtype 7 to apply and
8 to withdraw, kind 0 to attack and 1 to stand with the owner. The answer
is 0xB1E1 [u8 subtype][u8 1][u32 fortress][u8 kind], or [u8 subtype][u8 2]
[u8 code] with the low byte of v1.188's 0x28xx error, shown as notice
category 0x1E (CPSMission_OnFortressManagerResponse0xB1E1 754A40). Every
member of the guild then hears 0x3887 [0x0C or 0x0D][u32 fortress][u8 kind]
(the reference server sends it to the guild's local members; the client
stores the fortress as its guild's and shows the notice).

Admission is the reference server's apply and withdraw handlers, in their order.

===========================================================================
*/
package action

import (
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
)

const (
	// The siege package owns these opcodes; the short names stay local.
	opFortressInteraction       = siege.OpInteractionRequest
	opFortressInteractionResult = siege.OpInteractionResponse
	opFortressWarState          = siege.OpFortressWarState

	fortressWarStatus uint8 = 6
	fortressApply     uint8 = 7
	fortressWithdraw  uint8 = 8

	// 0x3887 subtypes announcing a registration change.
	fortressWarApplied   uint8 = 0x0c
	fortressWarWithdrawn uint8 = 0x0d

	// Low bytes of the 0x28xx refusals (notice category 0x1E).
	fortressErrUnknown       uint8 = 0x02 // the request could not be queued
	fortressErrInvalid       uint8 = 0x03 // no such fortress
	fortressErrNotMaster     uint8 = 0x07 // UIIT_MSG_FORT_ETC_ERROR_ONLYGUILDMASTER_ACTION
	fortressErrNoGuild       uint8 = 0x0b // UIIT_MSG_FORT_ETC_ERROR_NOTJOINGUILD
	fortressErrGuildLevel    uint8 = 0x0c // UIIT_MSG_FORT_ETC_ERROR_TOOLESSGUILDLV
	fortressErrGuildMembers  uint8 = 0x0d // UIIT_MSG_FORT_ETC_ERROR_TOOLESSGUILDMB
	fortressErrGold          uint8 = 0x0f // UIIT_MSG_INTERACTION_FAIL_NOT_ENOUGH_MONEY
	fortressErrApplied       uint8 = 0x10 // UIIT_MSG_FORT_OFFICIAL_FORTWAR_APPLY_ERROR_03
	fortressErrOwns          uint8 = 0x11 // UIIT_MSG_FORT_ETC_ERROR_ALREADYPOSSESSFORT
	fortressErrAlliance      uint8 = 0x12 // UIIT_MSG_FORT_ETC_ERROR_WRONGALLIANCE
	fortressErrNotApplied    uint8 = 0x13 // UIIT_MSG_FORT_OFFICIAL_FORTWAR_APPLY_ERROR_01
	fortressErrPeriod        uint8 = 0x14 // UIIT_MSG_FORT_OFFICIAL_FORTWAR_APPLY_ERROR_02
	fortressErrWrongOfficial uint8 = 0x3a // apply: the NPC is another fortress's official
	fortressErrWithdrawNpc   uint8 = 0x3b // withdraw: the NPC is another fortress's official

	// Reference server: a guild of level 3 with 7 members may apply.
	fortressApplyMinGuildLevel   = 3
	fortressApplyMinGuildMembers = 7
	// The guild master is the grade-0 member.
	guildMasterGrade = 0
)

/*
================
fortressRefusal
================
*/
func fortressRefusal(subtype, code uint8) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: []byte{subtype, 2, code}}}}
}

/*
================
HandleFortressInteraction

0x71E1. Decoding is shared with the manager services; each authority owns
the corresponding state and admission.
================
*/
func (rt *Runtime) HandleFortressInteraction(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil || len(payload) < 5 {
		return OpResult{}
	}
	if request, ok := rt.fortressConstructionRequest(division, c, payload); ok {
		unlock := rt.lockDivision(division)
		defer unlock()
		return rt.fortressConstruct(division, c, request)
	}
	subtype := payload[4]
	request, err := siege.DecodeInteraction(payload)
	if err != nil {
		if subtype == fortressApply || subtype == fortressWithdraw {
			return fortressRefusal(subtype, fortressErrInvalid)
		}
		return OpResult{}
	}
	gid := request.Target
	if subtype == siege.ActionSchedule || subtype == siege.ActionAide || subtype == siege.ActionTaxQuery || subtype == siege.ActionTaxRate || subtype == siege.ActionTaxCollect || subtype == siege.ActionStaffQuery || subtype == siege.ActionStaffHire ||
		subtype == siege.ActionStructureQuery || subtype == siege.ActionRepair || subtype == siege.ActionUpgrade ||
		subtype == siege.ActionGate || subtype == siege.ActionDungeonQuery || subtype == siege.ActionDungeonCreate || subtype == siege.ActionDungeonEnter ||
		subtype == siege.ActionIntroQuery || subtype == siege.ActionIntroSet || subtype == siege.ActionBlessing {
		unlock := rt.lockDivision(division)
		defer unlock()
		return rt.fortressServiceQuery(division, c, request)
	}
	// The reference server skips the NPC range check for these two: the target is the
	// summoned object or structure itself.
	if subtype == siege.ActionDismiss || subtype == siege.ActionDemolish {
		unlock := rt.lockDivision(division)
		defer unlock()
		if subtype == siege.ActionDismiss {
			return rt.fortressDismissObject(division, c, request)
		}
		return rt.fortressDemolishStructure(division, c, request)
	}
	if subtype >= siege.ActionSmithQuery && subtype <= siege.ActionTrainerCollect {
		unlock := rt.lockDivision(division)
		defer unlock()
		return rt.fortressServiceQuery(division, c, request)
	}
	if subtype == fortressWarStatus {
		unlock := rt.lockDivision(division)
		defer unlock()
		return rt.fortressWarStatus(division, c, gid)
	}
	if subtype != fortressApply && subtype != fortressWithdraw {
		return fortressRefusal(subtype, fortressErrUnknown)
	}
	// The reference server reads the kind only to apply, where any byte but
	// the alliance answer is refused 0x12; withdrawing never reads it.
	fortressID, kindByte := request.Fortress, request.Value8
	kind := fortress.RequestKind(kindByte)
	unlock := rt.lockDivision(division)
	defer unlock()
	if rt.Fortresses == nil || rt.Guilds == nil {
		return fortressRefusal(subtype, fortressErrUnknown)
	}
	if code := rt.fortressApplicationRefusal(division, c, gid, subtype, fortressID, kind); code != 0 {
		return fortressRefusal(subtype, code)
	}
	guildID := *c.GuildID
	record, _ := rt.Fortresses.Get(division, fortressID)
	if subtype == fortressWithdraw {
		// Inference: the reference server answers a withdrawal from its
		// stored request, so the echoed kind is the one applied with.
		kind = record.Applicants[guildID]
		kindByte = uint8(kind)
	}
	if subtype == fortressApply && kind == fortress.RequestAttack {
		charged := rt.deps.Update(c, "fortress-war-apply", func() bool {
			if c.Gold == nil || uint64(*c.Gold) < record.RequestFee {
				return false
			}
			gold := *c.Gold - int64(record.RequestFee)
			c.Gold = &gold
			return true
		})
		if !charged {
			return fortressRefusal(subtype, fortressErrGold)
		}
	}
	if !rt.Fortresses.SetApplication(division, fortressID, guildID, kind, subtype == fortressApply) {
		return fortressRefusal(subtype, fortressErrUnknown)
	}
	announce := fortressWarApplied
	if subtype == fortressWithdraw {
		announce = fortressWarWithdrawn
	}
	state := wire.Frame{Opcode: opFortressWarState, Payload: wire.NewWriter(6).U8(announce).U32(fortressID).U8(kindByte).Payload()}
	if _, members, ok := rt.Guilds.Guild(division, guildID); ok && rt.PushCharacterFrames != nil {
		for _, member := range members {
			if member.CharID != c.ID {
				rt.PushCharacterFrames(division, member.Name, []wire.Frame{state})
			}
		}
	}
	result := wire.Frame{Opcode: opFortressInteractionResult, Payload: wire.NewWriter(7).U8(subtype).U8(1).U32(fortressID).U8(kindByte).Payload()}
	frames := []wire.Frame{result, state}
	if subtype == fortressApply && kind == fortress.RequestAttack {
		frames = append(frames, goldFrame(c))
	}
	return OpResult{Frames: frames}
}

/*
================
fortressWarStatus

Subtype 6, the official's "fortress war" row (CIFNpcTalk action 0x34 row
1): [6][1], the next war's start as a 16-byte SYSTEMTIME, then whether the
guild has applied and, if so, the fortress and kind. The v1.150 client
opens the application window on it (client 754A40 -> 69EA10, 663200) and derives
every date it shows from that one time (client 660C70: the war until two hours
later, applications from three days before to the day before). The reference
server writes four month/day/hour/minute quadruples instead; the v1.150
reader is the contract here.
================
*/
func (rt *Runtime) fortressWarStatus(division string, c *enterworld.Character, gid uint32) OpResult {
	if rt.Fortresses == nil || rt.FortressWindows == nil {
		return fortressRefusal(fortressWarStatus, fortressErrUnknown)
	}
	if !rt.selectedOfficial(division, c, gid) {
		return fortressRefusal(fortressWarStatus, fortressErrInvalid)
	}
	if c.GuildID == nil || *c.GuildID == 0 {
		return fortressRefusal(fortressWarStatus, fortressErrNoGuild)
	}
	w := wire.NewWriter(24).U8(fortressWarStatus).U8(1)
	writeSystemTime(w, rt.FortressWindows(rt.Now().UnixMilli()))
	if fortressID, applied := rt.Fortresses.AppliedFortress(division, *c.GuildID); applied {
		record, _ := rt.Fortresses.Get(division, fortressID)
		w.U8(1).U32(fortressID).U8(uint8(record.Applicants[*c.GuildID]))
	} else {
		w.U8(0)
	}
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
}

/*
================
writeSystemTime

A Win32 SYSTEMTIME: year, month, weekday (0 Sunday), day, hour, minute,
second, milliseconds, each a u16.
================
*/
func writeSystemTime(w *wire.Writer, at time.Time) {
	w.U16(uint16(at.Year())).U16(uint16(at.Month())).U16(uint16(at.Weekday())).U16(uint16(at.Day()))
	w.U16(uint16(at.Hour())).U16(uint16(at.Minute())).U16(uint16(at.Second())).U16(uint16(at.Nanosecond() / 1e6))
}

/*
================
selectedOfficial

The selected, visible NPC is a fortress official (function option 0x18).
================
*/
func (rt *Runtime) selectedOfficial(division string, c *enterworld.Character, gid uint32) bool {
	if selected, ok := rt.Selected.Get(division, c.Name); !ok || selected != gid {
		return false
	}
	npc, ok := rt.npcForCurrentViewer(division, c, gid)
	if !ok {
		return false
	}
	for _, record := range rt.Fortresses.Records(division) {
		if record.OfficialNpc == npc.Codename {
			return true
		}
	}
	return false
}

/*
================
fortressApplicationRefusal

The refusal byte for an application or withdrawal, zero to admit. The
caller holds the division lock.
================
*/
func (rt *Runtime) fortressApplicationRefusal(division string, c *enterworld.Character, gid uint32, subtype uint8, fortressID uint32, kind fortress.RequestKind) uint8 {
	if rt.Fortresses.Periods(division)&fortress.PeriodRequest == 0 {
		return fortressErrPeriod
	}
	record, ok := rt.Fortresses.Get(division, fortressID)
	if !ok {
		return fortressErrInvalid
	}
	wrongOfficial := fortressErrWrongOfficial
	if subtype == fortressWithdraw {
		wrongOfficial = fortressErrWithdrawNpc
	}
	if selected, ok := rt.Selected.Get(division, c.Name); !ok || selected != gid {
		return wrongOfficial
	}
	npc, ok := rt.npcForCurrentViewer(division, c, gid)
	if !ok || npc.Codename != record.OfficialNpc {
		return wrongOfficial
	}
	if c.GuildID == nil || *c.GuildID == 0 {
		return fortressErrNoGuild
	}
	guildID := *c.GuildID
	guild, members, ok := rt.Guilds.Guild(division, guildID)
	if !ok {
		return fortressErrNoGuild
	}
	if subtype == fortressWithdraw {
		return rt.fortressWithdrawRefusal(division, record, guildID, members, c.ID)
	}
	// Reference server: holding any fortress (the temporary holder while one
	// exists) or owning this one refuses before the master is asked.
	if _, holds := rt.Fortresses.HeldFortress(division, guildID); holds || record.GuildID == guildID {
		return fortressErrOwns
	}
	// Reference server: an ally of the holder must apply as one, and only an
	// ally may; any other kind byte is refused here too.
	wanted := fortress.RequestAttack
	if holder := record.Holder(); holder != 0 && rt.Unions.Allied(division, holder, guildID) {
		wanted = fortress.RequestAlly
	}
	if kind != wanted {
		return fortressErrAlliance
	}
	if !guildMaster(members, c.ID) {
		return fortressErrNotMaster
	}
	if guild.Level < fortressApplyMinGuildLevel {
		return fortressErrGuildLevel
	}
	if len(members) < fortressApplyMinGuildMembers {
		return fortressErrGuildMembers
	}
	// Only an attacker pays the fee, so only an attacker is asked for it.
	if kind == fortress.RequestAttack && (c.Gold == nil || uint64(*c.Gold) < record.RequestFee) {
		return fortressErrGold
	}
	if _, applied := rt.Fortresses.AppliedFortress(division, guildID); applied {
		return fortressErrApplied
	}
	return 0
}

/*
================
fortressWithdrawRefusal

The reference server's withdrawal checks after the guild: the master, the
owner of this fortress, a request at all, then a request at this fortress.
The kind byte is never read.
================
*/
func (rt *Runtime) fortressWithdrawRefusal(division string, record fortress.Record, guildID int64, members []domain.GuildMemberRecord, characterID int64) uint8 {
	if !guildMaster(members, characterID) {
		return fortressErrNotMaster
	}
	// The owner, not the temporary holder, as the reference server reads it here.
	if record.GuildID == guildID {
		return fortressErrOwns
	}
	appliedID, applied := rt.Fortresses.AppliedFortress(division, guildID)
	if !applied {
		return fortressErrNotApplied
	}
	if appliedID != record.ID {
		return fortressErrInvalid
	}
	return 0
}

/*
================
guildMaster
================
*/
func guildMaster(members []domain.GuildMemberRecord, characterID int64) bool {
	for _, member := range members {
		if member.CharID == characterID {
			return member.Grade == guildMasterGrade
		}
	}
	return false
}
