/*
===========================================================================

field_test.go - the matcher fields as the reference shard manager does

===========================================================================
*/
package battlearena

import (
	"fmt"
	"testing"
)

// heads always sends the first dealt fighter to side 0.
func heads() bool { return true }

/*
================
entries

n applications of one mode in one division, levels from the list
(cycled), identities 1..n.
================
*/
func entries(mode, n int, levels ...int) []Entry {
	out := make([]Entry, 0, n)
	for index := 0; index < n; index++ {
		out = append(out, Entry{
			Division: "d", CharacterID: int64(index + 1), Name: fmt.Sprintf("p%d", index+1),
			Gid: uint32(index + 1), Mode: mode, Rule: RuleScore, Level: levels[index%len(levels)],
		})
	}
	return out
}

/*
================
noResolve
================
*/
func noResolve(string, uint32) (Fighter, bool) { return Fighter{}, false }

/*
================
TestLevelBandsFollowTheShardManager
================
*/
func TestLevelBandsFollowTheShardManager(t *testing.T) {
	cases := map[int]int{19: 0, 20: 1, 35: 1, 36: 2, 50: 2, 51: 3, 65: 3, 66: 4, 80: 4, 81: 5, 90: 5, 91: 6, 110: 6}
	for level, want := range cases {
		if got := LevelBand(level); got != want {
			t.Errorf("LevelBand(%d) = %d, want %d", level, got, want)
		}
	}
}

/*
================
TestRandomFieldsSixteensOnTheSmallWorld
================
*/
func TestRandomFieldsSixteensOnTheSmallWorld(t *testing.T) {
	plans := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, 33, 70), noResolve, heads)
	// 33 at level 70: two full sixteens and one odd fighter.
	if len(plans) != 2 {
		t.Fatalf("plans = %d, want 2", len(plans))
	}
	for _, plan := range plans {
		if plan.Size != SizeSmall || len(plan.Sides[0]) != 8 || len(plan.Sides[1]) != 8 {
			t.Fatalf("plan = size %d, sides %d/%d; want the size-8 world, 8 a side", plan.Size, len(plan.Sides[0]), len(plan.Sides[1]))
		}
		if plan.Band != LevelBand(70) || plan.Mode != ModeRandom || plan.Rule != RuleScore || plan.Division != "d" {
			t.Fatalf("plan = %+v", plan)
		}
	}
}

/*
================
TestMonstersFollowTheAverageLevel

The reference shard manager sends each match's monster band as the
band of its fighters' average level, in every mode. Eight at level 40
and one at 92 average 45: band 2 monsters, not the strongest's band 6.
================
*/
func TestMonstersFollowTheAverageLevel(t *testing.T) {
	levels := []int{92, 40, 40, 40, 40, 40, 40, 40, 40}
	plans := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, len(levels), levels...), noResolve, heads)
	if len(plans) != 1 {
		t.Fatalf("plans = %d, want 1", len(plans))
	}
	if plans[0].Band != LevelBand(45) {
		t.Fatalf("monster band = %d, want %d (the average level's)", plans[0].Band, LevelBand(45))
	}
}

/*
================
TestPartyMonstersFollowBothPartiesAverage

A party match's band is the average over both parties' fighters: five
at 90 against five at 40 average 65, band 3.
================
*/
func TestPartyMonstersFollowBothPartiesAverage(t *testing.T) {
	a, aGids := roster(100, 5, 90)
	b, bGids := roster(200, 5, 40)
	apps := []Entry{
		{Division: "d", Gid: 100, Mode: ModeParty, PartyMembers: aGids},
		{Division: "d", Gid: 200, Mode: ModeParty, PartyMembers: bGids},
	}
	plans := FieldBucket(ModeParty, RuleScore, apps, resolverOf(append(a, b...)...), heads)
	if len(plans) != 1 {
		t.Fatalf("plans = %d, want 1", len(plans))
	}
	if plans[0].Band != LevelBand(65) {
		t.Fatalf("monster band = %d, want %d (both parties' average)", plans[0].Band, LevelBand(65))
	}
}

/*
================
TestRandomMinimumDropsToFourAtLowLevels
================
*/
func TestRandomMinimumDropsToFourAtLowLevels(t *testing.T) {
	if plans := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, 6, 70), noResolve, heads); len(plans) != 0 {
		t.Fatalf("six at level 70: %d plans, want none (eight needed)", len(plans))
	}
	plans := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, 4, 40), noResolve, heads)
	if len(plans) != 1 || len(plans[0].Sides[0]) != 2 || len(plans[0].Sides[1]) != 2 {
		t.Fatalf("four at level 40: %+v, want one two-a-side match", plans)
	}
}

