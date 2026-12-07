/*
===========================================================================

fortress_item_forge.go - the fortress production rows and their commits

_SiegeFortressItemForge keeps one row per order (layout 8). Starting an
order charges the actor's gold and the holder guild's points with the
row (the reference server's fortress database-result handler, case 0xC, debits the guild points
before acknowledging); collecting writes the new bag row with the order's
remaining count (_SiegeFortressCollectForgedItem). Cancelling refunds
nothing (QUERY_SIEGE_ITEM_FORGE_REMOVE).

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"
	"time"

	"opensro.online/server/internal/domain"
)

// fortressItemForgeSchema is layout 8's addition (authority_upgrade.go adds
// it to a layout 5..7 authority).
const fortressItemForgeSchema = `
CREATE TABLE IF NOT EXISTS fortress_item_forges (
  division    TEXT    NOT NULL,
  fortress_id INTEGER NOT NULL,
  item_ref_id INTEGER NOT NULL,
  record      TEXT    NOT NULL,
  PRIMARY KEY (division, fortress_id, item_ref_id)
);
`

/*
================
decodeFortressItemForge

A row's JSON must name the row's own keys and a collectable order.
================
*/
func decodeFortressItemForge(fortressID, itemRefID uint32, raw string) (domain.FortressItemForgeRecord, error) {
	var forge domain.FortressItemForgeRecord
	// Unknown top-level fields stay on disk: saveFortressItemForgeTx
	// reads them back before replacing the row.
	if _, err := decodeRecordFields([]byte(raw), &forge); err != nil {
		return forge, fmt.Errorf("fortress %d item forge %d: %w", fortressID, itemRefID, err)
	}
	if forge.FortressID != fortressID || forge.ItemRefID != itemRefID || forge.Count == 0 ||
		forge.StartedAtMs < 0 || forge.EndsAtMs < forge.StartedAtMs {
		return forge, fmt.Errorf("fortress %d item forge %d: inconsistent record", fortressID, itemRefID)
	}
	return forge, nil
}

/*
================
validateFortressItemForges

Startup validates without creating the table or repairing a row.
================
*/
func validateFortressItemForges(db *sql.DB) error {
	rows, err := db.Query("SELECT fortress_id, item_ref_id, record FROM fortress_item_forges")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var fortressID, itemRefID uint32
		var raw string
		if err := rows.Scan(&fortressID, &itemRefID, &raw); err != nil {
			return err
		}
		if _, err := decodeFortressItemForge(fortressID, itemRefID, raw); err != nil {
			return err
		}
	}
	return rows.Err()
}

/*
================
FortressItemForges
================
*/
func (door storeFortressDoor) FortressItemForges(divisionID string) ([]domain.FortressItemForgeRecord, error) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil, errFortressUnavailable
	}
	rows, err := s.syncDBLocked().Query("SELECT fortress_id, item_ref_id, record FROM fortress_item_forges WHERE division = ? ORDER BY fortress_id, item_ref_id", divisionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.FortressItemForgeRecord
	for rows.Next() {
		var fortressID, itemRefID uint32
		var raw string
		if err := rows.Scan(&fortressID, &itemRefID, &raw); err != nil {
			return nil, err
		}
		forge, err := decodeFortressItemForge(fortressID, itemRefID, raw)
		if err != nil {
			return nil, err
		}
		out = append(out, forge)
	}
	return out, rows.Err()
}

/*
================
saveFortressItemForgeTx
================
*/
func saveFortressItemForgeTx(tx *sql.Tx, division string, forge domain.FortressItemForgeRecord, present bool) error {
	if !present {
		_, err := tx.Exec("DELETE FROM fortress_item_forges WHERE division = ? AND fortress_id = ? AND item_ref_id = ?",
			division, forge.FortressID, forge.ItemRefID)
		return err
	}
	unknown, err := storedUnknownFields[domain.FortressItemForgeRecord](tx,
		"SELECT record FROM fortress_item_forges WHERE division = ? AND fortress_id = ? AND item_ref_id = ?",
		division, forge.FortressID, forge.ItemRefID)
	if err != nil {
		return err
	}
	raw, err := encodeRecordFields(forge, unknown)
	if err != nil {
		return err
	}
	if _, err := decodeFortressItemForge(forge.FortressID, forge.ItemRefID, string(raw)); err != nil {
		return err
	}
	_, err = tx.Exec("INSERT INTO fortress_item_forges (division, fortress_id, item_ref_id, record) VALUES (?, ?, ?, ?) ON CONFLICT(division, fortress_id, item_ref_id) DO UPDATE SET record = excluded.record",
		division, forge.FortressID, forge.ItemRefID, string(raw))
	return err
}

/*
================
SaveFortressItemForge
================
*/
func (door storeFortressDoor) SaveFortressItemForge(divisionID string, forge domain.FortressItemForgeRecord, present bool) (err error) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	defer func() {
		if err != nil {
			s.recordWriteFailureLocked("fortress-item-forge", err)
		}
	}()
	if s.db == nil || divisionID == "" || forge.FortressID == 0 || forge.ItemRefID == 0 {
		return errFortressUnavailable
	}
	tx, err := s.beginTxLocked()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = saveFortressItemForgeTx(tx, divisionID, forge, present); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.recordWriteSuccessLocked()
	return nil
}

