/*
===========================================================================

premium_scroll_repair.go - the offline repair that turns held Premium
Mall pet scrolls into their plain twins

The v1.696 Premium Mall twins of the pet summon scrolls (ITEM_PRE_COS_P_*)
were imported with their kinds before the ruling that they are never
ported (owner 2026-11-25: no Premium Mall, #4800). The import no longer
stages them, but copies players already hold would name no object once
the rows stop shipping. The read-only count the owner approved for
#4800 found held copies on the live shard (one in an account warehouse,
one in a character's bag, one in a guild warehouse), so the copies are
converted, not dropped: every held twin becomes its plain scroll, which
keeps its own published identity.

The repair runs inside the offline authority upgrade, like the master
role repair: before the game server opens the store, on a current store
that needs it too, and always behind the upgrade's backup. Server
startup never runs it. A store with nothing to convert is left alone.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"

	"opensro.online/server/internal/domain"
)

// premiumScrollTwin is the plain scroll a held Premium Mall twin becomes:
// its codename and its published identity.
type premiumScrollTwin struct {
	codename string
	refObjID uint32
}

// premiumScrollTwins maps each released Premium Mall pet scroll to its
// plain twin (identities from scripts/data/published-identities.json,
// where the twins' ids stay reserved). The premium ids are never handed
// out again; only the held copies change.
var premiumScrollTwins = map[string]premiumScrollTwin{
	"ITEM_PRE_COS_P_GHOST_SCROLL":    {"ITEM_COS_P_GHOST_SCROLL", 33727},
	"ITEM_PRE_COS_P_MANGRANG_SCROLL": {"ITEM_COS_P_MANGRANG_SCROLL", 41844},
	"ITEM_PRE_COS_P_MOVOI_SCROLL":    {"ITEM_COS_P_MOVOI_SCROLL", 41845},
	"ITEM_PRE_COS_P_TOGUI_SCROLL":    {"ITEM_COS_P_TOGUI_SCROLL", 41846},
	"ITEM_PRE_COS_P_TOGUIDOL_SCROLL": {"ITEM_COS_P_TOGUIDOL_SCROLL", 41847},
}

/*
================
convertPremiumScrollRow

Rewrites one item row naming a Premium Mall pet scroll to its plain
twin, and looks through the companion a capsule row carries. Reports
whether anything changed.
================
*/
func convertPremiumScrollRow(row *domain.InventoryRow) bool {
	changed := false
	if twin, ok := premiumScrollTwins[row.Codename]; ok {
		row.Codename = twin.codename
		row.RefObjID = twin.refObjID
		changed = true
	}
	if row.Summon != nil {
		changed = convertPremiumScrollCOS(row.Summon) || changed
	}
	return changed
}

/*
================
convertPremiumScrollRows
================
*/
func convertPremiumScrollRows(rows []domain.InventoryRow) bool {
	changed := false
	for i := range rows {
		changed = convertPremiumScrollRow(&rows[i]) || changed
	}
	return changed
}

/*
================
convertPremiumScrollCOS

The rows a summoned companion's own bag holds.
================
*/
func convertPremiumScrollCOS(cos *domain.CharacterCOS) bool {
	if cos == nil || cos.Container == nil {
		return false
	}
	return convertPremiumScrollRows(cos.Container.Rows)
}

/*
================
convertPremiumScrollCharacter

Every item a character record holds: the bag, the avatar bag, the Magic
Cube storages, the arena chest, and the companions' bags.
================
*/
func convertPremiumScrollCharacter(character *domain.Character) bool {
	changed := convertPremiumScrollRows(character.MissionInventory)
	if character.AvatarInventory != nil {
		changed = convertPremiumScrollRows(character.AvatarInventory.Rows) || changed
	}
	for i := range character.CubeStorages {
		if character.CubeStorages[i].Storage != nil {
			changed = convertPremiumScrollRows(character.CubeStorages[i].Storage.Rows) || changed
		}
	}
	if character.SookChest != nil {
		changed = convertPremiumScrollRows(character.SookChest.Items) || changed
	}
	changed = convertPremiumScrollCOS(character.ActiveCOS) || changed
	for _, mercenary := range character.Mercenaries {
		changed = convertPremiumScrollCOS(mercenary) || changed
	}
	return changed
}

