/*
===========================================================================

guild_gp_history.go - the guild GP spend history (v1.696, #3917)

The later client's guild window keeps a GP usage history: every spend
of guild points, by category, with the member who spent and when. This
file owns the row shape and the category taxonomy (the client's
UIIT_STT_FORTRESS_GP_HISTORY_* labels, in the list order its window
builds, not the text table's row order). The rows persist in
their own table (store layout 20) because GuildRecord stays comparable:
a slice on the record would break the round-trip equality the store's
residue guard keys on, the same reason cube storages ride the stored
wrapper instead. History is newest first, capped at GuildGPHistoryRows
and pruned to GuildGPHistoryWindowMs as spends land.

Rows written before the category tail was corrected (item buys,
dungeon and misc rotated) keep the byte they were recorded with: the
history read had no consumer before this slice, the list turns over
inside the window, and nothing rotates stored rows.

The spenders that exist today record: fortress structure upgrades,
fortress staff hire, fortress item production, guild level-up, guild
shop buys and the mercenary attribute (misc). Guard employment and the
fortress instance dungeon have no GP spender in the port yet, so their
categories stand ready with no writer.

===========================================================================
*/
package domain

// GuildGPHistoryCategory is one spend category of the history list, in
// the order the later client's window builds its category list (the
// formatter indexes that list with this byte; the window caption is the
// one GUILD_ key, UIIT_STT_GUILD_GP_HISTORY). The tail of the list is
// NOT the text table's row order: item buys come before the dungeon.
// The byte persists in recorded rows, so the order is the client's,
// not a port preference.
type GuildGPHistoryCategory uint8

const (
	// GuildGPHistoryStructures: UIIT_STT_FORTRESS_GP_HISTORY_STRUCTURE.
	GuildGPHistoryStructures GuildGPHistoryCategory = iota + 1
	// GuildGPHistoryNPCEmployment: UIIT_STT_FORTRESS_GP_HISTORY_NPC_EMPLOYMENT.
	GuildGPHistoryNPCEmployment
	// GuildGPHistoryGuardEmployment: UIIT_STT_FORTRESS_GP_HISTORY_GUARD_EMPLOYMENT (no spender yet).
	GuildGPHistoryGuardEmployment
	// GuildGPHistoryItemCreate: UIIT_STT_FORTRESS_GP_HISTORY_FORTRESS_ITEM_CREATE.
	GuildGPHistoryItemCreate
	// GuildGPHistoryGrowth: UIIT_STT_FORTRESS_GP_HISTORY_GROWTH.
	GuildGPHistoryGrowth
	// GuildGPHistoryItemBuy: UIIT_STT_FORTRESS_GP_HISTORY_GUILD_ITEM_BUY.
	GuildGPHistoryItemBuy
	// GuildGPHistoryDungeon: UIIT_STT_FORTRESS_GP_HISTORY_DUNGEON (no spender yet).
	GuildGPHistoryDungeon
	// GuildGPHistoryEtc: UIIT_STT_FORTRESS_GP_HISTORY_ETC.
	GuildGPHistoryEtc
)

// GuildGPHistoryEntry is one recorded spend: the member who spent
// (id and the name as it stood then), the points, the category and the
// commit time. The client's line is "[name] has spent [amount] GP for
// [category]. (date time)" (UIIT_MSG_GUILD_GP_HISTORY).
type GuildGPHistoryEntry struct {
	CharacterID int64                  `json:"characterId"`
	Name        string                 `json:"name"`
	Amount      uint32                 `json:"amount"`
	Category    GuildGPHistoryCategory `json:"category"`
	AtMs        int64                  `json:"atMs"`
}

/*
================
GuildGPHistoryPrepend

The history after one more spend: the entry at the head (newest first),
the entries past GuildGPHistoryWindowMs behind it dropped (the
reference history keeps thirty days of spends), and the tail cut at
GuildGPHistoryRows, so the oldest spends fall off. A pure function, so
the store's commit paths share it.
================
*/
func GuildGPHistoryPrepend(entries []GuildGPHistoryEntry, entry GuildGPHistoryEntry) []GuildGPHistoryEntry {
	next := make([]GuildGPHistoryEntry, 0, len(entries)+1)
	next = append(next, entry)
	next = append(next, GuildGPHistoryInWindow(entries, entry.AtMs)...)
	if len(next) > GuildGPHistoryRows {
		next = next[:GuildGPHistoryRows]
	}
	return next
}

/*
================
GuildGPHistoryInWindow

The spends of entries inside the history's thirty-day window behind
nowMs, in the order they stand (newest first). The store prunes each
loaded list with it, the way the reference read loads only the
window; GuildGPHistoryPrepend prunes with the new spend as nowMs, so
the stored list turns over as spends land.
================
*/
func GuildGPHistoryInWindow(entries []GuildGPHistoryEntry, nowMs int64) []GuildGPHistoryEntry {
	kept := make([]GuildGPHistoryEntry, 0, len(entries))
	for _, entry := range entries {
		if nowMs-entry.AtMs > GuildGPHistoryWindowMs {
			continue
		}
		kept = append(kept, entry)
	}
	return kept
}
