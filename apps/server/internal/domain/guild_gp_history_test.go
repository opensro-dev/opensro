/*
===========================================================================

guild_gp_history_test.go - the spend history stays newest first,
capped at GuildGPHistoryRows and pruned to its thirty-day window

===========================================================================
*/
package domain

import "testing"

/*
================
TestGuildGPHistoryPrependOrdersNewestFirst

One spend lands at the head; the spends before it keep their order
behind it, so the client's list reads newest first.
================
*/
func TestGuildGPHistoryPrependOrdersNewestFirst(t *testing.T) {
	entries := []GuildGPHistoryEntry{
		{CharacterID: 2, Name: "Second", Amount: 20, Category: GuildGPHistoryItemBuy, AtMs: 200},
		{CharacterID: 1, Name: "First", Amount: 10, Category: GuildGPHistoryGrowth, AtMs: 100},
	}
	next := GuildGPHistoryPrepend(entries, GuildGPHistoryEntry{
		CharacterID: 3, Name: "Third", Amount: 30, Category: GuildGPHistoryStructures, AtMs: 300})
	if len(next) != 3 {
		t.Fatalf("history holds %d entries, want 3", len(next))
	}
	if next[0].Name != "Third" || next[1].Name != "Second" || next[2].Name != "First" {
		t.Fatalf("history order = %+v, want newest first", next)
	}
	if len(entries) != 2 || entries[0].Name != "Second" {
		t.Fatalf("the input slice changed: %+v", entries)
	}
}

/*
================
TestGuildGPHistoryPrependDropsTheOldestPastTheCap

At GuildGPHistoryRows the tail falls off: one more spend keeps the row
count and the oldest spend is the one that goes.
================
*/
func TestGuildGPHistoryPrependDropsTheOldestPastTheCap(t *testing.T) {
	entries := []GuildGPHistoryEntry{}
	for index := 0; index < GuildGPHistoryRows; index++ {
		entries = GuildGPHistoryPrepend(entries, GuildGPHistoryEntry{
			CharacterID: 1, Name: "Spender", Amount: uint32(index + 1),
			Category: GuildGPHistoryEtc, AtMs: int64(index + 1)})
	}
	if len(entries) != GuildGPHistoryRows {
		t.Fatalf("history holds %d entries, want the cap %d", len(entries), GuildGPHistoryRows)
	}
	next := GuildGPHistoryPrepend(entries, GuildGPHistoryEntry{
		CharacterID: 1, Name: "Spender", Amount: 9999, Category: GuildGPHistoryEtc, AtMs: 9999})
	if len(next) != GuildGPHistoryRows {
		t.Fatalf("history holds %d entries past the cap, want %d", len(next), GuildGPHistoryRows)
	}
	if next[0].Amount != 9999 {
		t.Fatalf("newest spend = %d, want 9999 at the head", next[0].Amount)
	}
	if next[len(next)-1].Amount != 2 {
		t.Fatalf("oldest kept spend = %d, want 2 (the 1 GP spend fell off)", next[len(next)-1].Amount)
	}
}

/*
================
TestGuildGPHistoryPrependDropsSpendsPastTheWindow

A spend more than thirty days behind the new one falls off as the new
spend lands; one exactly at the window's edge stays.
================
*/
func TestGuildGPHistoryPrependDropsSpendsPastTheWindow(t *testing.T) {
	head := GuildGPHistoryEntry{
		CharacterID: 1, Name: "Spender", Amount: 30, Category: GuildGPHistoryEtc,
		AtMs: 10_000_000_000}
	entries := []GuildGPHistoryEntry{
		{CharacterID: 1, Name: "Edge", Amount: 20, Category: GuildGPHistoryEtc, AtMs: head.AtMs - GuildGPHistoryWindowMs},
		{CharacterID: 1, Name: "Aged", Amount: 10, Category: GuildGPHistoryEtc, AtMs: head.AtMs - GuildGPHistoryWindowMs - 1},
	}
	next := GuildGPHistoryPrepend(entries, head)
	if len(next) != 2 {
		t.Fatalf("history holds %d entries, want the head and the edge spend", len(next))
	}
	if next[0].Name != "Spender" || next[1].Name != "Edge" {
		t.Fatalf("history = %+v, want the aged spend dropped", next)
	}
}
