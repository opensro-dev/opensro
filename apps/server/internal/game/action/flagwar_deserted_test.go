/*
===========================================================================
flagwar_deserted_test.go - a match whose last player left
===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
aloneWithAI

One player in a running AI match, with their team's flag flying.
================
*/
func aloneWithAI(t *testing.T) (*flagWarMatchRuntime, *flagWarMatch, *enterworld.Character) {
	t.Helper()
	player := flagWarPlayer(11, "Alice", 80)
	rig, match := playersWithAI(t, player)
	return rig, match, player
}

/*
================
playersWithAI

A running AI match, with the first player's flag flying.
================
*/
func playersWithAI(t *testing.T, players ...*enterworld.Character) (*flagWarMatchRuntime, *flagWarMatch) {
	t.Helper()
	rig := newFlagWarMatchRuntime(t, players...)
	rig.rt.FlagWar.AI = true
	rig.rt.FlagWar.MinPlayers = 1
	rig.rt.FlagWarActors = flagWarTestRoster{rig.rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)}
	match := rig.startMatch(t, players...)
	match.poles[1] = true
	match.nextAI = match.endsMs + 1 // The AI's own play is not under test.
	return rig, match
}

/*
================
TestFlagWarDesertedMatchEndsWithoutAWinner
================
*/
func TestFlagWarDesertedMatchEndsWithoutAWinner(t *testing.T) {
	rig, match, player := aloneWithAI(t)
	rt := rig.rt
	left := match.startMs + 60_000
	rt.advanceFlagWarMatches(left - 1)
	rt.characterAdmissions.Delete(simulation.WorldKey(testDivision, player.Name))
	rt.advanceFlagWarMatches(left)
	rt.advanceFlagWarMatches(left + flagWarDesertedGraceMs - 1)
	if match.closeMs != 0 {
		t.Fatal("the match ended inside the grace")
	}
	rt.advanceFlagWarMatches(left + flagWarDesertedGraceMs)
	if match.closeMs == 0 || match.winner != -1 {
		t.Fatalf("close at %d, winner %d: want an end without a winner", match.closeMs, match.winner)
	}
	if n := flagWarTrophies(player); n != 0 {
		t.Fatalf("logging off with the flag up paid %d trophies", n)
	}
}

/*
================
TestFlagWarReturnInsideTheGraceKeepsTheMatch
================
*/
func TestFlagWarReturnInsideTheGraceKeepsTheMatch(t *testing.T) {
	rig, match, player := aloneWithAI(t)
	rt := rig.rt
	key := simulation.WorldKey(testDivision, player.Name)
	admission, _ := rt.characterAdmissions.LoadAndDelete(key)
	rt.advanceFlagWarMatches(match.startMs + 1)
	rt.characterAdmissions.Store(key, admission)
	rt.advanceFlagWarMatches(match.startMs + flagWarDesertedGraceMs)
	rt.characterAdmissions.Delete(key)
	rt.advanceFlagWarMatches(match.startMs + 2*flagWarDesertedGraceMs)
	if match.closeMs != 0 {
		t.Fatal("the second absence inherited the first one's time")
	}
}

/*
================
TestFlagWarWithoutAIKeepsTheNativeClock
================
*/
func TestFlagWarWithoutAIKeepsTheNativeClock(t *testing.T) {
	rig, match, player := aloneWithAI(t)
	match.bots = nil
	rig.rt.characterAdmissions.Delete(simulation.WorldKey(testDivision, player.Name))
	rig.rt.advanceFlagWarMatches(match.startMs + 1)
	rig.rt.advanceFlagWarMatches(match.startMs + 2*flagWarDesertedGraceMs)
	if match.closeMs != 0 {
		t.Fatal("a match without AI players ended early")
	}
}

/*
================
TestFlagWarWinnerAtTheDeadline

The last second decides like the grace does: logging off just before it
leaves nobody to win, one player who stayed or came back still wins.
================
*/
func TestFlagWarWinnerAtTheDeadline(t *testing.T) {
	for name, row := range map[string]struct {
		returns, mate bool
		winner        int
	}{
		"nobody is left":       {winner: -1},
		"the player came back": {returns: true, winner: 0},
		"another one stayed":   {mate: true, winner: 0},
	} {
		t.Run(name, func(t *testing.T) {
			players := []*enterworld.Character{flagWarPlayer(11, "Alice", 80)}
			if row.mate {
				players = append(players, flagWarPlayer(12, "Bravo", 80))
			}
			rig, match := playersWithAI(t, players...)
			rt := rig.rt
			key := simulation.WorldKey(testDivision, "Alice")
			admission, _ := rt.characterAdmissions.LoadAndDelete(key)
			rt.advanceFlagWarMatches(match.endsMs - 1)
			if row.returns {
				rt.characterAdmissions.Store(key, admission)
			}
			rt.advanceFlagWarMatches(match.endsMs)
			if match.closeMs == 0 || match.winner != row.winner {
				t.Fatalf("close at %d, winner %d, want %d", match.closeMs, match.winner, row.winner)
			}
		})
	}
}
