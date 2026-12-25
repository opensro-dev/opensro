/*
===========================================================================

match_honor_test.go - the Styria Clash and Battle Arena match honor

===========================================================================
*/
package action

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/battlearena"
)

// matchHonorPrices are the spec's proposed starting prices.
var matchHonorPrices = map[string]int64{
	styriaHonorWin: 6, styriaHonorDraw: 4, styriaHonorLoss: 3,
	battleArenaHonorFinish: 2, battleArenaHonorWinner: 3,
}

/*
================
honorPaid

The points one character earned from one source, and how many awards.
================
*/
func honorPaid(awards *fakeHonorAwards, characterID int64, source string) (points int64, count int) {
	for _, a := range awards.awards {
		if a.CharacterID == characterID && a.Source == source {
			points += a.Points
			count++
		}
	}
	return points, count
}

/*
================
TestStyriaHonorPaysContributorsByResult

Two Hunters against two Thieves. The first Hunter and the first Thief
trade hits; the second Thief heals the first while he is in combat; the
second Hunter heals only after the 10 s window. The Hunters win on a
kill, and the first Thief falls out of the match before the clock. At
the verdict: the first Hunter earns the win, both Thieves the loss (the
fallen one too), the late healer nothing, and nobody twice.
================
*/
func TestStyriaHonorPaysContributorsByResult(t *testing.T) {
	hunter := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	lateHealer := styriaTestCharacter(2, "LateHealer", domain.JobHunter)
	thief := styriaTestCharacter(3, "Thief", domain.JobThief)
	healer := styriaTestCharacter(4, "Healer", domain.JobThief)
	rt, clock := newStyriaRuntime(t, hunter, lateHealer, thief, healer)
	awards := &fakeHonorAwards{rewards: matchHonorPrices}
	rt.HonorAwards = awards
	match := styriaStartApplied(t, rt, clock, hunter, lateHealer, thief, healer)

	now := clock.NowMs()
	rt.noteMatchHit(testDivision, hunter, thief, now)
	rt.noteMatchHit(testDivision, thief, hunter, now)
	rt.noteMatchSupport(testDivision, healer, thief, now+matchHonorCombatWindowMs)
	rt.noteMatchSupport(testDivision, lateHealer, hunter, now+matchHonorCombatWindowMs+1)
	rt.styriaRecordDeath(testDivision, thief, hunter, now)
	match.mu.Lock()
	match.participants[thief.ID].entered = false
	match.mu.Unlock()

	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceStyriaMatches(clock.NowMs())
	rt.advanceStyriaMatches(clock.NowMs())

	// A process-local match number restarts at one on every release.
	if len(awards.awards) == 0 || awards.awards[0].Ref != fmt.Sprintf(styriaHonorRef, testDivision, match.startMs) {
		t.Fatal("Styria receipt must identify the match across server restarts")
	}
	want := map[int64]int64{hunter.ID: 6, thief.ID: 3, healer.ID: 3, lateHealer.ID: 0}
	for id, points := range want {
		got, count := honorPaid(awards, id, honor.SourceStyria)
		if got != points || count > 1 {
			t.Fatalf("character %d earned %d in %d awards, want %d once", id, got, count, points)
		}
	}
}

