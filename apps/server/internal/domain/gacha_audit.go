/*
===========================================================================
gacha_audit.go - committed Magic POP lifecycle facts
===========================================================================
*/
package domain

const (
	GachaUnique = "unique"
	GachaDrop   = "drop"
	GachaIssue  = "issue"
	GachaRoll   = "roll"
	GachaRedeem = "redeem"
)

// GachaEvent follows one non-stackable ticket into its result voucher.
// CardID is a persistent item record, never a slot, player or packet ID.
type GachaEvent struct {
	CardID    uint64
	Stage     string
	Source    string
	EntryID   uint32
	TargetRef uint32
	Target    string
	Threshold uint32
	WinChance float64
	Won       bool
	RewardRef uint32
	Reward    string
	Quantity  uint32
}
