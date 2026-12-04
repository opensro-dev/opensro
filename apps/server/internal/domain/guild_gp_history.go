/*
===========================================================================

guild_gp_history.go - the guild GP spend history (v1.696, #3917)

The later client's guild window keeps a GP usage history: every spend
of guild points, by category, with the member who spent and when. This
file owns the row shape and the category taxonomy (the client's
UIIT_STT_FORTRESS_GP_HISTORY_* labels, in its text-table order). The rows persist in
their own table (store layout 20) because GuildRecord stays comparable:
a slice on the record would break the round-trip equality the store's
residue guard keys on, the same reason cube storages ride the stored
wrapper instead. History is newest first, capped at GuildGPHistoryRows.

The spenders that exist today record: fortress structure upgrades,
fortress staff hire, fortress item production, guild level-up, guild
shop buys and the mercenary attribute (misc). Guard employment and the
fortress instance dungeon have no GP spender in the port yet, so their
categories stand ready with no writer.

===========================================================================
*/
package domain

// GuildGPHistoryCategory is one spend category of the history list, in
// the v1.696 list's order: the category keys run UIIT_STT_FORTRESS_GP_
// HISTORY_* in the text table (the window caption is the one GUILD_
// key, UIIT_STT_GUILD_GP_HISTORY). The byte persists in recorded rows,
// so the order is the client's, not a port preference.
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
	// GuildGPHistoryDungeon: UIIT_STT_FORTRESS_GP_HISTORY_DUNGEON (no spender yet).
	GuildGPHistoryDungeon
	// GuildGPHistoryEtc: UIIT_STT_FORTRESS_GP_HISTORY_ETC.
	GuildGPHistoryEtc
	// GuildGPHistoryItemBuy: UIIT_STT_FORTRESS_GP_HISTORY_GUILD_ITEM_BUY.
	GuildGPHistoryItemBuy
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

The history after one more spend: the entry at the head (newest first)
and the tail cut at GuildGPHistoryRows, so the oldest spends fall off.
A pure function, so the store's commit paths share it.
================
*/
func GuildGPHistoryPrepend(entries []GuildGPHistoryEntry, entry GuildGPHistoryEntry) []GuildGPHistoryEntry {
	next := make([]GuildGPHistoryEntry, 0, len(entries)+1)
	next = append(next, entry)
	next = append(next, entries...)
	if len(next) > GuildGPHistoryRows {
		next = next[:GuildGPHistoryRows]
	}
	return next
}