/*
================
TestRandomDealsASnakeDraft

The shard manager's sides: sorted highest first, the first fighter goes
to the coin's side, then the side turns after every second fighter
(A, B, B, A, A, B, B, A), so each pair of equals splits.
================
*/
func TestRandomDealsASnakeDraft(t *testing.T) {
	// Sorted: ids 1, 5 (90), 2, 6 (80), 3, 7 (70), 4, 8 (60).
	plans := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, 8, 90, 80, 70, 60), noResolve, heads)
	if len(plans) != 1 {
		t.Fatalf("plans = %d", len(plans))
	}
	want := [2][]int64{{1, 6, 3, 8}, {5, 2, 7, 4}}
	for side := range want {
		got := plans[0].Sides[side]
		if len(got) != len(want[side]) {
			t.Fatalf("side %d = %v, want ids %v", side, got, want[side])
		}
		for index, id := range want[side] {
			if got[index].CharacterID != id {
				t.Fatalf("side %d = %v, want ids %v", side, got, want[side])
			}
		}
	}
	tails := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, 8, 90, 80, 70, 60), noResolve, func() bool { return false })
	if tails[0].Sides[1][0].CharacterID != 1 {
		t.Fatal("the coin must choose the side the first fighter is dealt to")
	}
}

/*
================
TestRandomDropsTheLowestOfAnOddGroup

Nine fighters: the shard manager drops the lowest (code 6) and fields
four a side.
================
*/
func TestRandomDropsTheLowestOfAnOddGroup(t *testing.T) {
	plans := FieldBucket(ModeRandom, RuleScore, entries(ModeRandom, 9, 90, 89, 88, 87, 86, 85, 84, 83, 82), noResolve, heads)
	if len(plans) != 1 || len(plans[0].Sides[0]) != 4 || len(plans[0].Sides[1]) != 4 {
		t.Fatalf("plans = %+v, want one 4v4", plans)
	}
	for _, side := range plans[0].Sides {
		for _, fighter := range side {
			if fighter.Level == 82 {
				t.Fatalf("the lowest fighter was fielded: %+v", plans[0].Sides)
			}
		}
	}
}

/*
================
TestRandomOrdersEqualLevelsByIdentity

Nine fighters of one level, signed up highest identity first: the shard
manager walks its applications in identity order, so the odd cut drops
the highest identity, not the last to sign up, and the snake draft
deals in identity order.
================
*/
func TestRandomOrdersEqualLevelsByIdentity(t *testing.T) {
	signedUp := entries(ModeRandom, 9, 30)
	for left, right := 0, len(signedUp)-1; left < right; left, right = left+1, right-1 {
		signedUp[left], signedUp[right] = signedUp[right], signedUp[left]
	}
	plans := FieldBucket(ModeRandom, RuleScore, signedUp, noResolve, heads)
	if len(plans) != 1 {
		t.Fatalf("plans = %d, want 1", len(plans))
	}
	// heads: A gets 1, then B 2 and 3, A 4 and 5, B 6 and 7, A 8.
	want := [2][]uint32{{1, 4, 5, 8}, {2, 3, 6, 7}}
	for side := range want {
		var got []uint32
		for _, fighter := range plans[0].Sides[side] {
			got = append(got, fighter.Gid)
		}
		if fmt.Sprint(got) != fmt.Sprint(want[side]) {
			t.Fatalf("side %d = %v, want %v (identity 9 cut)", side, got, want[side])
		}
	}
}

/*
================
TestRandomNeverMixesDivisions
================
*/
func TestRandomNeverMixesDivisions(t *testing.T) {
	mixed := append(entries(ModeRandom, 4, 40), entries(ModeRandom, 4, 40)...)
	for index := 4; index < 8; index++ {
		mixed[index].Division = "e"
	}
	plans := FieldBucket(ModeRandom, RuleScore, mixed, noResolve, heads)
	if len(plans) != 2 {
		t.Fatalf("plans = %d, want one per division", len(plans))
	}
	for _, plan := range plans {
		for _, side := range plan.Sides {
			for _, fighter := range side {
				if fighter.Division != plan.Division {
					t.Fatalf("a %s fighter in a %s match", fighter.Division, plan.Division)
				}
			}
		}
	}
}

