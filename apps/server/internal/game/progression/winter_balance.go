/*
===========================================================================

winter_balance.go - the winter summons' balance for a small shard

Port-only, not native (SRO_WINTER_SUMMON_BALANCE, owner 2026-12-06).
The v1.188 rows land 40 rarity-3 White Knights per Snow Slave Hunting
completion (winter_summons.go), and the port kept each one until the
event ended. Every knight ran a unique's whole loot: the unique prepass
(5-8 special pieces) and a unique's drop budget, on a fraction of a
unique's HP. Waves stacked on occupied points, and a restart with few
players online made the per-player goal small. On a shard of about 30
players that made the knights the cheapest SoX on the map.

With the switch on:

  - the per-player goal counts the larger of the players online now and
    the division's day-long average, never under GoalOnlineFloor;
  - a White Knight loots as a champion with one more pass, and runs the
    unique prepass on KnightPrepassPermille of its kills; it always
    leaves one or two snow flakes;
  - a Princess keeps the unique's loot, with the prepass on
    PrincessPrepassPermille of her kills;
  - a point whose last summon still stands takes no new one;
  - a knight stands an hour, a Princess two (never past the event);
  - only the level bands from MinBandLevel up are summoned (20 points).

Off is the v1.188 rows as the port runs them.

===========================================================================
*/
package progression

import (
	"os"
	"strings"
	"time"
)

// EnvWinterSummonBalance switches the small-shard balance on.
const EnvWinterSummonBalance = "SRO_WINTER_SUMMON_BALANCE"

const (
	// winterGoalOnlineFloor is the fewest players a per-player goal counts.
	winterGoalOnlineFloor = 20
	// winterOnlineAverageWindow is the day-long average's time constant.
	winterOnlineAverageWindow = 24 * time.Hour
	// winterKnightPrepassPermille is a knight's unique-prepass chance (0.1x).
	winterKnightPrepassPermille = 100
	// winterPrincessPrepassPermille is a Princess's (0.5x).
	winterPrincessPrepassPermille = 500
	// winterKnightLifetime and winterPrincessLifetime are how long one stands.
	winterKnightLifetime   = time.Hour
	winterPrincessLifetime = 2 * time.Hour
	// winterMinBandLevel is the lowest summoned band: 60, 80, 90 and 100.
	winterMinBandLevel = 60
	// winterKnightFlakesMin and winterKnightFlakesMax bound a knight's flakes.
	winterKnightFlakesMin = 1
	winterKnightFlakesMax = 2
	// winterKnightExtraPasses is the pass a knight adds to a champion's budget.
	winterKnightExtraPasses = 1
	// permille is the prepass chance's scale.
	permille = 1000
)

/*
================
WinterSummonBalance

The switch's value; the zero value is off.
================
*/
type WinterSummonBalance struct {
	On bool
}

/*
================
WinterSummonBalanceFromEnv
================
*/
func WinterSummonBalanceFromEnv() WinterSummonBalance {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvWinterSummonBalance))) {
	case "on", "1", "true":
		return WinterSummonBalance{On: true}
	}
	return WinterSummonBalance{}
}

/*
================
WinterSummonBalance.GoalOnline

The online count a per-player goal is set from: off, the count now; on,
the larger of the count now and the day-long average, at least the floor,
so a restart's empty shard does not make the next wave cheap.
================
*/
func (b WinterSummonBalance) GoalOnline(now int, average float64) int {
	if !b.On {
		return now
	}
	return max(now, int(average+0.5), winterGoalOnlineFloor)
}

/*
================
WinterOnlineAverage

The day-long average after one more count, elapsed after the last: an
exponential average whose time constant is a day. The first count
starts it.
================
*/
func WinterOnlineAverage(average float64, started bool, count int, elapsed time.Duration) float64 {
	if !started {
		return float64(count)
	}
	weight := min(1, max(0, elapsed.Seconds()/winterOnlineAverageWindow.Seconds()))
	return average + (float64(count)-average)*weight
}

/*
================
WinterSummonBalance.Points

The points a summon mission lands on: all 40 off, the bands from
winterMinBandLevel up on.
================
*/
func (b WinterSummonBalance) Points() []WinterSummonPoint {
	if !b.On {
		return winterSummonPoints
	}
	out := make([]WinterSummonPoint, 0, len(winterSummonPoints))
	for _, point := range winterSummonPoints {
		if point.Level >= winterMinBandLevel {
			out = append(out, point)
		}
	}
	return out
}

/*
================
WinterSummonBalance.Lifetime

How long a summon mission's monster stands: until the event ends off;
on, its kind's stay, cut at the event's end.
================
*/
func (b WinterSummonBalance) Lifetime(mission uint32, untilEnd time.Duration) time.Duration {
	if !b.On {
		return untilEnd
	}
	stay := winterKnightLifetime
	if mission == WinterMissionPrincesses {
		stay = winterPrincessLifetime
	}
	return min(stay, untilEnd)
}

/*
================
WinterSummonBalance.StacksOnPoints

Whether a wave lands on a point whose last summon still stands.
================
*/
func (b WinterSummonBalance) StacksOnPoints() bool {
	return !b.On
}

/*
================
WinterSummonLoot

How one summon's kill loots under the balance. Champion says it rolls
a champion's budget plus ExtraPasses; PrepassPermille is the chance the
unique prepass runs; Flakes the snow flakes range. Ok is false for
every other monster and with the switch off: its own loot, unchanged.
================
*/
type WinterSummonLoot struct {
	Champion             bool
	ExtraPasses          int
	PrepassPermille      int
	FlakesMin, FlakesMax int
	Ok                   bool
}

/*
================
WinterSummonBalance.Loot
================
*/
func (b WinterSummonBalance) Loot(codename string) WinterSummonLoot {
	if !b.On {
		return WinterSummonLoot{}
	}
	if strings.HasPrefix(codename, winterKnightPrefix) {
		return WinterSummonLoot{Champion: true, ExtraPasses: winterKnightExtraPasses, PrepassPermille: winterKnightPrepassPermille,
			FlakesMin: winterKnightFlakesMin, FlakesMax: winterKnightFlakesMax, Ok: true}
	}
	if strings.HasPrefix(codename, winterPrincessPrefix) {
		return WinterSummonLoot{PrepassPermille: winterPrincessPrepassPermille, Ok: true}
	}
	return WinterSummonLoot{}
}

/*
================
WinterPrepassRolls

Whether a draw out of 0..scale-1 runs the prepass at chance permille.
================
*/
func WinterPrepassRolls(draw, scale uint32, chance int) bool {
	if scale == 0 {
		return false
	}
	return uint64(draw%scale)*permille < uint64(chance)*uint64(scale)
}
