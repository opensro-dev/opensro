/*
===========================================================================

enraged_rewards.go - what an Enraged unique's death pays its ranks

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22). The event (servermission/enragedhunt, through the
GameWorld adapter) owns the rules and the Enraged Bonus Loot draws; the
settlement (enraged_settlement.go) owns the ranking and the ground. They
meet here: at the fatal door the settlement asks EnragedUniqueKilled
once, and the event answers with the eligibility rules, the
reservation and each rank's bonus picks, already drawn. A unique the
event placed without rewards, an unknown one, or a second question for
the same one answers not Known, and the death pays as a native one.

===========================================================================
*/
package action

import (
	"time"

	"opensro.online/server/internal/game/item/loot"
)

/*
================
EnragedKill

One Enraged unique's death: its division and gid, and when.
================
*/
type EnragedKill struct {
	Division string
	Gid      uint32
	NowMs    int64
}

/*
================
EnragedEligibility

Who of a ranked entry is rewarded: a party member after TenureMs in the
party without a break (a player alone is exempt), within RangeUnits of
the death on the flat, alive or dead for at most DeadGraceMs.
================
*/
type EnragedEligibility struct {
	TenureMs    int64
	RangeUnits  float64
	DeadGraceMs int64
}

/*
================
EnragedRewards

The event's answer: Known when the unique pays ranked rewards; Bonus
holds one list of picks per rewarded rank, best first (its length is
the number of ranks); Reservation is how long each rank's drops stay
its members' own. MinShareBP is the share of all the damage struck, in
basis points, an entry needs to rank. Seals, one count per rank already
drawn, replaces the native Moon and Sun draws and the seal pity; nil
keeps them. OrdinaryKeepPPM, one per rank in parts per million, is the
chance each item of a lower rank's own ordinary loot draw stays; nil,
rank 1 alone takes the classic loot.
================
*/
type EnragedRewards struct {
	Known           bool
	Eligibility     EnragedEligibility
	Reservation     time.Duration
	Bonus           [][]loot.DropItem
	MinShareBP      uint32
	Seals           []EnragedSealCount
	OrdinaryKeepPPM []uint32
	// Honor is each rank's Activity Honor per eligible member
	// (enraged_honor.go); nil, the unique honor stays. HonorMinShareBP is the share of its
	// entry's damage, in basis points, a member strikes itself to earn it.
	Honor           []int64
	HonorMinShareBP uint32
	// HonorMinHealBP is the other way to earn: the share healed of the HP
	// the unique took from the party, in basis points.
	HonorMinHealBP uint32
}

/*
================
EnragedRanking

What an answered Enraged death ranked, for the event's chat
(enraged_notices.go): one line per rewarded place, best first; none
when nobody was eligible.
================
*/
type EnragedRanking struct {
	Division string
	Gid      uint32
	Lines    []string
}

/*
================
EnragedSealCount

One rank's seals of the Enraged table, drawn: Sun and Moon equipment at
the level cap's degree.
================
*/
type EnragedSealCount struct {
	Sun, Moon int
}