/*
================
convertPremiumScrollGround

A dropped scroll itself, the cube contents it carries, and its
companion's bag.
================
*/
func convertPremiumScrollGround(item *domain.GroundItemRecord) bool {
	changed := false
	if twin, ok := premiumScrollTwins[item.Codename]; ok {
		item.Codename = twin.codename
		item.RefObjID = twin.refObjID
		changed = true
	}
	if item.LinkedStorage != nil {
		changed = convertPremiumScrollRows(item.LinkedStorage.Rows) || changed
	}
	changed = convertPremiumScrollCOS(item.Summon) || changed
	return changed
}

// premiumScrollRepair is one record the upgrade must rewrite, with the
// record as it will be written. The key is the table's own: division and
// number for the character, guild and ground tables (id, seq, guild_id
// and gid alike), account for the warehouse table.
type premiumScrollRepair struct {
	table    string
	division string
	number   int64
	account  string
	record   string
}

/*
================
premiumScrollRepairs

The records holding a Premium Mall pet scroll, across every table that
can hold one. A table a source layout predates does not exist yet and
holds nothing. Correct records are left alone.
================
*/
func premiumScrollRepairs(db *sql.DB) ([]premiumScrollRepair, error) {
	tables, err := existingTables(db)
	if err != nil {
		return nil, err
	}
	var repairs []premiumScrollRepair
	for _, table := range []string{"characters", "deleted_characters"} {
		found, err := premiumScrollCharacterRepairs(db, tables, table)
		if err != nil {
			return nil, err
		}
		repairs = append(repairs, found...)
	}
	for _, scan := range []func(*sql.DB, map[string]bool) ([]premiumScrollRepair, error){
		premiumScrollStorageRepairs, premiumScrollGuildRepairs, premiumScrollGroundRepairs,
	} {
		found, err := scan(db, tables)
		if err != nil {
			return nil, err
		}
		repairs = append(repairs, found...)
	}
	return repairs, nil
}

/*
================
existingTables
================
*/
func existingTables(db *sql.DB) (map[string]bool, error) {
	rows, err := db.Query("SELECT name FROM sqlite_master WHERE type = 'table'")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tables := map[string]bool{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		tables[name] = true
	}
	return tables, rows.Err()
}

/*
================
premiumScrollCharacterRepairs

The character tables share the Character body; only the key column's
name differs (id, or seq for a deleted character).
================
*/
func premiumScrollCharacterRepairs(db *sql.DB, tables map[string]bool, table string) ([]premiumScrollRepair, error) {
	if !tables[table] {
		return nil, nil
	}
	keyColumn := "id"
	if table == "deleted_characters" {
		keyColumn = "seq"
	}
	rows, err := db.Query("SELECT division, " + keyColumn + ", record FROM " + table + " ORDER BY division, " + keyColumn)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var repairs []premiumScrollRepair
	for rows.Next() {
		repair := premiumScrollRepair{table: table}
		var record string
		if err := rows.Scan(&repair.division, &repair.number, &record); err != nil {
			return nil, err
		}
		character := domain.Character{}
		unknown, err := decodeRecordFields([]byte(record), &character)
		if err != nil {
			return nil, fmt.Errorf("division %s %s %d record: %w", repair.division, table, repair.number, err)
		}
		if !convertPremiumScrollCharacter(&character) {
			continue
		}
		encoded, err := encodeRecordFields(character, unknown)
		if err != nil {
			return nil, err
		}
		repair.record = string(encoded)
		repairs = append(repairs, repair)
	}
	return repairs, rows.Err()
}

