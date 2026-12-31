/*
===========================================================================

handler_test.go - the Enraged Unique Hunt's lifecycle (§15)

Waves keep their own time; every slot draws a unique of its build, one
species may fill them all, each spawn its own; a spawn that finds no point retries every 30 s for 5 minutes and
then fails for good without touching the others; a lifetime runs from the
actual spawn; an expiry is silent and a death that landed first stays a
kill; the hunt ends once every unique is terminal; a cancellation and a
restart remove the living uniques and never spawn one again; divisions
and concurrent hunts never share a unique.

===========================================================================
*/
package enragedhunt

import (
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

/*
================
statuses
================
*/
func statuses(uniques []uniqueState) []string {
	out := make([]string, len(uniques))
	for i, u := range uniques {
		out[i] = u.Status
	}
	return out
}

/*
================
TestHuntWavesKeepTheirOwnTime

The first wave spawns at the start (one STR, one INT), the second 15
minutes later whatever the first is doing; each unique is of its pool's
build. The event announces none of them: the appearance is the world's
native notice (F37). Every spawn carries the lifetime and the teleport's
attempts (F41).
================
*/
func TestHuntWavesKeepTheirOwnTime(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	uniques := h.uniques(divisionA, instance)
	if len(uniques) != 4 {
		t.Fatalf("%d uniques, want 4", len(uniques))
	}
	for i, u := range uniques {
		wantBuild, wantWave := buildSTR, i/2
		if i%2 == 1 {
			wantBuild = buildINT
		}
		if u.Build != wantBuild || u.Wave != wantWave || !contains(testPool, u.Codename) {
			t.Fatalf("unique %d = %+v", i, u)
		}
	}
	if got := statuses(uniques); got[0] != stateActive || got[1] != stateActive || got[2] != stateScheduled || got[3] != stateScheduled {
		t.Fatalf("statuses after the first wave = %v", got)
	}
	if uniques[2].DueAtMs != uniques[0].DueAtMs+15*msPerMinute {
		t.Fatalf("second wave due %d, want first + 15 min", uniques[2].DueAtMs)
	}
	h.run(divisionA, t0+3*tickMs, t0+15*msPerMinute+2*tickMs)
	if got := statuses(h.uniques(divisionA, instance)); got[2] != stateActive || got[3] != stateActive {
		t.Fatalf("statuses after the second wave = %v", got)
	}
	if n := h.noticesWith(divisionA, "has appeared"); n != 0 {
		t.Fatalf("the event sent %d appearance notices of its own, want none", n)
	}
	for _, request := range h.world.requests {
		if request.LifetimeMs != 60*msPerMinute || request.ReturnAttempts != 3 || request.ReturnMs != 30000 {
			t.Fatalf("spawn request %+v", request)
		}
	}
}

/*
================
TestHuntWaveFieldsDistinctUniques

Owner, 2026-12-13: one wave never fields one unique twice. Both pools
name two uniques: each wave raises both, one as STR and the other as
INT, and the next wave may raise them again. The four spawns stay four
instances, each with its own key and point, every search reuses the
named spawn points, and a kill ends only its own unique.
================
*/
func TestHuntWaveFieldsDistinctUniques(t *testing.T) {
	params := huntParams()
	params.StrPool, params.IntPool = testPool[:2], testPool[:2]
	params.SpawnPoints = testPool[:3]
	h := newHarnessOf(t, 1, params)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+15*msPerMinute+2*tickMs)
	uniques := h.uniques(divisionA, instance)
	if len(uniques) != 4 {
		t.Fatalf("%d uniques, want 4", len(uniques))
	}
	keys, points, waves := map[string]bool{}, map[Placement]bool{}, map[int]map[string]bool{}
	for i, u := range uniques {
		key := Key(instance, u.Slot)
		if waves[u.Wave] == nil {
			waves[u.Wave] = map[string]bool{}
		}
		if waves[u.Wave][u.Codename] || u.Status != stateActive || keys[key] || points[u.At] {
			t.Fatalf("unique %d = %+v in %+v", i, u, uniques)
		}
		waves[u.Wave][u.Codename], keys[key], points[u.At] = true, true, true
	}
	if len(h.world.spawnPoints) != 3 || h.world.spawnPoints[2] != testPool[2] {
		t.Fatalf("the search reused the spawn points of %v", h.world.spawnPoints)
	}
	h.world.kill(divisionA, Key(instance, 0), t0+16*msPerMinute)
	h.run(divisionA, t0+16*msPerMinute+tickMs, t0+16*msPerMinute+2*tickMs)
	got := statuses(h.uniques(divisionA, instance))
	if got[0] != stateKilled || got[1] != stateActive || got[2] != stateActive || got[3] != stateActive {
		t.Fatalf("statuses after one kill = %v", got)
	}
}

