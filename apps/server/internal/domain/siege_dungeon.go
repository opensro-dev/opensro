/*
===========================================================================

siege_dungeon.go - the Cave of Discipline's entry payment (#4981)

The entrant pays the gold and the entrant's guild pays the points, as the
reference entry procedure does. The store owns both debits in one commit.

===========================================================================
*/
package domain

/*
================
SiegeDungeonPrice
================
*/
type SiegeDungeonPrice struct {
	Gold        int64  // taken from the entrant
	GuildPoints uint32 // taken from the entrant's guild
}

// SiegeDungeonPayment is what became of one entry charge.
type SiegeDungeonPayment uint8

const (
	// SiegeDungeonPaid: both debits committed.
	SiegeDungeonPaid SiegeDungeonPayment = iota
	// SiegeDungeonGoldShort: the entrant's own gold is short.
	SiegeDungeonGoldShort
	// SiegeDungeonPointsShort: the guild's points are short.
	SiegeDungeonPointsShort
	// SiegeDungeonRefused: no live guild member to charge.
	SiegeDungeonRefused
)

/*
================
SiegeDungeonStore

Any outcome but SiegeDungeonPaid moved nothing. The refund returns exactly
one paid price; false means nothing was returned.
================
*/
type SiegeDungeonStore interface {
	PaySiegeDungeonEntry(division string, characterID int64, price SiegeDungeonPrice) (GuildSnapshot, SiegeDungeonPayment)
	RefundSiegeDungeonEntry(division string, characterID int64, price SiegeDungeonPrice) bool
}
