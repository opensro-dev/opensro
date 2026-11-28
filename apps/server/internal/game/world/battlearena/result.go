/*
===========================================================================

result.go - the Battle Arena score, verdict and rewards

Port-only, not native to v1.150 (#3910). The reference server's rules:

  - A player kill scores 6 for the killer's side (the later client's
    Score description: player 6, normal monster 1, champion 3, giant
    8, elite 60). A monster's points are its spawn row's (the arena
    world NPC rows carry the same 1/3/8/60, spawns.go); a monster with
    no row scores by its rarity.
  - Points go to the scorer and to their side; the scorer hears
    "Earn [%d] points". The five strongest scorers make the rank list.
  - The clock decides: the side holding more points wins, equal points
    draw.
  - The result pays every participant: a fixed coin count by mode (5
    for a random or party win, 1 otherwise; 7 for a guild or job win,
    2 otherwise) and skill EXP of the participant's level row's monster
    EXP basis (GUST_Mob_Exp) times the world's factor for the result.
    The coins are the arena coin item; a bag without room loses them
    and the player hears UIIT_MSG_ARENA_REWARD_MESSAGE_ERR.

When both sides wound a monster, its kill credits the participant the
reward rules credit (the most damaging group): PORT INFERENCE, the
later guides' "the team that dealt more damage scores".

===========================================================================
*/
package battlearena

// The score's numbers.
const (
	PointsPlayerKill = 6
	RankListSize     = 5
	// ScoreBroadcastEveryMs paces the team score update: the rule's
	// tick sends a pending change only once MORE than this has passed
	// since the last update.
	ScoreBroadcastEveryMs int64 = 3000
	// RulePaceMs paces the rule's tick: the reference server's
	// instance pacer fires only once MORE than this has passed since
	// its last firing, and then records the firing instant (not the
	// last plus the pace). The rule's tick (the due revivals, the Flag
	// rule's due takes and placements and its carry sweep, the paced
	// team score, the Score rule's due respawns) runs only on a firing.
	RulePaceMs int64 = 1000
	// SyncEveryPaces paces the match state re-sent to every
	// participant: the pacer counts its firings and every tenth sends
	// the {0xFF, 0xF0} state, which re-arms the client's timer plate,
	// and starts counting again.
	SyncEveryPaces = 10
)

// The points a monster scores by rarity when its spawn row is unknown
// (the rarity's low nibble: 0 normal, 1 champion, 4 giant and 5 titan,
// 6 and 7 elite).
const (
	pointsNormal   = 1
	pointsChampion = 3
	pointsGiant    = 8
	pointsElite    = 60
)

// The match outcome: a side's index, or a draw.
const (
	OutcomeSideA = 0
	OutcomeSideB = 1
	OutcomeDraw  = 2
)

// The coins a result pays, by mode.
const (
	coinsSmallWin   = 5
	coinsSmallOther = 1
	coinsLargeWin   = 7
	coinsLargeOther = 2
)

// The wire's outcome byte (the result frame): 1 win, 2 lose, 3 draw.
const (
	WireWin  = 1
	WireLose = 2
	WireDraw = 3
)

/*
================
MonsterPointsByRarity
================
*/
func MonsterPointsByRarity(rarity uint8) int {
	switch rarity & 0x0f {
	case 1:
		return pointsChampion
	case 4, 5:
		return pointsGiant
	case 6, 7:
		return pointsElite
	}
	return pointsNormal
}

/*
================
Verdict

The clock's verdict on the two sides' points.
================
*/
func Verdict(score [2]int) int {
	switch {
	case score[0] > score[1]:
		return OutcomeSideA
	case score[1] > score[0]:
		return OutcomeSideB
	}
	return OutcomeDraw
}

/*
================
ResultFor

One side's result under an outcome.
================
*/
func ResultFor(outcome, side int) int {
	switch {
	case outcome == OutcomeDraw:
		return ResultDraw
	case outcome == side:
		return ResultWin
	}
	return ResultLose
}

/*
================
WireOutcome

A result as the result frame's outcome byte.
================
*/
func WireOutcome(result int) uint8 {
	switch result {
	case ResultWin:
		return WireWin
	case ResultLose:
		return WireLose
	}
	return WireDraw
}

/*
================
Coins

The coin count a result pays in a mode.
================
*/
func Coins(mode, result int) int {
	large := mode == ModeGuild || mode == ModeJob
	switch {
	case large && result == ResultWin:
		return coinsLargeWin
	case large:
		return coinsLargeOther
	case result == ResultWin:
		return coinsSmallWin
	}
	return coinsSmallOther
}

/*
================
SkillExp

The skill EXP a result pays: the level row's monster EXP basis times
the world's factor for the result, truncated as the reference server
converts it.
================
*/
func SkillExp(world World, result int, basis int64) int64 {
	if result < 0 || result >= len(world.Factors) || basis <= 0 {
		return 0
	}
	return int64(float64(basis) * world.Factors[result])
}
