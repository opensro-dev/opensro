/*
===========================================================================

source.go - the honor source: the one switch between the native Academy
honor and Activity Honor

The ranking window (0xB2D0), the honor buffs (20160..20163) and the
Honor Shop are shared by both modes; only where their data comes from
differs. A Source names those four data paths, and the server wiring
builds exactly one at boot (sro-gameworld wiring_honor.go): the camp
source wraps the native Academy code unchanged, the activity source is the
Engine's. No other code reads SRO_ACTIVITY_HONOR.

===========================================================================
*/
package honor

import "opensro.online/server/internal/domain"

/*
================
Wallet

The in-door currency an activity shop purchase spends (Engine): checked and
debited inside the purchase's own door, so the payment and the goods
commit together. The native camp source has none and keeps its
post-commit spend.
================
*/
type Wallet interface {
	Balance(c *domain.Character) uint64
	SpendInDoor(c *domain.Character, cost uint64, ref string) bool
}

/*
================
Source

  - Points / Spend: the Honor Shop's balance and its post-commit debit
    (the native Academy member row). Spend is unused when Wallet is set.
  - Rankings: the Honor Ranking window's rows.
  - BuffRank: the honor buff tier a character is entitled to.
  - Wallet: the in-door currency (Activity Honor only; nil keeps the native shop).
  - PointsColumn: the ranking's count column holds honor points, not
    graduates (Activity Honor only; the browser client relabels its head).

================
*/
type Source struct {
	Points       func(division string, c *domain.Character) uint32
	Spend        func(division string, c *domain.Character, cost uint32) bool
	Rankings     func(division string) []domain.TrainingCampHonorRanking
	BuffRank     func(division string, charID int64) uint8
	Wallet       Wallet
	PointsColumn bool
}

/*
================
Source

The activity source. The shop's pre-door balance reads the permanent
currency (capped to the shop's u32 price range); the debit is the
Wallet's.
================
*/
func (e *Engine) Source() Source {
	return Source{
		Points: func(_ string, c *domain.Character) uint32 {
			return uint32(min(e.Balance(c), uint64(^uint32(0))))
		},
		Spend: func(string, *domain.Character, uint32) bool {
			// activity never spends after the commit: the Wallet does it inside.
			return false
		},
		Rankings: func(string) []domain.TrainingCampHonorRanking {
			return e.Rankings()
		},
		BuffRank: func(_ string, charID int64) uint8 {
			return e.Entitlement(charID)
		},
		Wallet:       e,
		PointsColumn: true,
	}
}
