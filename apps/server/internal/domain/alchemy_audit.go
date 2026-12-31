/*
===========================================================================

alchemy_audit.go - one alchemy attempt, as the record keeps it

Port-only, not native. The item ledger says which materials an attempt
spent; this says what the attempt did, so the odds players really get can
be checked against the odds the server set.

===========================================================================
*/
package domain

// The attempt kinds.
const (
	AlchemyReinforce = "reinforce" // an elixir on equipment or a Devil's Spirit
	AlchemyStone     = "stone"     // a magic or attribute stone
)

// The attempt results.
const (
	AlchemySuccess       = "success"
	AlchemyFail          = "fail"
	AlchemyDestroyed     = "destroyed"
	AlchemyImmortalSaved = "immortal-saved" // the Immortal option answered a destruction
	AlchemyProofSaved    = "proof-saved"    // a Magic Proof Stone answered it
)

/*
================
AlchemyAttempt

Chance is how many of the roll's 100 values succeed, every bonus
included. EventBonus is the bonus the running event was set to, not what it
moved: a 0% or 100% chance keeps its value. PlusFrom and PlusTo are
the item's plus before and after the attempt; a destroyed item's PlusTo
is 0.
================
*/
type AlchemyAttempt struct {
	Kind       string
	Item       string // the target's codename
	RecordID   uint64 // the target's persistent identity; 0 when it has none
	Material   string // the elixir's or the stone's codename
	PlusFrom   uint8
	PlusTo     uint8
	Chance     int
	EventBonus int
	Result     string
}
