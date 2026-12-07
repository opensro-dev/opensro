/*
===========================================================================

wire.go - the 0x3887 fortress-war frames the v1.150 client reads

0x3887 (CNetProcessSecond_OnFortressWarState3887) is the client half of
the reference server's 0x385F: its fortress manager relays each schedule
edge with the same subtype byte, and the per-player fortress list is the
player's fortress-list send, one row per fortress. The subtype
numbering is shared by both versions (0x0C/0x0D applications, 7 NPC
refresh, 8 conquest, 0x10 war guilds all pair up).

Subtypes this file writes:

	0     the fortress list: rows, the period flags, the guild's fortress
	1     war begins in 30 minutes        2    war begins
	3/4/5 war ends in 30/20/10 minutes    9    war ends in 1 minute
	6     war ends
	7     a fortress's new tax ratio (the talk pane refresh)
	8     a fortress changed hands (the conquest notice)
	0x0A  the last guard tower fell: the stone's countdown starts
	0x0B  a structure's state changed (destroyed)
	0x0F  every structure of a fortress world (the zone roster)
	0x10  the guilds registered for the war (clear and replace)
	0x13  port-only (#3917): the holder guilds' About texts by fortress
	0x31/0x32  tax period on/off          0x33/0x34  request period on/off

Strings are the sized narrow layout (u16 byte length, the bytes).

===========================================================================
*/
package siege

import (
	"opensro.online/server/internal/game/item/wire"
)

// OpFortressWarState is the S->C fortress-war broadcast (v1.188 0x385F).
const OpFortressWarState uint16 = 0x3887

const (
	SubtypeFortressList     uint8 = 0x00
	SubtypeWarSoon          uint8 = 0x01
	SubtypeWarBegin         uint8 = 0x02
	SubtypeWarEnds30        uint8 = 0x03
	SubtypeWarEnds20        uint8 = 0x04
	SubtypeWarEnds10        uint8 = 0x05
	SubtypeWarEnd           uint8 = 0x06
	SubtypeTaxRate          uint8 = 0x07
	SubtypeConquest         uint8 = 0x08
	SubtypeWarEnds1         uint8 = 0x09
	SubtypeTowersFallen     uint8 = 0x0a
	SubtypeStructureState   uint8 = 0x0b
	SubtypeStructureRoster  uint8 = 0x0f
	SubtypeWarGuildRegistry uint8 = 0x10
	// SubtypeHolderIntroduce (0x13) is port-only (#3917): the holder guilds'
	// About texts by fortress. The v1.150 client has no case 0x13; it
	// returns null and ignores the frame.
	SubtypeHolderIntroduce   uint8 = 0x13
	SubtypeTaxPeriodBegin    uint8 = 0x31
	SubtypeTaxPeriodEnd      uint8 = 0x32
	SubtypeRequestPeriodOpen uint8 = 0x33
	SubtypeRequestPeriodEnd  uint8 = 0x34
)

// OpSiegeRelationList is the S->C 0x341E alliance list
// (CPSMission_OnPartyMemberListUpdate0x341E ->
// CCharacterDependentData_ReadAllianceGuildList), the relation block the
// fortress status reads for allies.
const OpSiegeRelationList uint16 = 0x341e

/*
================
FortressHolder

The guild that holds a fortress as one list or conquest row names it:
its name, id and crest revision, and its union's id and crest revision.
The v1.150 client hands the four u32s to its crest manager under the
fortress id (client 76C870 -> 688EE0 -> 833D40), which loads
G<prefix>_<guild>_<crest>.crb and A<prefix>_<union>_<crest>.crb; a zero
revision clears that crest. The reference server writes the holder's
guild crest, union id and union crest revision after the guild id, and
zeros when no guild holds the fortress.
================
*/
type FortressHolder struct {
	Name          string
	GuildID       uint32
	GuildCrest    uint32
	AllianceID    uint32
	AllianceCrest uint32
}

/*
================
FortressRow

One fortress of the list, in the server's list-row write order. Holder
is the guild holding it: the temporary holder during a war, else the
owner. CaptureWait is the siege world's post-capture wait in seconds
(sent only while the gates are closed, slot 41/42); EndCountdown the
war-end countdown (sent while it runs, slots 44/45).
================
*/
type FortressRow struct {
	FortressID      uint32
	Holder          FortressHolder
	HasCaptureWait  bool
	CaptureWait     uint32
	HasEndCountdown bool
	EndCountdown    uint32
}

