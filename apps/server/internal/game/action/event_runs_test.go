/*
===========================================================================

event_runs_test.go - one start and one end row per event run

Wave 1 slice 10: each Styria, Battle Arena, Capture the Flag and
Forgotten World run writes a start and an end row with its player
count, and only one of each.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
eventRunLog
================
*/
type eventRunLog struct{ runs []EventRun }

/*
================
capture
================
*/
func (log *eventRunLog) capture(rt *Runtime) {
	rt.RecordEventRun = func(run EventRun) { log.runs = append(log.runs, run) }
}

/*
================
want

The log holds exactly a start and an end row of the event, sharing a
ref, with these player counts and this result.
================
*/
func (log *eventRunLog) want(t *testing.T, event string, startPlayers, endPlayers int, result string) {
	t.Helper()
	if len(log.runs) != 2 {
		t.Fatalf("%s: %d run rows %+v, want a start and an end", event, len(log.runs), log.runs)
	}
	start, end := log.runs[0], log.runs[1]
	if start.Event != event || start.Phase != EventRunStart || start.Players != startPlayers || start.Result != "" {
		t.Fatalf("%s start row %+v, want %d players", event, start, startPlayers)
	}
	if end.Event != event || end.Phase != EventRunEnd || end.Players != endPlayers || end.Result != result {
		t.Fatalf("%s end row %+v, want %d players and %q", event, end, endPlayers, result)
	}
	if start.Ref == "" || start.Ref != end.Ref || start.Division != testDivision || end.Division != testDivision {
		t.Fatalf("%s rows %+v and %+v do not name one run", event, start, end)
	}
}

/*
================
TestStyriaRunWritesAStartAndAnEnd
================
*/
func TestStyriaRunWritesAStartAndAnEnd(t *testing.T) {
	hunter := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	thief := styriaTestCharacter(2, "Thief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, hunter, thief)
	var log eventRunLog
	log.capture(rt)
	match := styriaStartApplied(t, rt, clock, hunter, thief)

	for _, at := range []int64{match.endsMs, match.endsMs + 1, match.endsMs + styriaCloseAfterEndMs} {
		clock.now = time.UnixMilli(at)
		rt.advanceStyriaMatches(clock.NowMs())
	}
	log.want(t, EventRunStyria, 2, 2, eventRunResultDraw)
}

/*
================
TestBattleArenaRunWritesAStartAndAnEnd
================
*/
func TestBattleArenaRunWritesAStartAndAnEnd(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	var log eventRunLog
	log.capture(rt)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	armed := clock.now
	for _, ms := range []int64{nativeArenaBeginAfterArmMs, nativeArenaVerdictAfterArmMs, nativeArenaCloseAfterArmMs,
		nativeArenaCloseAfterArmMs, nativeArenaCloseAfterArmMs + 1} {
		clock.now = armed.Add(time.Duration(ms) * time.Millisecond)
		rt.advanceBattleArenaMatches(clock.NowMs())
	}
	log.want(t, EventRunBattleArena, 4, 4, eventRunResultDraw)
	if log.runs[0].Detail == "" || log.runs[1].Detail != log.runs[0].Detail {
		t.Fatalf("arena rows %+v lack the mode, rule and size", log.runs)
	}
}

/*
================
TestCaptureTheFlagRunWritesAStartAndAnEnd
================
*/
func TestCaptureTheFlagRunWritesAStartAndAnEnd(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 30), flagWarPlayer(12, "Bravo", 40),
		flagWarPlayer(13, "Charly", 50), flagWarPlayer(14, "Delta", 60),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	var log eventRunLog
	log.capture(rig.rt)
	match := rig.startMatch(t, players...)
	rig.rt.advanceFlagWarMatches(match.endsMs)
	rig.rt.advanceFlagWarMatches(match.endsMs + 1)
	log.want(t, EventRunCaptureTheFlag, 4, 4, eventRunResultDraw)
}

/*
================
TestForgottenWorldRunCountsEveryEntrant

The layer's first entry starts the run, a re-entry counts once, and the
layer's close ends it; a second close writes nothing.
================
*/
func TestForgottenWorldRunCountsEveryEntrant(t *testing.T) {
	rt, c, ref, _ := templeEntryFixture(t, 63)
	var log eventRunLog
	log.capture(rt)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	templeClick(rt, c, gate)
	if len(log.runs) != 1 {
		t.Fatalf("entry wrote %+v, want the start row", log.runs)
	}
	rt.noteTempleEntrant(testDivision, gate.layer, c.ID)
	rt.CloseInstanceWorld(testDivision, gate.layer)
	rt.CloseInstanceWorld(testDivision, gate.layer)
	log.want(t, EventRunForgottenWorld, 1, 1, eventRunResultClosed)
}
