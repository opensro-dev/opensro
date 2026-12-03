/*
===========================================================================

honor.go - the Honor Ranking's shared tiers and the Activity Honor records

The native Honor Ranking (0xB2D0) ranks at most HonorRankingLimit rows
and gives each place one of four tiers (HonorTierForIndex); the camp
ranking (store trainingcamps_honor.go) and the port-only Honor System
activity (game/honor, SRO_ACTIVITY_HONOR) both read the cuts from here, so the two
modes can never disagree on what a place earns.

The activity records are port-only, not native: the ledger row every honor
credit and debit leaves (layout 18's honor_ledger), the standing the
weekly ranking is built from, and the rows an evaluation and a weekly
archive persist.

===========================================================================
*/
package domain

// HonorRankingLimit caps the Honor Ranking at 50 rows (retail SP
// _TRAINING_CAMP_UPDATEHONORRANK @ 0x53FAE8C: SELECT TOP 50).
const HonorRankingLimit = 50

// Honor Rank tiers as the ranking and the honor buffs number them
// (1 King .. 4 Bronze; 0 unranked).
const (
	HonorTierNone   uint8 = 0
	HonorTierKing   uint8 = 1
	HonorTierGold   uint8 = 2
	HonorTierSilver uint8 = 3
	HonorTierBronze uint8 = 4
)

// The last ranking (1-based) of each tier.
const (
	honorKingLastRanking   = 5
	honorGoldLastRanking   = 15
	honorSilverLastRanking = 30
)

/*
================
HonorTierForIndex

Retail stored procedure _TRAINING_CAMP_UPDATEHONORRANK (at byte offset
0x53FB099 of the SRO_VT_SHARD.bak dump, a database offset, not a binary
address) and the reference server's camp honor-buff engagement:
  - Rankings 1..5   (index 0..4)   = Rank 1 (King: Crown + Gold + Silver + Copper buffs)
  - Rankings 6..15  (index 5..14)  = Rank 2 (Gold: Gold + Silver + Copper buffs)
  - Rankings 16..30 (index 15..29) = Rank 3 (Silver: Silver + Copper buffs)
  - Rankings 31..50 (index 30..49) = Rank 4 (Bronze: Copper buff)

The caller caps its list at HonorRankingLimit first.
================
*/
func HonorTierForIndex(index int) uint8 {
	ranking := index + 1
	switch {
	case ranking <= honorKingLastRanking:
		return HonorTierKing
	case ranking <= honorGoldLastRanking:
		return HonorTierGold
	case ranking <= honorSilverLastRanking:
		return HonorTierSilver
	default:
		return HonorTierBronze
	}
}

/*
================
CharacterHonor

A character's Activity Honor standing (store honor_balances, not the
character record: the record sits at its allocation size class's edge,
and the balances live beside it, written by the same commits). Balance
is the permanent Honor Point currency, spent at the Honor Shop; Weekly
is the weekly competitive score, which belongs to the honor week
starting at WeekMs (Unix milliseconds) and reads as zero in any other
week, so the weekly reset writes nothing; WeeklyAtMs is the score's
latest gain, the ranking's tie-break.
================
*/
type CharacterHonor struct {
	Balance    int64
	Weekly     int64
	WeekMs     int64
	WeeklyAtMs int64
}

/*
================
HonorLedgerRow

One Activity Honor credit or debit (port-only): the honor_ledger row
the change's own commit writes. Source names the activity ("gm",
"shop", later "fortress", "caravan" ...); Ref is the activity's own
identifier for the reward, and (Division, Source, Ref, CharID) is the
duplicate guard's key. WeeklyDelta and BalanceDelta are what the change
moved (a spend moves only the balance); the After fields are the
character's values once it applied, and WeekMs the honor week the
weekly score belongs to.
================
*/
type HonorLedgerRow struct {
	AtMs         int64
	Division     string
	AccountID    string
	CharID       int64
	Source       string
	Ref          string
	WeeklyDelta  int64
	BalanceDelta int64
	WeeklyAfter  int64
	BalanceAfter int64
	WeekMs       int64
}

/*
================
HonorStanding

One character's weekly score as the ranking reads it: the points of the
honor week WeekMs, when they were last raised, and what the ranking row
shows besides (name, levels, guild).
================
*/
type HonorStanding struct {
	CharID    int64
	AccountID string
	Name      string
	Level     uint8
	MaxLevel  uint8
	GuildName string
	Points    int64
	AtMs      int64
	WeekMs    int64
}

/*
================
HonorPlacement

One ranked character in a stored evaluation or weekly archive: its
1-based ranking, the points that placed it and the tier the place earns
(an archive keeps the tier the place would have earned).
================
*/
type HonorPlacement struct {
	CharID  int64
	Ranking int
	Points  int64
	Tier    uint8
}

/*
================
HonorSchedule

What a division's honor scheduler has done: the start of the last
evaluation period it evaluated and the start of the honor week it last
moved to (every earlier week is finalized). Zero: never.
================
*/
type HonorSchedule struct {
	LastEvaluationMs int64
	LastWeekMs       int64
}

/*
================
HonorEvaluationRun

One stored evaluation, as its audit row keeps it: the period, when it
ran, who ran it (Actor: "" for the schedule, the GM's name for a manual
/HONOR eval), how many grants it stored, and whether it replaced an
earlier evaluation of the same period (Rerun) and how many grants that
one held (Replaced).
================
*/
type HonorEvaluationRun struct {
	EpochMs    int64
	AtMs       int64
	Actor      string
	Placements int
	Rerun      bool
	Replaced   int
}