/*
================
writeHolder

The holder's part of a list or conquest row: the name, then the guild
id, guild crest, union id and union crest.
================
*/
func writeHolder(writer *wire.Writer, holder FortressHolder) {
	writeSizedString(writer, holder.Name)
	writer.U32(holder.GuildID).U32(holder.GuildCrest).U32(holder.AllianceID).U32(holder.AllianceCrest)
}

/*
================
EncodeFortressList3887

Subtype 0: u8 count, the rows, u8 period flags (war 1, request 2, tax 4),
u32 the fortress the player's guild owns or applied to (client guild data
+0x14), zero for none.
================
*/
func EncodeFortressList3887(rows []FortressRow, periods uint8, guildFortressID uint32) []byte {
	writer := wire.NewWriter(7 + len(rows)*32)
	writer.U8(SubtypeFortressList)
	writer.U8(uint8(len(rows)))
	for _, row := range rows {
		writer.U32(row.FortressID)
		writeHolder(writer, row.Holder)
		if row.HasCaptureWait {
			writer.U8(1).U32(row.CaptureWait)
		} else {
			writer.U8(0)
		}
		if row.HasEndCountdown {
			writer.U8(1).U32(row.EndCountdown)
		} else {
			writer.U8(0)
		}
	}
	writer.U8(periods)
	writer.U32(guildFortressID)
	return writer.Payload()
}

/*
================
EncodeWarGuildRegistry3887

Subtype 0x10: u32 the fortress, u8 count, the guild ids. The client clears
its registry first and skips id 0.
================
*/
func EncodeWarGuildRegistry3887(fortressID uint32, guildIDs []uint32) []byte {
	writer := wire.NewWriter(6 + len(guildIDs)*4)
	writer.U8(SubtypeWarGuildRegistry)
	writer.U32(fortressID)
	writer.U8(uint8(len(guildIDs)))
	for _, id := range guildIDs {
		writer.U32(id)
	}
	return writer.Payload()
}

/*
================
EncodeEdge3887

A schedule edge the client acts on from its subtype alone (1-6, 9 and
0x31-0x34 read nothing further).
================
*/
func EncodeEdge3887(subtype uint8) []byte {
	return []byte{subtype}
}

/*
================
EncodeConquest3887

Subtype 8 (case 8): u32 the fortress and its holder as in the list
row; the client prints UIIT_MSG_FORT_WAR_CONQUER, renames the fortress
and hands the crests to its crest manager.
================
*/
func EncodeConquest3887(fortressID uint32, holder FortressHolder) []byte {
	writer := wire.NewWriter(23 + len(holder.Name))
	writer.U8(SubtypeConquest)
	writer.U32(fortressID)
	writeHolder(writer, holder)
	return writer.Payload()
}

/*
================
EncodeTaxRate3887

Subtype 7 (case 7): u32 the fortress, u16 its new tax ratio (signed).
The reference server sends it to every player after the holder's master
changes the rate; the client rebuilds an open talk pane whose context
is that fortress, so its SN_FORTRESS_SHOP_TAX line shows the new rate
(client 76D28E).
================
*/
func EncodeTaxRate3887(fortressID uint32, rate int16) []byte {
	return wire.NewWriter(7).U8(SubtypeTaxRate).U32(fortressID).U16(uint16(rate)).Payload()
}

/*
================
HolderIntroduceRow

One holder's About text for a fortress (#3917): the string caps itself
at GuildIntroduceMaxChars in the editor and store, so a row rides
whole.
================
*/
type HolderIntroduceRow struct {
	FortressID uint32
	Introduce  string
}

/*
================
EncodeHolderIntroduces3887

Subtype 0x13 (#3917, port-only): u8 count, then per fortress a u32 id
and a sized About text. The list and conquest frames are unchanged, so
older and newer clients sit side by side. Texts reach a viewer at the
same moments holder names and crests already do (world entry and a
conquest), never on a division push: the introduce-edit op fans out
presence-only, and a fortress tooltip is for looking at, not watching.
================
*/
func EncodeHolderIntroduces3887(rows []HolderIntroduceRow) []byte {
	writer := wire.NewWriter(64)
	writer.U8(SubtypeHolderIntroduce)
	writer.U8(uint8(len(rows)))
	for _, row := range rows {
		writer.U32(row.FortressID)
		writeSizedString(writer, row.Introduce)
	}
	return writer.Payload()
}