/*
================
TestHuntSpawnFailureRetriesThenFailsAlone

No point for the STR uniques: each retries every 30 s through its 5
minute window, then fails for good. The INT uniques and the second
wave's schedule are untouched; a failure is never a kill.
================
*/
func TestHuntSpawnFailureRetriesThenFailsAlone(t *testing.T) {
	h := newHarness(t, 1)
	h.world.block(buildSTR, true)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+5*msPerMinute+3*tickMs)
	first := h.uniques(divisionA, instance)
	if first[0].Status != stateFailed || first[1].Status != stateActive {
		t.Fatalf("first wave = %v", statuses(first))
	}
	// One attempt on the first tick past the wave's time, then one every
	// 30 s while it still falls inside the 5 minute window.
	want := int(1 + (first[0].SearchUntilMs-(t0+tickMs))/(30*msPerSecond))
	if first[0].SearchUntilMs != first[0].DueAtMs+5*msPerMinute || first[0].Attempts != want || h.world.searchesOf(buildSTR) != want {
		t.Fatalf("%d attempts (%d searches), want %d", first[0].Attempts, h.world.searchesOf(buildSTR), want)
	}
	if first[0].EndedAtMs > first[0].SearchUntilMs {
		t.Fatalf("failed at %d, past its window's end %d", first[0].EndedAtMs, first[0].SearchUntilMs)
	}
	h.run(divisionA, t0+5*msPerMinute+4*tickMs, t0+21*msPerMinute)
	second := h.uniques(divisionA, instance)
	if second[2].Status != stateFailed || second[3].Status != stateActive || second[3].SpawnedAtMs > second[3].DueAtMs+2*tickMs {
		t.Fatalf("second wave = %+v", second[2:])
	}
	for _, u := range second {
		if u.Status == stateKilled {
			t.Fatal("a failed spawn counted as a kill")
		}
	}
}

/*
================
TestHuntLifetimeStartsAtTheActualSpawn

A unique that found its point two minutes late lives its full hour from
then, not from its wave's time.
================
*/
func TestHuntLifetimeStartsAtTheActualSpawn(t *testing.T) {
	h := newHarness(t, 1)
	h.world.block(buildSTR, true)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*msPerMinute)
	h.world.block(buildSTR, false)
	h.run(divisionA, t0+2*msPerMinute+tickMs, t0+3*msPerMinute)
	u := h.uniques(divisionA, instance)[0]
	if u.Status != stateActive || u.SpawnedAtMs < t0+2*msPerMinute || u.ExpiresAtMs != u.SpawnedAtMs+60*msPerMinute {
		t.Fatalf("late unique = %+v", u)
	}
	h.run(divisionA, t0+3*msPerMinute+tickMs, u.ExpiresAtMs-tickMs)
	if got := h.uniques(divisionA, instance)[0].Status; got != stateActive {
		t.Fatalf("the late unique is %s before its own hour ended", got)
	}
}