/*
================
premiumScrollStorageRepairs

The account warehouse's rows.
================
*/
func premiumScrollStorageRepairs(db *sql.DB, tables map[string]bool) ([]premiumScrollRepair, error) {
	if !tables["account_storage"] {
		return nil, nil
	}
	rows, err := db.Query("SELECT account_id, record FROM account_storage ORDER BY account_id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var repairs []premiumScrollRepair
	for rows.Next() {
		repair := premiumScrollRepair{table: "account_storage"}
		var record string
		if err := rows.Scan(&repair.account, &record); err != nil {
			return nil, err
		}
		storage := domain.AccountStorage{}
		unknown, err := decodeRecordFields([]byte(record), &storage)
		if err != nil {
			return nil, fmt.Errorf("account %s storage record: %w", repair.account, err)
		}
		if !convertPremiumScrollRows(storage.Rows) {
			continue
		}
		encoded, err := encodeRecordFields(storage, unknown)
		if err != nil {
			return nil, err
		}
		repair.record = string(encoded)
		repairs = append(repairs, repair)
	}
	return repairs, rows.Err()
}

/*
================
premiumScrollGuildRepairs

The guild warehouse's rows.
================
*/
func premiumScrollGuildRepairs(db *sql.DB, tables map[string]bool) ([]premiumScrollRepair, error) {
	if !tables["guilds"] {
		return nil, nil
	}
	rows, err := db.Query("SELECT division, guild_id, record FROM guilds ORDER BY division, guild_id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var repairs []premiumScrollRepair
	for rows.Next() {
		repair := premiumScrollRepair{table: "guilds"}
		var record string
		if err := rows.Scan(&repair.division, &repair.number, &record); err != nil {
			return nil, err
		}
		guild := domain.GuildRecord{}
		unknown, err := decodeRecordFields([]byte(record), &guild)
		if err != nil {
			return nil, fmt.Errorf("division %s guild %d record: %w", repair.division, repair.number, err)
		}
		if guild.Storage == nil || !convertPremiumScrollRows(guild.Storage.Rows) {
			continue
		}
		encoded, err := encodeRecordFields(guild, unknown)
		if err != nil {
			return nil, err
		}
		repair.record = string(encoded)
		repairs = append(repairs, repair)
	}
	return repairs, rows.Err()
}

/*
================
premiumScrollGroundRepairs

Scrolls lying on the ground.
================
*/
func premiumScrollGroundRepairs(db *sql.DB, tables map[string]bool) ([]premiumScrollRepair, error) {
	if !tables["ground_items"] {
		return nil, nil
	}
	rows, err := db.Query("SELECT division, gid, record FROM ground_items ORDER BY division, gid")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var repairs []premiumScrollRepair
	for rows.Next() {
		repair := premiumScrollRepair{table: "ground_items"}
		var record string
		if err := rows.Scan(&repair.division, &repair.number, &record); err != nil {
			return nil, err
		}
		item := domain.GroundItemRecord{}
		unknown, err := decodeRecordFields([]byte(record), &item)
		if err != nil {
			return nil, fmt.Errorf("division %s ground item %d record: %w", repair.division, repair.number, err)
		}
		if !convertPremiumScrollGround(&item) {
			continue
		}
		encoded, err := encodeRecordFields(item, unknown)
		if err != nil {
			return nil, err
		}
		repair.record = string(encoded)
		repairs = append(repairs, repair)
	}
	return repairs, rows.Err()
}

/*
================
applyPremiumScrollRepairs
================
*/
func applyPremiumScrollRepairs(tx *sql.Tx, repairs []premiumScrollRepair) error {
	for _, repair := range repairs {
		var result sql.Result
		var err error
		switch repair.table {
		case "characters":
			result, err = tx.Exec("UPDATE characters SET record = ? WHERE division = ? AND id = ?",
				repair.record, repair.division, repair.number)
		case "deleted_characters":
			result, err = tx.Exec("UPDATE deleted_characters SET record = ? WHERE division = ? AND seq = ?",
				repair.record, repair.division, repair.number)
		case "guilds":
			result, err = tx.Exec("UPDATE guilds SET record = ? WHERE division = ? AND guild_id = ?",
				repair.record, repair.division, repair.number)
		case "ground_items":
			result, err = tx.Exec("UPDATE ground_items SET record = ? WHERE division = ? AND gid = ?",
				repair.record, repair.division, repair.number)
		case "account_storage":
			result, err = tx.Exec("UPDATE account_storage SET record = ? WHERE account_id = ?",
				repair.record, repair.account)
		}
		if err != nil {
			return err
		}
		if changed, err := result.RowsAffected(); err != nil || changed != 1 {
			return fmt.Errorf("authority upgrade: premium scroll row %s/%s/%d not rewritten", repair.table, repair.division, repair.number)
		}
	}
	return nil
}