/*
================
TestMatchTallyWithoutTheHonorEngine

Without the honor engine (SRO_ACTIVITY_HONOR off) a Styria Clash still
knows who fought, because its scrolls ask; the clock then pays no honor.
Hits before the match count for nothing.
================
*/
func TestMatchTallyWithoutTheHonorEngine(t *testing.T) {
	hunter := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	thief := styriaTestCharacter(2, "Thief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, hunter, thief)
	rt.noteMatchHit(testDivision, hunter, thief, clock.NowMs())

	match := styriaStartApplied(t, rt, clock, hunter, thief)
	if len(match.honor.contributed) != 0 {
		t.Fatalf("a hit before the match counted: %v", match.honor.contributed)
	}
	rt.noteMatchHit(testDivision, hunter, thief, clock.NowMs())
	if !match.honor.contributed[hunter.ID] || match.honor.contributed[thief.ID] {
		t.Fatalf("the tally names the wrong fighters: %v", match.honor.contributed)
	}
	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceStyriaMatches(clock.NowMs())
}

/*
================
TestBattleArenaHonorPaysFinishAndWin

Four fighters. One fighter on each side lands a hit; a third scores a
monster kill for side B; the fourth does nothing. Side B wins on the
clock: its contributors earn finish plus win, side A's hitter the
finish only, the idle fighter nothing.
================
*/
func TestBattleArenaHonorPaysFinishAndWin(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	awards := &fakeHonorAwards{rewards: matchHonorPrices}
	rt.HonorAwards = awards
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	clock.now = clock.now.Add(time.Duration(battlearena.StartCountdownMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())

	var sides [2][]*enterworld.Character
	for _, c := range fighters {
		side := match.participants[c.ID].side
		sides[side] = append(sides[side], c)
	}
	a, idle, b, scorer := sides[0][0], sides[0][1], sides[1][0], sides[1][1]
	rt.noteMatchHit(testDivision, a, b, clock.NowMs())
	rt.noteMatchHit(testDivision, b, a, clock.NowMs())
	match.mu.Lock()
	match.creditLocked(scorer.ID, battlearena.PointsPlayerKill, clock.NowMs())
	match.mu.Unlock()

	clock.now = clock.now.Add(time.Duration(battlearena.PlayMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	rt.advanceBattleArenaMatches(clock.NowMs())
	if match.outcome != battlearena.OutcomeSideB {
		t.Fatalf("outcome = %d, want side B", match.outcome)
	}
	want := map[int64]int64{a.ID: 2, idle.ID: 0, b.ID: 5, scorer.ID: 5}
	for id, points := range want {
		got, count := honorPaid(awards, id, honor.SourceBattleArena)
		if got != points || count > 1 {
			t.Fatalf("fighter %d earned %d in %d awards, want %d once", id, got, count, points)
		}
	}
}

/*
================
TestFlagWarHonorPaysCapturesAndFightsOutsideBase

Team 1's Bravo steals the centre flag and scores it home: a capture.
Team 0's Alpha hits Delta from the open field; Charly hits Delta from
team 0's own spawn. At the end Bravo and Alpha earn the ctf award,
Charly (in base) and Delta (hit, never contributing) nothing.
================
*/
func TestFlagWarHonorPaysCapturesAndFightsOutsideBase(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 30), flagWarPlayer(12, "Bravo", 40),
		flagWarPlayer(13, "Charly", 50), flagWarPlayer(14, "Delta", 60),
	}
	alpha, bravo, charly, delta := players[0], players[1], players[2], players[3]
	rig := newFlagWarMatchRuntime(t, players...)
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceCTF: 5}}
	rig.rt.HonorAwards = awards
	match := rig.startMatch(t, players...)
	rig.clock.now = time.UnixMilli(match.startMs)

	rig.movePlayer(alpha, flagWarPoleSpawns[0])
	rig.movePlayer(charly, flagWarTeamSpawns[0])
	rig.rt.advanceFlagWarMatches(match.startMs + 1)
	rig.rt.noteMatchHit(testDivision, alpha, delta, match.startMs+1)
	rig.rt.noteMatchHit(testDivision, charly, delta, match.startMs+1)

	rig.movePlayer(bravo, flagWarPoleSpawns[0])
	rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0))
	rig.rt.advanceFlagWarMatches(match.startMs + 6000)
	rig.movePlayer(bravo, flagWarPoleSpawns[2])
	rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0+2))
	rig.rt.advanceFlagWarMatches(match.startMs + 12000)
	if !match.poles[2] {
		t.Fatal("Bravo's capture did not land")
	}

	rig.rt.advanceFlagWarMatches(match.endsMs)
	rig.rt.advanceFlagWarMatches(match.endsMs + 1)
	want := map[int64]int64{alpha.ID: 5, bravo.ID: 5, charly.ID: 0, delta.ID: 0}
	for id, points := range want {
		got, count := honorPaid(awards, id, honor.SourceCTF)
		if got != points || count > 1 {
			t.Fatalf("player %d earned %d in %d awards, want %d once", id, got, count, points)
		}
	}
}

/*
================
TestFlagWarHonorHighBracketPaysTheHighKey

Owner 2026-12-16: a Capture the Flag match in a bracket that opens at
level 80 or above pays ctf-high beside ctf; a lower bracket pays ctf
alone.
================
*/
func TestFlagWarHonorHighBracketPaysTheHighKey(t *testing.T) {
	for bracket, want := range map[int][]string{
		0:                           {honor.SourceCTF},
		flagWarHonorHighBracket - 1: {honor.SourceCTF},
		flagWarHonorHighBracket:     {honor.SourceCTF, HonorKeyCTFHigh},
		6:                           {honor.SourceCTF, HonorKeyCTFHigh},
	} {
		match := &flagWarMatch{
			order:        []int64{1, 2},
			participants: map[int64]*flagWarParticipant{1: {}, 2: {}},
			honor:        matchContribution{contributed: map[int64]bool{1: true}},
			bracket:      bracket,
		}
		dues := match.flagWarHonorDuesLocked()
		if len(dues) != 1 || dues[0].characterID != 1 || strings.Join(dues[0].keys, ",") != strings.Join(want, ",") {
			t.Fatalf("bracket %d: dues %+v, want one due for 1 with %v", bracket, dues, want)
		}
	}
}