/*
================
TestHuntExpiryIsSilentAndEndsTheHunt

At their deadlines the uniques leave silently (removed, never killed),
with the expiry notice; the hunt runs until the last one is terminal.
================
*/
func TestHuntExpiryIsSilentAndEndsTheHunt(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+61*msPerMinute)
	if got := statuses(h.uniques(divisionA, instance)); got[0] != stateExpired || got[1] != stateExpired || got[2] != stateActive {
		t.Fatalf("statuses after the first wave's hour = %v", got)
	}
	if h.event(divisionA, instance).Status != domain.ServerEventRunning {
		t.Fatal("the hunt ended while a unique still stood")
	}
	h.run(divisionA, t0+61*msPerMinute+tickMs, t0+77*msPerMinute)
	for _, u := range h.uniques(divisionA, instance) {
		if u.Status != stateExpired {
			t.Fatalf("unique %d is %s, want expired", u.Slot, u.Status)
		}
	}
	if h.event(divisionA, instance).Status != domain.ServerEventFinished {
		t.Fatal("the hunt did not end once every unique was terminal")
	}
	if n := h.noticesWith(divisionA, "has disappeared"); n != 4 {
		t.Fatalf("%d expiry notices, want 4", n)
	}
	for _, u := range h.uniques(divisionA, instance) {
		if h.noticesWith(divisionA, u.Name+" has disappeared.") == 0 {
			t.Fatalf("missing expiry with a single build label for %q", u.Name)
		}
	}
	if len(h.world.removed) != 4 {
		t.Fatalf("%d silent removals, want 4", len(h.world.removed))
	}
}

/*
================
TestHuntDeathBeatsExpiry

A unique killed before its deadline is killed at its death's time; one
whose death lands between the deadline and the removal stays killed:
the removal refuses its corpse and no expiry is recorded.
================
*/
func TestHuntDeathBeatsExpiry(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	h.world.kill(divisionA, Key(instance, 0), t0+30*msPerMinute)
	h.world.mu.Lock()
	h.world.dieOnRemove[divisionA+"/"+Key(instance, 1)] = true
	h.world.mu.Unlock()
	h.run(divisionA, t0+3*tickMs, t0+61*msPerMinute)
	uniques := h.uniques(divisionA, instance)
	if uniques[0].Status != stateKilled || uniques[0].EndedAtMs != t0+30*msPerMinute {
		t.Fatalf("killed unique = %+v", uniques[0])
	}
	if uniques[1].Status != stateKilled {
		t.Fatalf("a death during the expiry became %s", uniques[1].Status)
	}
	if n := h.noticesWith(divisionA, "has disappeared"); n != 0 {
		t.Fatalf("%d expiry notices for killed uniques", n)
	}
}

/*
================
TestHuntKillBeforeTheSpawnSettles

A unique killed in the engine step between its spawn and the step that
settles it is a kill at its death's time: never a refused point, never
a second spawn.
================
*/
func TestHuntKillBeforeTheSpawnSettles(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.tick(divisionA, t0+tickMs)
	if u := h.uniques(divisionA, instance)[0]; u.Status != stateSpawning {
		t.Fatalf("the first unique is %s, want spawning", u.Status)
	}
	spawns := h.world.spawns
	h.world.kill(divisionA, Key(instance, 0), t0+tickMs+1)
	h.run(divisionA, t0+2*tickMs, t0+5*tickMs)
	u := h.uniques(divisionA, instance)[0]
	if u.Status != stateKilled || u.EndedAtMs != t0+tickMs+1 {
		t.Fatalf("the unique killed before its spawn settled = %+v", u)
	}
	if h.world.spawns != spawns {
		t.Fatalf("%d more spawns after the kill", h.world.spawns-spawns)
	}
}

/*
================
TestHuntCancelRemovesEveryLivingUnique

A GM cancel ends the hunt: the living uniques leave silently, the
scheduled ones never spawn, and none is a kill.
================
*/
func TestHuntCancelRemovesEveryLivingUnique(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	h.gm(divisionA, "cancel "+strconv.FormatInt(instance, 10), t0+3*tickMs)
	event := h.event(divisionA, instance)
	if event.Status != domain.ServerEventCancelled || event.CancelReason != servermission.CancelGM {
		t.Fatalf("event = %+v", event)
	}
	for _, u := range h.uniques(divisionA, instance) {
		if u.Status != stateCancelled {
			t.Fatalf("unique %d is %s after the cancel", u.Slot, u.Status)
		}
	}
	spawns := h.world.spawns
	h.run(divisionA, t0+4*tickMs, t0+20*msPerMinute)
	if len(h.world.removed) != 2 || h.world.spawns != spawns || len(h.world.fates) != 0 {
		t.Fatalf("%d removed, %d spawns after the cancel, %d records kept", len(h.world.removed), h.world.spawns-spawns, len(h.world.fates))
	}
}