/*
================
EncodeTowersFallen3887

Subtype 0x0A (case 0xA): u32 the fortress. The client shows
UIIT_MSG_FORT_STRUCTURE_STATUS_CANCEL and counts down 0xB4 seconds.
================
*/
func EncodeTowersFallen3887(fortressID uint32) []byte {
	return wire.NewWriter(5).U8(SubtypeTowersFallen).U32(fortressID).Payload()
}

/*
================
StructureState

One structure's state change (the server's structure state broadcast,
0x385F subtype 0x0B): its fortress, object, event zone and state word; a headquarters
also names its guild.
================
*/
type StructureState struct {
	FortressID    uint32
	GID           uint32
	EventStructID uint32
	State         uint16
	Headquarters  bool
	GuildName     string
}

/*
================
EncodeStructureState3887

Subtype 0x0B (case 0xB): u32 fortress, u32 object, u32 event zone, u16
state, and for a headquarters the guild's name.
================
*/
func EncodeStructureState3887(state StructureState) []byte {
	writer := wire.NewWriter(17 + len(state.GuildName))
	writer.U8(SubtypeStructureState)
	writer.U32(state.FortressID).U32(state.GID).U32(state.EventStructID).U16(state.State)
	if state.Headquarters {
		writeSizedString(writer, state.GuildName)
	}
	return writer.Payload()
}

/*
================
StructureRosterRow

One structure of the 0x0F roster, in the reference server's write order:
its event zone, its reference, its hit points and its state word.
GuildName is a headquarters' guild; empty writes the has-guild byte 0, as
the reference server does when the guild is not found.
================
*/
type StructureRosterRow struct {
	EventStructID uint32
	RefObjID      uint32
	HP            uint32
	State         uint16
	GuildName     string
}

// MaxStructureRosterRows is the roster's one-byte count.
const MaxStructureRosterRows = 255

/*
================
EncodeStructureRoster3887

Subtype 0x0F, the reference server's structure roster: u8 0x0F,
u32 fortress, u8 count, then per structure u32 event zone, u32 reference,
u32 hit points, u16 state, u8 has-guild and the guild's name. The client
(case 0xF) fills each zone's record for the fortress map. Rows past
the one-byte count are dropped.
================
*/
func EncodeStructureRoster3887(fortressID uint32, rows []StructureRosterRow) []byte {
	if len(rows) > MaxStructureRosterRows {
		rows = rows[:MaxStructureRosterRows]
	}
	writer := wire.NewWriter(6 + 15*len(rows))
	writer.U8(SubtypeStructureRoster).U32(fortressID).U8(uint8(len(rows)))
	for _, row := range rows {
		writer.U32(row.EventStructID).U32(row.RefObjID).U32(row.HP).U16(row.State)
		if row.GuildName == "" {
			writer.U8(0)
			continue
		}
		writer.U8(1)
		writeSizedString(writer, row.GuildName)
	}
	return writer.Payload()
}

/*
================
AllianceRow

One 0x341E entry in the client's read order
(CCharacterDependentData_ReadAllianceGuildList).
================
*/
type AllianceRow struct {
	ID         uint32
	Name       string
	Flag       uint8
	MasterName string
	RefObjID   uint32
	Byte44     uint8
}

/*
================
EncodeSiegeRelationList341E

u32 -> relation block +0x238, u32 -> +0x234, u32 the alliance master guild,
u8 count, then each row { u32 id, name, u8 flag, master name, u32 refObjId,
u8 byte }. The client asserts on a duplicate id.
================
*/
func EncodeSiegeRelationList341E(dword238, dword234, masterGuildID uint32, rows []AllianceRow) []byte {
	writer := wire.NewWriter(13 + len(rows)*16)
	writer.U32(dword238)
	writer.U32(dword234)
	writer.U32(masterGuildID)
	writer.U8(uint8(len(rows)))
	for _, row := range rows {
		writer.U32(row.ID)
		writeSizedString(writer, row.Name)
		writer.U8(row.Flag)
		writeSizedString(writer, row.MasterName)
		writer.U32(row.RefObjID)
		writer.U8(row.Byte44)
	}
	return writer.Payload()
}

/*
================
writeSizedString

The client's sized narrow string: u16 byte length, then the bytes.
================
*/
func writeSizedString(writer *wire.Writer, value string) {
	bytes := []byte(value)
	writer.U16(uint16(len(bytes)))
	writer.Bytes(bytes)
}
