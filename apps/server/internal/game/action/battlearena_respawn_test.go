/*
===========================================================================

battlearena_respawn_test.go - tests for when a Score match's rule ticks

The reference server runs a Score arena's own tick (the spots' due
respawns and the paced team score) only from the begin to the verdict:
a respawn due in the countdown waits for the begin, and one still queued
at the verdict never comes before the close.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/battlearena"
)

// arenaRespawnStepMs is how far past a queued respawn's due time the
// tests tick.
const arenaRespawnStepMs int64 = 1000

/*
================
newArenaCountdownMatch

A Score match of four, just armed: its countdown is running.
================
*/
func newArenaCountdownMatch(t *testing.T) (*battleArenaMatch, *Runtime, *fakeClock, *arenaPushes) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	if match.flag != nil || len(match.spawns) == 0 {
		t.Fatal("fixture: the match is not a Score match with monster spots")
	}
	return match, rt, clock, pushes
}

/*
================
arenaQueueRespawn

Owes the match's first spot a respawn due at atMs, as a spot monster's
kill does.
================
*/
func arenaQueueRespawn(match *battleArenaMatch, atMs int64) {
	match.mu.Lock()
	match.respawns = append(match.respawns, battleArenaRespawn{spot: 0, atMs: atMs})
	match.mu.Unlock()
}

/*
================
arenaQueuedRespawns
================
*/
func arenaQueuedRespawns(match *battleArenaMatch) int {
	match.mu.Lock()
	defer match.mu.Unlock()
	return len(match.respawns)
}

/*
================
TestArenaScoreRespawnWaitsForTheBegin

A respawn that falls due in the countdown is not raised until the
match begins, and the paced team score is not sent before the begin
either; on the rule pacer's first firing after the begin both run.
================
*/
func TestArenaScoreRespawnWaitsForTheBegin(t *testing.T) {
	match, rt, clock, pushes := newArenaCountdownMatch(t)
	nowMs := clock.NowMs()
	arenaQueueRespawn(match, nowMs+arenaRespawnStepMs)
	match.mu.Lock()
	match.scoresDirty = true
	name := match.participants[match.order[0]].fighter.Name
	match.mu.Unlock()

	clock.now = clock.now.Add(time.Duration(2*arenaRespawnStepMs) * time.Millisecond)
	if clock.NowMs() >= match.beginMs {
		t.Fatal("fixture: the step left the countdown")
	}
	rt.advanceBattleArenaMatches(clock.NowMs())
	if got := arenaQueuedRespawns(match); got != 1 {
		t.Fatalf("respawns queued in the countdown = %d, want 1 (the respawn ran before the begin)", got)
	}
	if pushes.has(name, 0xFF, 0x41) {
		t.Fatal("the paced team score was sent in the countdown")
	}

	clock.now = time.UnixMilli(match.beginMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	arenaRuleFiring(rt, clock, match)
	if got := arenaQueuedRespawns(match); got != 0 {
		t.Fatalf("respawns queued after the begin = %d, want 0", got)
	}
	if !pushes.has(name, 0xFF, 0x41) {
		t.Fatal("the paced team score was not sent on the first firing")
	}
}

/*
================
TestArenaScoreRespawnStopsAtTheVerdict

A respawn still owed at the verdict is not raised between the verdict
and the close, even once it falls due.
================
*/
func TestArenaScoreRespawnStopsAtTheVerdict(t *testing.T) {
	match, rt, clock, _ := newArenaCountdownMatch(t)
	clock.now = time.UnixMilli(match.endsMs)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if !match.verdictGiven() {
		t.Fatal("fixture: the clock gave no verdict")
	}
	arenaQueueRespawn(match, clock.NowMs()+arenaRespawnStepMs)

	clock.now = time.UnixMilli(match.closeMs - 1)
	rt.advanceBattleArenaMatches(clock.NowMs())
	if got := arenaQueuedRespawns(match); got != 1 {
		t.Fatalf("respawns queued before the close = %d, want 1 (the respawn ran after the verdict)", got)
	}
}