/*
================
TestHuntRestartCancelsAndNeverRespawns

A restart cancels the running hunt (the engine's F4): nothing is
recreated, the second wave never spawns, no unique is a kill.
================
*/
func TestHuntRestartCancelsAndNeverRespawns(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	h.restart()
	spawns := h.world.spawns
	h.run(divisionA, t0+3*tickMs, t0+20*msPerMinute)
	event := h.event(divisionA, instance)
	if event.Status != domain.ServerEventCancelled || event.CancelReason != servermission.CancelRestart {
		t.Fatalf("event after the restart = %+v", event)
	}
	if h.world.spawns != spawns {
		t.Fatalf("%d uniques spawned after the restart", h.world.spawns-spawns)
	}
	for _, u := range h.uniques(divisionA, instance) {
		if u.Status != stateCancelled {
			t.Fatalf("unique %d is %s after the restart", u.Slot, u.Status)
		}
	}
}

/*
================
TestHuntDivisionsAndConcurrentHuntsShareNothing

Two divisions run their own hunts over one world, and a second hunt in
one division runs beside the first: every unique has its own key, and a
kill in one touches no other.
================
*/
func TestHuntDivisionsAndConcurrentHuntsShareNothing(t *testing.T) {
	h := newHarness(t, 2)
	first := h.startHunt(divisionA, t0)
	other := h.startHunt(divisionB, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	h.run(divisionB, t0+tickMs, t0+2*tickMs)
	h.gm(divisionA, "skipcooldown", t0+3*tickMs)
	second := h.startHunt(divisionA, t0+3*tickMs)
	if second == first {
		t.Fatal("the second hunt reused the first's instance")
	}
	h.run(divisionA, t0+4*tickMs, t0+6*tickMs)
	h.world.kill(divisionA, Key(first, 0), t0+7*tickMs)
	h.run(divisionA, t0+7*tickMs, t0+8*tickMs)
	h.run(divisionB, t0+3*tickMs, t0+8*tickMs)
	if got := h.uniques(divisionA, first)[0].Status; got != stateKilled {
		t.Fatalf("the killed unique is %s", got)
	}
	if got := h.uniques(divisionA, second)[0].Status; got != stateActive {
		t.Fatalf("the concurrent hunt's unique is %s", got)
	}
	if got := h.uniques(divisionB, other)[0].Status; got != stateActive {
		t.Fatalf("the other division's unique is %s", got)
	}
	if h.event(divisionA, first).Status != domain.ServerEventRunning || h.event(divisionA, second).Status != domain.ServerEventRunning {
		t.Fatal("the concurrent hunts do not both run")
	}
}

/*
================
TestHuntAnnouncesTheKillsRanking

A ranked kill is announced in the message log alone (no banner), once: the
unique's name without its build, then one line per place. A kill
nobody ranked announces nothing.
================
*/
func TestHuntAnnouncesTheKillsRanking(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	u := h.uniques(divisionA, instance)[0]
	lines := []string{"1. Rebrax's Party — 42.6%", "2. Ekoi — 28.3%"}
	h.world.killRanked(divisionA, Key(instance, 0), t0+3*tickMs+1, lines)
	h.world.kill(divisionA, Key(instance, 1), t0+3*tickMs+1)
	h.run(divisionA, t0+4*tickMs, t0+6*tickMs)
	header := "[" + strings.TrimPrefix(u.Name, "["+u.Build+"] ") + "] Final Ranking"
	if h.noticesWith(divisionA, header) != 1 || h.noticesWith(divisionA, "Final Ranking") != 1 {
		t.Fatalf("ranking headers: %d, want one %q", h.noticesWith(divisionA, "Final Ranking"), header)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	seen := 0
	for _, n := range h.notices {
		if n.Text != lines[0] && n.Text != lines[1] {
			continue
		}
		seen++
		if n.Presentation != (servermission.Presentation{Log: true}) {
			t.Fatalf("line %q presented %+v, want the message log alone", n.Text, n.Presentation)
		}
	}
	if seen != len(lines) {
		t.Fatalf("%d ranking lines announced, want %d", seen, len(lines))
	}
}