/*
================
resolverOf

A resolver over a fixed set of fighters by identity.
================
*/
func resolverOf(fighters ...Fighter) func(string, uint32) (Fighter, bool) {
	byGid := map[uint32]Fighter{}
	for _, fighter := range fighters {
		byGid[fighter.Gid] = fighter
	}
	return func(_ string, gid uint32) (Fighter, bool) {
		fighter, ok := byGid[gid]
		return fighter, ok
	}
}

/*
================
roster

n fighters with identities from base, at one level.
================
*/
func roster(base uint32, n, level int) ([]Fighter, []uint32) {
	var fighters []Fighter
	var gids []uint32
	for index := 0; index < n; index++ {
		gid := base + uint32(index)
		fighters = append(fighters, Fighter{Division: "d", Gid: gid, CharacterID: int64(gid), Level: level})
		gids = append(gids, gid)
	}
	return fighters, gids
}

/*
================
TestPartiesPairByTheirStrongestMember

The shard manager ranks parties by their highest member's level and
pairs them 1-2, 3-4, each whole on one side of the small world. It
checks no size at match time: a party of three still meets one.
================
*/
func TestPartiesPairByTheirStrongestMember(t *testing.T) {
	a, aGids := roster(100, 4, 60)
	b, bGids := roster(200, 5, 70)
	c, cGids := roster(300, 3, 90)
	d, dGids := roster(400, 5, 50)
	apps := []Entry{
		{Division: "d", Gid: 100, Mode: ModeParty, PartyMembers: aGids},
		{Division: "d", Gid: 101, Mode: ModeParty, PartyMembers: aGids}, // a member's own application
		{Division: "d", Gid: 200, Mode: ModeParty, PartyMembers: bGids},
		{Division: "d", Gid: 300, Mode: ModeParty, PartyMembers: cGids},
		{Division: "d", Gid: 400, Mode: ModeParty, PartyMembers: dGids},
	}
	all := append(append(append(a, b...), c...), d...)
	plans := FieldBucket(ModeParty, RuleScore, apps, resolverOf(all...), heads)
	if len(plans) != 2 {
		t.Fatalf("plans = %d, want two matches", len(plans))
	}
	pairs := map[[2]uint32]bool{}
	for _, plan := range plans {
		if plan.Size != SizeSmall {
			t.Fatalf("plan size %d, want the small world", plan.Size)
		}
		pairs[[2]uint32{plan.Sides[0][0].Gid, plan.Sides[1][0].Gid}] = true
	}
	if !pairs[[2]uint32{300, 200}] || !pairs[[2]uint32{100, 400}] {
		t.Fatalf("pairs = %v, want 300 v 200 and 100 v 400", pairs)
	}
}

/*
================
TestGuildsTakeTheMediumWorldPastSixteen
================
*/
func TestGuildsTakeTheMediumWorldPastSixteen(t *testing.T) {
	a, aGids := roster(100, 9, 70)
	b, bGids := roster(200, 9, 70)
	small, _ := roster(300, 8, 70)
	smallGids := []uint32{300, 301, 302, 303, 304, 305, 306, 307}
	big := FieldBucket(ModeGuild, RuleScore, []Entry{
		{Division: "d", Gid: 100, GuildID: 1, GuildEntrants: aGids},
		{Division: "d", Gid: 200, GuildID: 2, GuildEntrants: bGids},
	}, resolverOf(append(a, b...)...), heads)
	if len(big) != 1 || big[0].Size != SizeMedium {
		t.Fatalf("9 v 9: %+v, want the size-16 world", big)
	}
	few := FieldBucket(ModeGuild, RuleScore, []Entry{
		{Division: "d", Gid: 100, GuildID: 1, GuildEntrants: aGids[:8]},
		{Division: "d", Gid: 300, GuildID: 3, GuildEntrants: smallGids},
	}, resolverOf(append(a, small...)...), heads)
	if len(few) != 1 || few[0].Size != SizeSmall {
		t.Fatalf("8 v 8: %+v, want the size-8 world", few)
	}
}

/*
================
jobEntries

n Hunters and m Thieves at one level.
================
*/
func jobEntries(hunters, thieves, level int) []Entry {
	var out []Entry
	for index := 0; index < hunters+thieves; index++ {
		out = append(out, Entry{Division: "d", CharacterID: int64(index + 1), Gid: uint32(index + 1),
			Mode: ModeJob, Level: level, JobSuit: true, JobThief: index >= hunters})
	}
	return out
}