/*
================
fortressProducerLocked

The holder-guild and authority checks every production action repeats
(6327xx: 0x2806, then 0x2817): the actor belongs to the holder and is its
master or carries the staff's fortress role.
================
*/
func (door storeFortressDoor) fortressProducerLocked(division string, holder, actorID int64, role uint8) (int64, domain.GuildRecord, *domain.Character, uint8) {
	guildID, guild, members, _, actor, refusal := storeGuildDoor(door).authorizedGuildActorLocked(
		division, actorID, domain.GuildAuthorization{})
	if refusal.Refused() || holder == 0 || guildID != holder {
		return 0, guild, nil, domain.FortressForgeErrOwner
	}
	for _, member := range members {
		if member.CharID == actorID && (member.Grade == 0 || member.FortressRole&role != 0) {
			return guildID, guild, actor, 0
		}
	}
	return 0, guild, nil, domain.FortressForgeErrRole
}

/*
================
StartFortressItemForge

Gold before guild points, as the server's forge request tests them. Write copies first, so a
failed commit leaves the actor and the guild as they were.
================
*/
func (door storeFortressDoor) StartFortressItemForge(division string, start domain.FortressItemForgeStart) (code uint8, err error) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	defer func() {
		if err != nil {
			s.recordWriteFailureLocked("fortress-item-forge", err)
		}
	}()
	if s.db == nil {
		return domain.FortressForgeErrFailure, errFortressUnavailable
	}
	guildID, guild, actor, refusal := door.fortressProducerLocked(division, start.Holder, start.ActorID, start.Role)
	if refusal != 0 {
		return refusal, nil
	}
	// An absent balance is zero gold.
	gold := int64(0)
	if actor.Gold != nil {
		gold = *actor.Gold
	}
	if gold < start.Gold {
		return domain.FortressForgeErrGold, nil
	}
	if int64(guild.GP) < int64(start.GP) {
		return domain.FortressForgeErrGP, nil
	}
	next := *actor
	gold -= start.Gold
	next.Gold = &gold
	guild.GP -= start.GP
	// The start is a fortress item production spend (#3917) when it
	// charges points: its history row rides this transaction and is
	// published to the map with the guild row after the commit.
	key := guildKey{division: division, guildID: guildID}
	history := s.guildGPHistory[key]
	if start.GP > 0 {
		history = domain.GuildGPHistoryPrepend(history, domain.GuildGPHistoryEntry{
			CharacterID: start.ActorID, Name: actor.Name, Amount: start.GP,
			Category: domain.GuildGPHistoryItemCreate, AtMs: time.Now().UnixMilli()})
	}
	tx, err := s.beginCharacterTxLocked("fortress-item-forge")
	if err != nil {
		return domain.FortressForgeErrFailure, err
	}
	defer func() { _ = tx.Rollback() }()
	if err = tx.upsertCharacter(division, &next); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	if err = replaceGuildTx(tx.Tx, division, guildID, guild, s.guildMembers[division][guildID], &s.residues); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	if start.GP > 0 {
		if err = replaceGuildGPHistoryTx(tx.Tx, division, guildID, history); err != nil {
			return domain.FortressForgeErrFailure, err
		}
	}
	if err = saveFortressItemForgeTx(tx.Tx, division, start.Forge, true); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	if err = tx.Commit(); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	actor.Gold = &gold
	s.guilds[division][guildID] = guild
	if start.GP > 0 {
		s.publishGuildGPHistoryLocked(key, history)
	}
	s.recordWriteSuccessLocked()
	return 0, nil
}

/*
================
CollectFortressItemForge

The bag row lands in a slot the actor's bag still has free; the order's
remaining count is written with it, or the row removed at zero.
================
*/
func (door storeFortressDoor) CollectFortressItemForge(division string, collect domain.FortressItemForgeCollect) (code uint8, err error) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	defer func() {
		if err != nil {
			s.recordWriteFailureLocked("fortress-item-forge", err)
		}
	}()
	if s.db == nil {
		return domain.FortressForgeErrFailure, errFortressUnavailable
	}
	_, _, actor, refusal := door.fortressProducerLocked(division, collect.Holder, collect.ActorID, collect.Role)
	if refusal != 0 {
		return refusal, nil
	}
	for _, row := range actor.MissionInventory {
		if row.Slot == collect.Item.Slot {
			return domain.FortressForgeErrBag, nil
		}
	}
	next := *actor
	next.MissionInventory = append(append([]domain.InventoryRow(nil), actor.MissionInventory...), collect.Item)
	tx, err := s.beginCharacterTxLocked("fortress-item-collect")
	if err != nil {
		return domain.FortressForgeErrFailure, err
	}
	defer func() { _ = tx.Rollback() }()
	if err = tx.upsertCharacter(division, &next); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	if err = saveFortressItemForgeTx(tx.Tx, division, collect.Forge, collect.Forge.Count != 0); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	if err = tx.Commit(); err != nil {
		return domain.FortressForgeErrFailure, err
	}
	actor.MissionInventory = next.MissionInventory
	s.recordWriteSuccessLocked()
	return 0, nil
}
