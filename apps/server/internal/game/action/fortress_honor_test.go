/*
===========================================================================

fortress_honor_test.go - a fortress war's honor goes to its qualified
entrants (wave 1, port-only, custom)

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/fortress"
)

const (
	// honorTestParticipantPoints and honorTestHolderPoints are the
	// fixture's SRO_ACTIVITY_HONOR_REWARDS prices.
	honorTestParticipantPoints = 8
	honorTestHolderPoints      = 20
	// honorTestLevel is the lowest level that earns.
	honorTestLevel = int64(80)
)

/*
================
fortressHonorFixture

The reward fixture at war, with the honor tally on and priced: the
holder's member and an outsider stand inside at level 80, and so does
an idle member of the holder guild who never fights.
================
*/
func fortressHonorFixture(t *testing.T, rewards map[string]int64) (*Runtime, *fakeHonorAwards, honorFixtureCast, uint32, *fakeClock) {
	t.Helper()
	rt, master, member, jangan, clock, _ := rewardFixture(t)
	idle := seatAtTheStone(t, rt, master, 9103, "Idle", rewardHolderGuild)
	outsider := rt.findCharacter(testDivision, "Outsider")
	if outsider == nil {
		t.Fatal("the fixture has no outsider")
	}
	for _, c := range []*enterworld.Character{member, outsider, idle} {
		level := honorTestLevel
		c.Level = &level
	}
	awards := &fakeHonorAwards{rewards: rewards}
	rt.HonorAwards = awards
	rt.FortressWarHonor = true
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	return rt, awards, honorFixtureCast{master: master, member: member, outsider: outsider, idle: idle}, jangan, clock
}

/*
================
honorFixtureCast
================
*/
type honorFixtureCast struct {
	master, member, outsider, idle *enterworld.Character
}

/*
================
sampleMinutes

Runs the presence sample once a minute for the given minutes.
================
*/
func sampleMinutes(rt *Runtime, clock *fakeClock, minutes int) {
	for i := 0; i < minutes; i++ {
		rt.advanceFortressHonor(clock.NowMs())
		clock.Advance(fortressHonorSampleMs * time.Millisecond)
	}
}

/*
================
honorBySource

The fake's awards for one character, summed by source.
================
*/
func honorBySource(awards *fakeHonorAwards, characterID int64) map[string]int64 {
	out := map[string]int64{}
	for _, a := range awards.awards {
		if a.CharacterID == characterID {
			out[a.Source] += a.Points
		}
	}
	return out
}

/*
================
TestWarEndEarnsHonorForQualifiedEntrants

Ten minutes inside with a kill: the holder's member earns the
participant and the holder award, the outsider the participant award
alone. The idle member (no kill, assist or hit) and the master who
stayed outside earn nothing.
================
*/
func TestWarEndEarnsHonorForQualifiedEntrants(t *testing.T) {
	rt, awards, cast, jangan, clock := fortressHonorFixture(t, map[string]int64{
		honor.SourceFortressParticipant: honorTestParticipantPoints,
		honor.SourceFortressHolder:      honorTestHolderPoints,
	})
	sampleMinutes(rt, clock, 10)
	rt.creditFortressBattle(testDivision, jangan, cast.member, true, clock.NowMs())
	rt.creditFortressBattle(testDivision, jangan, cast.outsider, true, clock.NowMs())
	rt.creditFortressBattle(testDivision, jangan, cast.master, true, clock.NowMs())
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)

	member := honorBySource(awards, cast.member.ID)
	if member[honor.SourceFortressParticipant] != honorTestParticipantPoints || member[honor.SourceFortressHolder] != honorTestHolderPoints {
		t.Fatalf("the holder's member earned %v, want participant and holder", member)
	}
	outsider := honorBySource(awards, cast.outsider.ID)
	if outsider[honor.SourceFortressParticipant] != honorTestParticipantPoints || outsider[honor.SourceFortressHolder] != 0 {
		t.Fatalf("the outsider earned %v, want the participant award alone", outsider)
	}
	if got := honorBySource(awards, cast.idle.ID); len(got) != 0 {
		t.Fatalf("the idle member earned %v, want nothing", got)
	}
	if got := honorBySource(awards, cast.master.ID); len(got) != 0 {
		t.Fatalf("the master outside the fortress earned %v, want nothing", got)
	}
}

