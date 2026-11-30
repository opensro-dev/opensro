/*
===========================================================================

result_test.go - the arena worlds, the score and the rewards

===========================================================================
*/
package battlearena

import "testing"

/*
================
TestWorldForPicksByRuleAndSize
================
*/
func TestWorldForPicksByRuleAndSize(t *testing.T) {
	cases := []struct {
		rule, size int
		want       uint16
	}{
		{RuleScore, SizeSmall, 48}, {RuleScore, SizeMedium, 49}, {RuleScore, SizeLarge, 50},
		{RuleFlag, SizeSmall, 45}, {RuleFlag, SizeLarge, 47},
	}
	for _, tc := range cases {
		world, ok := WorldFor(tc.rule, tc.size)
		if !ok || world.ID != tc.want {
			t.Errorf("WorldFor(%d, %d) = %d %v, want %d", tc.rule, tc.size, world.ID, ok, tc.want)
		}
	}
	if _, ok := WorldFor(RuleOccupy, SizeSmall); ok {
		t.Error("Occupy has no world: its rule never runs")
	}
}

/*
================
TestTheScoreAndFlagWorldsRun

The Score and Flag worlds run; Occupy never does (the original never
fields it).
================
*/
func TestTheScoreAndFlagWorldsRun(t *testing.T) {
	worlds := RunningWorlds()
	if len(worlds) != 6 {
		t.Fatalf("running worlds = %d, want the three Score and three Flag worlds", len(worlds))
	}
	for _, world := range worlds {
		if world.Rule != RuleScore && world.Rule != RuleFlag {
			t.Fatalf("%s runs under rule %d", world.CodeName, world.Rule)
		}
	}
	if RunningRules[RuleOccupy] {
		t.Fatal("the Occupy rule runs")
	}
}

/*
================
TestVerdictAndResults
================
*/
func TestVerdictAndResults(t *testing.T) {
	if Verdict([2]int{7, 3}) != OutcomeSideA || Verdict([2]int{3, 7}) != OutcomeSideB || Verdict([2]int{5, 5}) != OutcomeDraw {
		t.Fatal("more points win, equal points draw")
	}
	if ResultFor(OutcomeSideA, 0) != ResultWin || ResultFor(OutcomeSideA, 1) != ResultLose || ResultFor(OutcomeDraw, 1) != ResultDraw {
		t.Fatal("result by side")
	}
	if WireOutcome(ResultWin) != 1 || WireOutcome(ResultLose) != 2 || WireOutcome(ResultDraw) != 3 {
		t.Fatal("the result frame's outcome byte is 1 win, 2 lose, 3 draw")
	}
}

/*
================
TestCoinsByMode
================
*/
func TestCoinsByMode(t *testing.T) {
	cases := []struct{ mode, result, want int }{
		{ModeRandom, ResultWin, 5}, {ModeRandom, ResultLose, 1}, {ModeParty, ResultDraw, 1},
		{ModeGuild, ResultWin, 7}, {ModeJob, ResultLose, 2}, {ModeJob, ResultDraw, 2},
	}
	for _, tc := range cases {
		if got := Coins(tc.mode, tc.result); got != tc.want {
			t.Errorf("Coins(%d, %d) = %d, want %d", tc.mode, tc.result, got, tc.want)
		}
	}
}

/*
================
TestSkillExpIsTheBasisTimesTheWorldsFactor
================
*/
func TestSkillExpIsTheBasisTimesTheWorldsFactor(t *testing.T) {
	small, _ := WorldFor(RuleScore, SizeSmall)
	large, _ := WorldFor(RuleScore, SizeLarge)
	if got := SkillExp(small, ResultWin, 470); got != 470*15 {
		t.Fatalf("level-20 Score-8 win = %d, want %d", got, 470*15)
	}
	if got := SkillExp(large, ResultDraw, 470); got != 470*8 {
		t.Fatalf("Score-32 draw = %d, want %d", got, 470*8)
	}
	if got := SkillExp(small, ResultLose, 0); got != 0 {
		t.Fatalf("an unknown basis pays %d, want 0", got)
	}
}

/*
================
TestMonsterPointsByRarity
================
*/
func TestMonsterPointsByRarity(t *testing.T) {
	cases := map[uint8]int{0: 1, 1: 3, 4: 8, 7: 60, 0x10: 1}
	for rarity, want := range cases {
		if got := MonsterPointsByRarity(rarity); got != want {
			t.Errorf("rarity %#x = %d points, want %d", rarity, got, want)
		}
	}
}

/*
================
TestScoreSpawnsHoldEveryBand
================
*/
func TestScoreSpawnsHoldEveryBand(t *testing.T) {
	want := map[uint16]int{48: 10, 49: 12, 50: 27}
	for _, world := range RunningWorlds() {
		if world.Rule != RuleScore {
			continue
		}
		for band := 1; band <= bandCount; band++ {
			spawns := SpawnsFor(world, band)
			if len(spawns) != want[world.ID] {
				t.Fatalf("%s band %d: %d spots, want %d", world.CodeName, band, len(spawns), want[world.ID])
			}
			for _, spawn := range spawns {
				if spawn.Points != MonsterPointsByRarity(spawn.Rarity) {
					t.Fatalf("%s: %d points for rarity %d; the row's points and rarity disagree",
						spawn.Codename, spawn.Points, spawn.Rarity)
				}
			}
		}
	}
	if got := SpawnsFor(Worlds[0], 9); len(got) != want[48] {
		t.Fatalf("a band above 6 reads as band 6: %d spots", len(got))
	}
}
