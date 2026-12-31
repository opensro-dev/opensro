/*
===========================================================================

fortress_payment.go - the fortress manager services two payers share

The Cave of Discipline's entry (#4981) and the fortress blessing (#4980)
take the gold from the player who asks and the points from that player's
own guild, as their reference procedures do. The store owns both debits in
one commit.

===========================================================================
*/
package domain

/*
================
FortressService

What a payment is for. It names the gold in the economy ledger.
================
*/
type FortressService uint8

const (
	// FortressServiceDungeon is an entry to the Cave of Discipline.
	FortressServiceDungeon FortressService = iota
	// FortressServiceBlessing is a fortress blessing.
	FortressServiceBlessing
)

/*
================
FortressPrice
================
*/
type FortressPrice struct {
	Gold        int64  // taken from the player who asks
	GuildPoints uint32 // taken from that player's guild
}

// FortressPayment is what became of one charge.
type FortressPayment uint8

const (
	// FortressPaid: both debits committed.
	FortressPaid FortressPayment = iota
	// FortressGoldShort: the player's own gold is short.
	FortressGoldShort
	// FortressPointsShort: the guild's points are short.
	FortressPointsShort
	// FortressPaymentRefused: no live guild member to charge.
	FortressPaymentRefused
)

/*
================
FortressPaymentStore

Any outcome but FortressPaid moved nothing. The refund returns exactly
one paid price; false means nothing was returned.
================
*/
type FortressPaymentStore interface {
	PayFortressService(division string, characterID int64, service FortressService, price FortressPrice) (GuildSnapshot, FortressPayment)
	RefundFortressService(division string, characterID int64, service FortressService, price FortressPrice) bool
}
