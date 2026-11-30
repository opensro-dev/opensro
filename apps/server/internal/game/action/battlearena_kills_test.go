/*
===========================================================================

battlearena_kills_test.go - Battle Arena kills and who hears the match

The reference server's arena attack check refuses every attack in a
match's layer before the begin and from the verdict on; its kill
handlers have no begin test and find the match by the victim's world,
not by the victim's seat; its sends go to every fighter the match
fielded, wherever they stand, and its result only to those still in
the layer.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
arenaKillsSides

A fresh Score or Flag match still in its countdown and its first
fighter of each side, both standing between the gates.
================
*/
func arenaKillsSides(t *testing.T, rule int) (*Runtime, *fakeClock, *arenaPushes, *battleArenaMatch, *enterworld.Character, *enterworld.Character) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	if rule == battlearena.RuleFlag {
		rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	} else {
		rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	}
	match := onlyArenaMatch(t, rt)
	var a, b *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && a == nil {
			a = c
		}
		if match.participants[c.ID].side == 1 && b == nil {
			b = c
		}
	}
	middle := arenaE2EMiddle(match)
	arenaStandAt(rt, a, middle)
	arenaStandAt(rt, b, middle)
	return rt, clock, pushes, match, a, b
}

/*
================
TestArenaAttackRefusedOutOfPlay

No attack lands in a match's layer during the countdown (up to and
including the begin instant: the reference server's test is strictly
later than the start plus 15 s) or from the verdict on (0x3006); in
between, opponents attack each other.
================
*/
func TestArenaAttackRefusedOutOfPlay(t *testing.T) {
	rt, clock, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	if code := rt.playerAttackTargetRefusal(testDivision, a, b, clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("an attack in the countdown answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
	if code := rt.playerAttackTargetRefusal(testDivision, a, b, match.beginMs); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("an attack at the begin instant answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	if code := rt.playerAttackTargetRefusal(testDivision, a, b, clock.NowMs()); code != 0 {
		t.Fatalf("an attack in play was refused %#x", code)
	}
	arenaFlagTick(rt, clock, battlearena.PlayMs)
	if match.closeMs == 0 {
		t.Fatal("fixture: no verdict")
	}
	if code := rt.playerAttackTargetRefusal(testDivision, a, b, clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("an attack after the verdict answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
}

/*
================
TestArenaCountdownKillScores

The kill handlers have no begin test: a Score kill landed in the
countdown scores the killer's six points, and a Flag kill scores the
other side a kill.
================
*/
func TestArenaCountdownKillScores(t *testing.T) {
	rt, _, _, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	rt.battleArenaRecordDeath(testDivision, b, a)
	if match.begun || match.score[0] != battlearena.PointsPlayerKill {
		t.Fatalf("a countdown Score kill: begun %v score %v, want %d to side 0 before the begin",
			match.begun, match.score, battlearena.PointsPlayerKill)
	}

	rt, _, _, match, red, blue := arenaKillsSides(t, battlearena.RuleFlag)
	rt.battleArenaRecordDeath(testDivision, blue, red)
	if match.begun || match.flag.Kills != [2]int{1, 0} {
		t.Fatalf("a countdown Flag kill: begun %v kills %v, want one to red", match.begun, match.flag.Kills)
	}
}

/*
================
TestArenaFlagKillOfAnOutsiderSendsTheScore

A death in a Flag match's layer of someone on neither side books no
kill, but the kill handler still makes its score-send decision: the
match's first change goes out at once to every fighter.
================
*/
func TestArenaFlagKillOfAnOutsiderSendsTheScore(t *testing.T) {
	rt, clock, pushes, match, red, blue := arenaKillsSides(t, battlearena.RuleFlag)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	match.mu.Lock()
	match.participants[blue.ID].entered = false
	match.mu.Unlock()
	rt.battleArenaRecordDeath(testDivision, blue, red)
	if match.flag.Kills != [2]int{0, 0} {
		t.Fatalf("an outsider's death booked kills %v", match.flag.Kills)
	}
	if !pushes.has(red.Name, 0xFF, 0x88) {
		t.Fatal("an outsider's death sent no flag score")
	}
}

/*
================
TestArenaLeaverStillHearsTheScore

A fighter who left the match's layer stays on the match's list: the
team score still reaches them.
================
*/
func TestArenaLeaverStillHearsTheScore(t *testing.T) {
	rt, clock, pushes, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	var leaver *enterworld.Character
	for _, id := range match.order {
		if id != a.ID && id != b.ID {
			leaver = rt.findCharacter(testDivision, match.participants[id].fighter.Name)
			break
		}
	}
	match.mu.Lock()
	match.participants[leaver.ID].entered = false
	match.mu.Unlock()
	rt.battleArenaRecordDeath(testDivision, b, a)
	if !pushes.has(leaver.Name, 0xFF, 0x41) {
		t.Fatal("a fighter who left the layer did not hear the team score")
	}
}

/*
================
TestArenaVerdictSkipsTheLoggedOut

The verdict tells and pays only fighters still found in the match's
layer: one logged out at the verdict hears no result and is paid
nothing.
================
*/
func TestArenaVerdictSkipsTheLoggedOut(t *testing.T) {
	rt, clock, pushes, match, a, b := arenaKillsSides(t, battlearena.RuleScore)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs+1)
	rt.ForgetCharacterSession(testDivision, b.Name, uint64(b.ID))
	clock.now = clock.now.Add(time.Duration(battlearena.PlayMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if match.closeMs == 0 {
		t.Fatal("fixture: no verdict")
	}
	if !pushes.has(a.Name, 0x09) {
		t.Fatal("a fighter in the layer heard no result")
	}
	if pushes.has(b.Name, 0x09) {
		t.Fatal("a logged-out fighter was told and paid a result")
	}
}
