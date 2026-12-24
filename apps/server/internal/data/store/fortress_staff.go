/*
===========================================================================

fortress_staff.go - atomic fortress employment and payment

The server's staff hire tests gold before guild points. Database completion sets the
staff flags and charges 3000 GP and 30000 gold before acknowledging.

===========================================================================
*/
package store

import (
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
HireFortressStaff

Write copies first. Failed commits leave all three in-memory owners intact.
The caller holds the fortress authority lock throughout this transaction.
================
*/
func (door storeFortressDoor) HireFortressStaff(division string, record domain.FortressRecord, actorID int64, requested uint8) (code uint8, err error) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	defer func() {
		if err != nil {
			s.recordWriteFailureLocked("fortress-staff", err)
		}
	}()
	if s.db == nil {
		return 2, errFortressUnavailable
	}
	guildID, guild, members, _, actor, refusal := (storeGuildDoor{s: s}).authorizedGuildActorLocked(
		division, actorID, domain.GuildAuthorization{})
	holder := record.GuildID
	if record.TempGuildID != 0 {
		holder = record.TempGuildID
	}
	if refusal.Refused() || holder == 0 || guildID != holder {
		return 6, nil
	}
	master := false
	for _, member := range members {
		if member.CharID == actorID {
			master = member.Grade == 0
		}
	}
	if !master {
		return 7, nil
	}
	if record.StaffFlags&requested != 0 {
		return 9, nil
	}
	record.StaffFlags |= requested
	if actor.Gold == nil || *actor.Gold < domain.FortressStaffGold {
		return 0x0f, nil
	}
	// The original compares signed (v1.188 632209). Here a guild may hold any
	// unsigned balance, and a signed read makes the richest guild the poorest.
	if guild.GP < domain.FortressStaffGP {
		return 0x0e, nil
	}
	next := *actor
	gold := *actor.Gold - domain.FortressStaffGold
	next.Gold = &gold
	guild.GP -= domain.FortressStaffGP
	// The hire is a fortress NPC employment spend (#3917): its history
	// row rides this transaction and is published to the map with the
	// guild row after the commit, the door's copies-first shape.
	key := guildKey{division: division, guildID: guildID}
	history := domain.GuildGPHistoryPrepend(s.guildGPHistory[key], domain.GuildGPHistoryEntry{
		CharacterID: actorID, Name: actor.Name, Amount: domain.FortressStaffGP,
		Category: domain.GuildGPHistoryNPCEmployment, AtMs: time.Now().UnixMilli()})
	tx, err := s.beginCharacterTxLocked("fortress-staff")
	if err != nil {
		return 2, err
	}
	defer func() { _ = tx.Rollback() }()
	if err = tx.upsertCharacter(division, &next); err != nil {
		return 2, err
	}
	if err = replaceGuildTx(tx.Tx, division, guildID, guild, s.guildMembers[division][guildID], &s.residues); err != nil {
		return 2, err
	}
	if err = replaceGuildGPHistoryTx(tx.Tx, division, guildID, history); err != nil {
		return 2, err
	}
	if err = upsertFortressTx(tx.Tx, division, record); err != nil {
		return 2, err
	}
	if err = tx.Commit(); err != nil {
		return 2, err
	}
	actor.Gold = &gold
	s.guilds[division][guildID] = guild
	s.publishGuildGPHistoryLocked(key, history)
	s.recordWriteSuccessLocked()
	return 0, nil
}