/*
================
TestWarEndRefusesShortStaysAndLowLevels

Nine minutes inside, or level 79, earns nothing even with a kill.
================
*/
func TestWarEndRefusesShortStaysAndLowLevels(t *testing.T) {
	for _, tc := range []struct {
		name    string
		minutes int
		level   int64
	}{
		{"nine minutes", 9, honorTestLevel},
		{"level 79", 10, honorTestLevel - 1},
	} {
		rt, awards, cast, jangan, clock := fortressHonorFixture(t, map[string]int64{
			honor.SourceFortressParticipant: honorTestParticipantPoints,
		})
		level := tc.level
		cast.member.Level = &level
		sampleMinutes(rt, clock, tc.minutes)
		rt.creditFortressBattle(testDivision, jangan, cast.member, true, clock.NowMs())
		rt.FortressWarChanged(testDivision, clock.NowMs(), false)
		if got := honorBySource(awards, cast.member.ID); len(got) != 0 {
			t.Fatalf("%s earned %v, want nothing", tc.name, got)
		}
	}
}

/*
================
TestWarEndHonorNeedsTheSwitchAndAPrice

The switch off tallies nothing; unpriced sources pay nothing.
================
*/
func TestWarEndHonorNeedsTheSwitchAndAPrice(t *testing.T) {
	for _, tc := range []struct {
		name    string
		on      bool
		rewards map[string]int64
	}{
		{"switch off", false, map[string]int64{honor.SourceFortressParticipant: honorTestParticipantPoints}},
		{"unpriced", true, nil},
	} {
		rt, awards, cast, jangan, clock := fortressHonorFixture(t, tc.rewards)
		rt.FortressWarHonor = tc.on
		sampleMinutes(rt, clock, 10)
		rt.creditFortressBattle(testDivision, jangan, cast.member, true, clock.NowMs())
		rt.FortressWarChanged(testDivision, clock.NowMs(), false)
		if len(awards.awards) != 0 {
			t.Fatalf("%s: awarded %+v, want nothing", tc.name, awards.awards)
		}
	}
}

/*
================
TestStructureHitCountsAsFighting

A hit on a fortress structure during the war marks the hitter as one
who fought; with the switch off it marks nothing.
================
*/
func TestStructureHitCountsAsFighting(t *testing.T) {
	for _, on := range []bool{true, false} {
		rt, c, now := openStone(t)
		rt.FortressWarHonor = on
		rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
		stone, _ := rt.Monsters.Get(testDivision, standingStone(t, rt))
		rt.noteFortressStructureHit(testDivision, c, stone, now)
		war := rt.fortressHonor.take(fortressHonorKey{testDivision, janganID(t, rt)})
		fought := war != nil && war.entrants[c.ID] != nil && war.entrants[c.ID].contributed
		if fought != on {
			t.Fatalf("switch %t: the hitter fought = %t", on, fought)
		}
	}
}

/*
================
queuedFortressWins

The characters the war end queued a Fortress War win for.
================
*/
func queuedFortressWins(rt *Runtime) map[int64]bool {
	wins := map[int64]bool{}
	for _, batch := range rt.takeAchievementBatches() {
		for _, event := range batch.events {
			if event.Kind == achievement.KindWinFortress {
				wins[batch.characterID] = true
			}
		}
	}
	return wins
}

/*
================
TestWarEndWinNeedsTheHonorTest

The Fortress War win goes to the holder's side as the honor does: the
fighting member wins; the idle member standing inside, the outsider
and the master outside do not. A short stay wins nothing.
================
*/
func TestWarEndWinNeedsTheHonorTest(t *testing.T) {
	rt, _, cast, jangan, clock := fortressHonorFixture(t, nil)
	sampleMinutes(rt, clock, 10)
	rt.creditFortressBattle(testDivision, jangan, cast.member, true, clock.NowMs())
	rt.creditFortressBattle(testDivision, jangan, cast.outsider, true, clock.NowMs())
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)
	wins := queuedFortressWins(rt)
	if !wins[cast.member.ID] || wins[cast.idle.ID] || wins[cast.outsider.ID] || wins[cast.master.ID] {
		t.Fatalf("wins %v, want the fighting holder member alone", wins)
	}

	short, _, shortCast, shortJangan, shortClock := fortressHonorFixture(t, nil)
	sampleMinutes(short, shortClock, 9)
	short.creditFortressBattle(testDivision, shortJangan, shortCast.member, true, shortClock.NowMs())
	short.FortressWarChanged(testDivision, shortClock.NowMs(), false)
	if wins := queuedFortressWins(short); len(wins) != 0 {
		t.Fatalf("nine minutes inside won %v, want nothing", wins)
	}
}
