/*
===========================================================================

walletcredit.go - Silk credits an outside program owes an account

Port-only, custom (SRO_WALLET_CREDITS_URL, off by default). The feed is
game/walletcredits, the exactly-once door data/store/walletcredits.go.

===========================================================================
*/
package domain

/*
================
WalletCredit

One credit of the feed. ID rises with every credit and is never reused:
it is what makes a credit count once. Fault, when set, says why it must not
be paid: it is then recorded unpaid, with whatever else could be read.
================
*/
type WalletCredit struct {
	ID        int64
	AccountID string
	Silk      uint32
	Fault     string
}

/*
================
WalletCreditOutcome

What the store did with a credit.
================
*/
type WalletCreditOutcome int

const (
	// WalletCreditKnown: at or below the last recorded ID; nothing moved.
	WalletCreditKnown WalletCreditOutcome = iota
	// WalletCreditPaid: the Silk is in the wallet.
	WalletCreditPaid
	// WalletCreditRefused: it has a fault, or the wallet cannot hold it. It
	// is recorded unpaid, so an operator can settle it and later ones go on.
	WalletCreditRefused
)
