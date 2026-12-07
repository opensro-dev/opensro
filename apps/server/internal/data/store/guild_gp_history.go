/*
===========================================================================

guild_gp_history.go - the guild GP spend history's store half (#3917)

The guild plane's second table: one guild_gp_history row per guild
holding its GP spend history as one JSON list, newest first
(domain/guild_gp_history.go owns the row shape and taxonomy). It is
its own table (layout 20) because GuildRecord stays comparable for
the residue guard, the cube-storage precedent. This file owns the
schema, the in-memory list's writers and the commit leg; the doors
that debit GP note their spend here, inside their own commits or
through RecordGuildGPSpend once a debit another door made is final.

===========================================================================
*/
package store

import (
	"fmt"

	"opensro.online/server/internal/domain"
)

// guildGPHistorySchema is layout 20's addition (layout_steps.go,
// #3917): one row per guild holding its GP spend history as one JSON
// list, newest first (domain/guild_gp_history.go).
const guildGPHistorySchema = `
CREATE TABLE IF NOT EXISTS guild_gp_history (
  division TEXT    NOT NULL,
  guild_id INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, guild_id)
);
`

/*
================
noteGuildGPHistoryLocked

Record one committed GP spend on the guild's history: the entry goes
to the head of the list (newest first, capped at
domain.GuildGPHistoryRows) and the key joins the commit's dirty set,
so the history lands in the same transaction as the debit that
caused it. Doors whose debit runs in their own transaction (the
fortress staff hire, the item forge) write the row there instead and
publish the list to the map after their commit. s.mu held.
================
*/
func (s *Store) noteGuildGPHistoryLocked(divisionID string, guildID int64, entry domain.GuildGPHistoryEntry) {
	key := guildKey{division: divisionID, guildID: guildID}
	if s.guildGPHistory == nil {
		s.guildGPHistory = map[guildKey][]domain.GuildGPHistoryEntry{}
	}
	s.guildGPHistory[key] = domain.GuildGPHistoryPrepend(s.guildGPHistory[key], entry)
	s.changes.guildGPHistory[key] = true
}

/*
================
publishGuildGPHistoryLocked

Publish a history list a door's own transaction already wrote (the
fortress staff hire, the item forge): the map takes the list the
transaction committed, with no dirty mark of its own. s.mu held.
================
*/
func (s *Store) publishGuildGPHistoryLocked(key guildKey, entries []domain.GuildGPHistoryEntry) {
	if s.guildGPHistory == nil {
		s.guildGPHistory = map[guildKey][]domain.GuildGPHistoryEntry{}
	}
	s.guildGPHistory[key] = entries
}

/*
================
flushGuildGPHistoryTx

The commit's history leg (persistence.go): whole-list replace per
dirty key; the dirtyAll sweep rewrites every live list, the same
lossless answer as the guild rows.
================
*/
func (s *Store) flushGuildGPHistoryTx(tx sqlExecer) error {
	if s.changes.all {
		for key, entries := range s.guildGPHistory {
			if err := replaceGuildGPHistoryTx(tx, key.division, key.guildID, entries); err != nil {
				return err
			}
		}
		return nil
	}
	for key := range s.changes.guildGPHistory {
		if err := replaceGuildGPHistoryTx(tx, key.division, key.guildID, s.guildGPHistory[key]); err != nil {
			return err
		}
	}
	return nil
}

/*
================
GuildGPHistory

A copy of the guild's GP spend history, newest first; nil when the
guild is unknown or nothing was spent yet. The thirty-day window
applies as the list loads (adoptDB) and as spends land
(domain.GuildGPHistoryPrepend), as the reference read loads only the
window, so the list this returns already stands inside it.
================
*/
func (door storeGuildDoor) GuildGPHistory(divisionID string, guildID int64) []domain.GuildGPHistoryEntry {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	entries := door.s.guildGPHistory[guildKey{division: divisionID, guildID: guildID}]
	if len(entries) == 0 {
		return nil
	}
	out := make([]domain.GuildGPHistoryEntry, len(entries))
	copy(out, entries)
	return out
}

/*
================
RecordGuildGPSpend

Append one spend in its own commit, for a caller whose debit another
door already committed (the UpdateGuildAs spenders): the spend is
final when this runs, so a refunded debit never reaches it. False
when no such guild is stored.
================
*/
func (door storeGuildDoor) RecordGuildGPSpend(divisionID string, guildID int64, entry domain.GuildGPHistoryEntry) bool {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.guilds[divisionID][guildID]; !ok {
		return false
	}
	s.noteGuildGPHistoryLocked(divisionID, guildID, entry)
	s.finishDoorLocked(fmt.Sprintf("guild-gp-history %s/%d", divisionID, guildID), false, nil)
	return true
}
