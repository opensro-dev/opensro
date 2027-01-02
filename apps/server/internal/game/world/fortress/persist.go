/*
===========================================================================

persist.go - the fortress rows the authority store keeps

Occupation, a war's temporary holder, the war's requests, the staff's
production orders and the cave's daily creation counter survive a restart, as the shard's _SiegeFortress and _SiegeFortressRequest rows do.
Restore loads a division once at startup and attaches the store; every
change that touches those rows saves before its caller goes on. A
request whose save fails is undone and refused, so the official never
reports an application the store does not hold. An occupation or capture
cannot be undone mid-war; a failed save there is logged by the store's
own failure accounting and the next change writes the row again.

===========================================================================
*/
package fortress

import (
	"fmt"
	"sort"

	"opensro.online/server/internal/domain"
)

/*
================
Restore

Loads a division's stored fortresses and requests over the fresh state
New builds, and keeps the store for later saves. A switched-off
fortress's rows are parked: left in the store, unread, so switching it
on again restores them (#5322). So are the rows of a fortress the
catalogue does not list at all (parkUnservedLocked, #5940).
================
*/
func (a *Authority) Restore(divisionID string, store domain.FortressStore) error {
	if a == nil || store == nil {
		return nil
	}
	records, requests, err := store.FortressState(divisionID)
	if err != nil {
		return fmt.Errorf("fortress: loading %s: %w", divisionID, err)
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.divisionLocked(divisionID)
	for _, row := range records {
		if a.parked[row.FortressID] {
			continue
		}
		record, ok := state.records[row.FortressID]
		if !ok {
			a.parkUnservedLocked(row.FortressID, row.GuildID != 0 || row.TaxGold != 0)
			continue
		}
		record.GuildID, record.TempGuildID = row.GuildID, row.TempGuildID
		record.StaffFlags = row.StaffFlags
		record.battles = make(map[int64]domain.FortressBattleRecord, len(row.BattleRecords))
		record.battleCheckpoints = make(map[int64]domain.FortressBattleRecord, len(row.BattleRecords))
		for _, battle := range row.BattleRecords {
			if battle.CharacterID <= 0 || battle.Rank > MaxBattleRank {
				return fmt.Errorf("fortress: invalid battle record")
			}
			if _, duplicate := record.battles[battle.CharacterID]; duplicate {
				return fmt.Errorf("fortress: duplicate battle record")
			}
			record.battles[battle.CharacterID] = battle
			record.battleCheckpoints[battle.CharacterID] = battle
		}
		if row.TaxRate < -20 || row.TaxRate > 20 || row.TaxGold < 0 {
			return fmt.Errorf("fortress: invalid tax state for fortress %d", row.FortressID)
		}
		if row.CreatedDungeonCount < 0 || row.CreatedDungeonStampMs < 0 {
			return fmt.Errorf("fortress: invalid dungeon state for fortress %d", row.FortressID)
		}
		record.TaxRate, record.TaxGold, record.savedTax = row.TaxRate, row.TaxGold, row.TaxGold
		record.CreatedDungeonCount, record.CreatedDungeonStampMs = row.CreatedDungeonCount, row.CreatedDungeonStampMs
		record.Introduction = row.Introduction
	}
	for _, row := range requests {
		if a.parked[row.FortressID] {
			continue
		}
		record, ok := state.records[row.FortressID]
		if !ok {
			a.parkUnservedLocked(row.FortressID, true)
			continue
		}
		if record.Applicants == nil {
			record.Applicants = map[int64]RequestKind{}
		}
		record.Applicants[row.GuildID] = RequestKind(row.Kind)
	}
	if err := a.restoreItemForgesLocked(divisionID, state, store); err != nil {
		return err
	}
	a.store = store
	return nil
}

/*
================
saveRecordLocked

Writes one fortress's occupation rows; a nil store (fixtures, a shard
with no authority) keeps the state in memory only. Every row carries the
treasury, so a successful write also settles the unsaved tax.
================
*/
func (a *Authority) saveRecordLocked(divisionID string, record *Record) error {
	if a.store == nil {
		record.savedTax = record.TaxGold
		return nil
	}
	err := a.store.SaveFortress(divisionID, domain.FortressRecord{
		FortressID: record.ID, GuildID: record.GuildID, TempGuildID: record.TempGuildID,
		BattleRecords: battleRows(record), StaffFlags: record.StaffFlags,
		TaxRate: record.TaxRate, TaxGold: record.TaxGold,
		CreatedDungeonCount: record.CreatedDungeonCount, CreatedDungeonStampMs: record.CreatedDungeonStampMs,
		Introduction: record.Introduction,
	})
	if err == nil {
		record.savedTax = record.TaxGold
	}
	return err
}

/*
================
saveRequestLocked
================
*/
func (a *Authority) saveRequestLocked(divisionID string, fortressID uint32, guildID int64, kind RequestKind, present bool) error {
	if a.store == nil {
		return nil
	}
	return a.store.SaveFortressRequest(divisionID, domain.FortressRequestRecord{
		FortressID: fortressID, GuildID: guildID, Kind: uint8(kind),
	}, present)
}

/*
================
Divisions

The divisions whose fortress tables are open, in name order.
================
*/
func (a *Authority) Divisions() []string {
	if a == nil {
		return nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	out := make([]string, 0, len(a.divisions))
	for id := range a.divisions {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}