/*
================
TestJobHalvesTheSideSize
================
*/
func TestJobHalvesTheSideSize(t *testing.T) {
	plans := FieldBucket(ModeJob, RuleScore, jobEntries(40, 20, 70), noResolve, heads)
	// 40 v 20: 16 a side (medium), then 4 v 4 (small) from the 24 v 4 left.
	if len(plans) != 2 {
		t.Fatalf("plans = %d, want 2", len(plans))
	}
	if plans[0].Size != SizeMedium || len(plans[0].Sides[0]) != 16 {
		t.Fatalf("first = size %d, %d a side; want 16 a side on the size-16 world", plans[0].Size, len(plans[0].Sides[0]))
	}
	if plans[1].Size != SizeSmall || len(plans[1].Sides[0]) != 4 {
		t.Fatalf("second = size %d, %d a side; want 4 a side", plans[1].Size, len(plans[1].Sides[0]))
	}
	for _, fighter := range plans[0].Sides[1] {
		if fighter.CharacterID <= 40 {
			t.Fatal("heads keeps the Hunters on side 0 and the Thieves on side 1")
		}
	}
	large := FieldBucket(ModeJob, RuleScore, jobEntries(32, 32, 70), noResolve, heads)
	if len(large) != 1 || large[0].Size != SizeLarge {
		t.Fatalf("32 v 32: %+v, want the size-32 world", large)
	}
}

/*
================
TestJobTwoASideOnlyAtLowLevels
================
*/
func TestJobTwoASideOnlyAtLowLevels(t *testing.T) {
	if plans := FieldBucket(ModeJob, RuleScore, jobEntries(3, 2, 60), noResolve, heads); len(plans) != 0 {
		t.Fatalf("2 v 2 at level 60: %d plans, want none", len(plans))
	}
	if plans := FieldBucket(ModeJob, RuleScore, jobEntries(3, 2, 45), noResolve, heads); len(plans) != 1 {
		t.Fatalf("2 v 2 at level 45: %d plans, want one", len(plans))
	}
}

/*
================
TestJobSeatsNoFighterWithoutABand

The shard manager's job matcher seats no Hunter or Thief whose level
has no band and answers them 5 instead of 6: a level-15 Hunter beside
one level-40 Hunter leaves the Hunters one short of two a side, so no
match stands, and only the bandless fighter hears 5.
================
*/
func TestJobSeatsNoFighterWithoutABand(t *testing.T) {
	entries := jobEntries(2, 2, 40)
	entries[1].Level = 15
	if plans := FieldBucket(ModeJob, RuleScore, entries, noResolve, heads); len(plans) != 0 {
		t.Fatalf("plans = %+v, want none: the bandless Hunter has no seat", plans)
	}
	for index, entry := range entries {
		want := RefuseGameCancelled
		if index == 1 {
			want = RefuseLevel
		}
		if got := CancelCode(entry); got != want {
			t.Fatalf("entry %d (level %d): code %d, want %d", index, entry.Level, got, want)
		}
	}
	random := entries[1]
	random.Mode = ModeRandom
	if CancelCode(random) != RefuseGameCancelled {
		t.Fatal("only the job matcher answers a bandless fighter 5")
	}
}

func TestBattleArenaUsesEvenTail(t *testing.T) {
	for n := randomMatchFighters + 2; n <= 3*randomMatchFighters; n++ {
		rows := entries(ModeRandom, n, 70)
		plans := FieldBucket(ModeRandom, RuleScore, rows, noResolve, heads)
		if got := len(Unmatched(rows, plans)); got != n%2 {
			t.Fatalf("%d: left out %d", n, got)
		}
		for _, plan := range plans {
			if len(plan.Sides[0]) != len(plan.Sides[1]) || len(plan.Sides[0]) < randomMinimumFighters/2 {
				t.Fatal(plan)
			}
		}
	}
}

/*
================
TestJobRecruitmentCountsSides

Four high-level Hunters and three Thieves need another Thief, even with a fifth Hunter.
================
*/
func TestJobRecruitmentCountsSides(t *testing.T) {
	escort := Entry{Level: 90, Mode: ModeJob}
	thief := Entry{Level: 90, Mode: ModeJob, JobThief: true}
	invalid := Entry{Level: 1, Mode: ModeJob, JobThief: true}
	rows := []Entry{escort, escort, escort, escort, escort, thief, thief, thief, invalid}
	got := jobRecruitment(rows)
	if got.Goal != 8 || got.Hunters != 5 || got.Thieves != 3 || got.Missing != 1 {
		t.Fatal(got)
	}
	if jobRecruitment(append(rows, thief)).Missing != 0 {
		t.Fatal("did not fill")
	}
}
