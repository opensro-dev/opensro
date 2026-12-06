/*
===========================================================================

winter_balance_test.go - the winter summons' small-shard balance rules

===========================================================================
*/
package progression

import (
	"testing"
	"time"
)

/*
================
TestWinterBalanceOffIsTheNativeRows

Off, every rule answers the v1.188 value: all 40 points, standing until
the event ends, stacking, the count online as is, and no loot rule.
================
*/
func TestWinterBalanceOffIsTheNativeRows(t *testing.T) {
	var off WinterSummonBalance
	if len(off.Points()) != 40 {
		t.Fatalf("points = %d, want 40", len(off.Points()))
	}
	if got := off.Lifetime(WinterMissionKnights, 72*time.Hour); got != 72*time.Hour {
		t.Fatalf("lifetime = %v, want the event's end", got)
	}
	if !off.StacksOnPoints() || off.GoalOnline(3, 30) != 3 {
		t.Fatal("off changed stacking or the goal's count")
	}
	if off.Loot("MOB_EV_WINTER_WHITEKNIGHT_60").Ok {
		t.Fatal("off names a loot rule")
	}
}

/*
================
TestWinterBalanceOnRules

On: the 20 points of levels 60 and up, an hour for a knight and two for a
Princess (never past the event), no stacking, the goal's count floored
and lifted to the day's average, and the knight and Princess loot rules.
================
*/
func TestWinterBalanceOnRules(t *testing.T) {
	on := WinterSummonBalance{On: true}
	points := on.Points()
	if len(points) != 20 {
		t.Fatalf("points = %d, want 20", len(points))
	}
	for _, point := range points {
		if point.Level < 60 {
			t.Fatalf("a level %d point is summoned", point.Level)
		}
	}
	if got := on.Lifetime(WinterMissionKnights, 72*time.Hour); got != time.Hour {
		t.Fatalf("knight lifetime = %v", got)
	}
	if got := on.Lifetime(WinterMissionPrincesses, 72*time.Hour); got != 2*time.Hour {
		t.Fatalf("princess lifetime = %v", got)
	}
	if got := on.Lifetime(WinterMissionKnights, 10*time.Minute); got != 10*time.Minute {
		t.Fatalf("lifetime past the event's end: %v", got)
	}
	if on.StacksOnPoints() {
		t.Fatal("on stacks")
	}
	for _, c := range []struct {
		now     int
		average float64
		want    int
	}{{3, 0, 20}, {35, 10, 35}, {5, 31.6, 32}} {
		if got := on.GoalOnline(c.now, c.average); got != c.want {
			t.Fatalf("GoalOnline(%d, %v) = %d, want %d", c.now, c.average, got, c.want)
		}
	}
	knight := on.Loot("MOB_EV_WINTER_WHITEKNIGHT_90")
	if !knight.Ok || !knight.Champion || knight.ExtraPasses != 1 || knight.PrepassPermille != 100 || knight.FlakesMin != 1 || knight.FlakesMax != 2 {
		t.Fatalf("knight rule = %+v", knight)
	}
	princess := on.Loot("MOB_EV_WINTER_PRINCESS_90")
	if !princess.Ok || princess.Champion || princess.PrepassPermille != 500 || princess.FlakesMax != 0 {
		t.Fatalf("princess rule = %+v", princess)
	}
	if on.Loot("MOB_CH_TIGERWOMAN").Ok {
		t.Fatal("a real unique took a winter rule")
	}
}

/*
================
TestWinterOnlineAverageAndPrepassChance

The day-long average starts at the first count and moves a day's share
per elapsed time; the prepass roll admits exactly its chance of draws.
================
*/
func TestWinterOnlineAverageAndPrepassChance(t *testing.T) {
	avg := WinterOnlineAverage(0, false, 30, 0)
	if avg != 30 {
		t.Fatalf("first count = %v", avg)
	}
	if got := WinterOnlineAverage(avg, true, 0, 12*time.Hour); got != 15 {
		t.Fatalf("half a day at 0 = %v, want 15", got)
	}
	const scale = 32768
	for _, c := range []struct{ chance, want int }{{100, 3277}, {500, 16384}, {0, 0}} {
		admitted := 0
		for draw := uint32(0); draw < scale; draw++ {
			if WinterPrepassRolls(draw, scale, c.chance) {
				admitted++
			}
		}
		if admitted != c.want {
			t.Fatalf("chance %d admits %d of %d, want %d", c.chance, admitted, scale, c.want)
		}
	}
}
