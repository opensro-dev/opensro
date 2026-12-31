/*
===========================================================================

handler_test.go - the Treasure Rush's lifecycle

A wave starts every interval from the event's start (the first at once,
after the engine's start notice), draws one region it alone reveals,
and places its chests Golden first; it is announced once, with the
number that stand. A point that cannot be found retries, then fails
alone and leaves the achievable total; a wave that placed nothing is not
announced and never ends the event early. A Golden find is announced
with its finder after its wave. The event ends once every wave started
and every chest is terminal, or at its time, when the standing chests
leave silently (a destruction that landed first stays one). A GM
cancellation and a restart remove the standing chests and never place
one again; divisions and concurrent events share nothing.

===========================================================================
*/
package treasurerush

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

/*
================
waveChests

The chests of one wave, in slot order.
================
*/
func waveChests(state eventState, wave int) []chestState {
	var out []chestState
	for _, c := range state.Chests {
		if c.Wave == wave {
			out = append(out, c)
		}
	}
	return out
}

/*
================
TestRushWavesRevealOneRegionEach

Five waves of 20 chests (1 Golden, 5 Silver, 14 Bronze, the Golden
searched first), each at its time, each in a region of its own that no
notice names before the wave starts; every chest carries its rarity's
draws (distinct items) and the 60-second reservation.
================
*/
func TestRushWavesRevealOneRegionEach(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	start := h.state(divisionA, instance)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	first := h.state(divisionA, instance)
	if first.Waves[0].Status != waveAnnounced || first.Waves[1].Region != noRegion {
		t.Fatalf("after the first wave: %+v", first.Waves)
	}
	rarities := map[string]int{}
	for i, c := range waveChests(first, 0) {
		rarities[c.Rarity]++
		if (i == 0) != (c.Rarity == "golden") {
			t.Fatalf("chest %d is %s: the Golden must be searched first", i, c.Rarity)
		}
	}
	if rarities["bronze"] != 14 || rarities["silver"] != 5 || rarities["golden"] != 1 {
		t.Fatalf("wave 1 rarities = %v", rarities)
	}
	notices := h.noticeTexts(divisionA)
	region := testRegions[first.Waves[0].Region].Name
	want := fmt.Sprintf("Treasure Rush [Wave 1/5] - 20 treasure chests have appeared in %s!", region)
	if len(notices) != 1 || notices[0] != want {
		t.Fatalf("notices after wave 1 = %q, want %q", notices, want)
	}
	for _, other := range testRegions {
		if other.Name != region && strings.Contains(strings.Join(notices, " "), other.Name) {
			t.Fatalf("a future region (%s) was named: %q", other.Name, notices)
		}
	}
	draws := map[uint32]int{5004001: 1, 5004002: 2, 5004003: 3}
	for _, request := range h.world.requests {
		names := map[string]bool{}
		for _, reward := range request.Contents {
			names[reward.Codename] = true
		}
		if len(request.Contents) != draws[request.RefObjID] || len(names) != len(request.Contents) || request.ReservationMs != 60000 {
			t.Fatalf("spawn request %+v", request)
		}
	}
	h.run(divisionA, t0+4*tickMs, start.EndsAtMs-tickMs)
	state := h.state(divisionA, instance)
	seen := map[int]bool{}
	for i, wave := range state.Waves {
		if wave.Status != waveAnnounced || seen[wave.Region] {
			t.Fatalf("wave %d = %+v (regions so far %v)", i, wave, seen)
		}
		seen[wave.Region] = true
		if chests := waveChests(state, i); len(chests) != 20 || chests[0].SpawnedAtMs < wave.DueAtMs {
			t.Fatalf("wave %d placed %d chests, the first at %d (due %d)", i, len(chests), chests[0].SpawnedAtMs, wave.DueAtMs)
		}
	}
	if got := len(h.noticeTexts(divisionA)); got != 5 {
		t.Fatalf("%d event notices, want the 5 waves'", got)
	}
}

/*
================
TestRushExpiryRemovesTheStandingChestsSilently

At the event's end every standing chest leaves (no destruction, no
notice), a destruction that landed just before its removal stays one,
and the event ends.
================
*/
func TestRushExpiryRemovesTheStandingChestsSilently(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	end := h.state(divisionA, instance).EndsAtMs
	h.run(divisionA, t0+tickMs, end-tickMs)
	h.world.dieOnRemove[divisionA+"/"+Key(instance, 0)] = true
	notices := len(h.noticeTexts(divisionA))
	h.run(divisionA, end, end+3*tickMs)
	state := h.state(divisionA, instance)
	if h.event(divisionA, instance).Status != domain.ServerEventFinished {
		t.Fatalf("event after its time = %+v", h.event(divisionA, instance))
	}
	for _, c := range state.Chests {
		want := stateExpired
		if c.Slot == 0 {
			want = stateDestroyed
		}
		if c.Status != want {
			t.Fatalf("chest %d is %s, want %s", c.Slot, c.Status, want)
		}
	}
	if len(h.world.removed) != 99 || len(h.world.standing(divisionA)) != 0 {
		t.Fatalf("%d removed, %d still standing", len(h.world.removed), len(h.world.standing(divisionA)))
	}
	// The Golden chest destroyed at the last moment is still announced.
	if got := h.noticeTexts(divisionA)[notices:]; len(got) != 1 || !strings.HasPrefix(got[0], "[Rebrax] has discovered a Golden Treasure Chest in ") {
		t.Fatalf("notices at the end = %q", got)
	}
}

/*
================
TestRushDestructionsAnnounceOnlyGoldenFinds

A Bronze or Silver chest's destruction is silent; a Golden one names its
finder and its region, after its wave's notice. The gauge counts the
destroyed chests.
================
*/
func TestRushDestructionsAnnounceOnlyGoldenFinds(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	region := testRegions[h.state(divisionA, instance).Waves[0].Region].Name
	for slot := range 7 {
		h.world.destroy(divisionA, Key(instance, slot), "Rebrax", t0+4*tickMs)
	}
	h.run(divisionA, t0+4*tickMs, t0+5*tickMs)
	notices := h.noticeTexts(divisionA)
	want := []string{
		fmt.Sprintf("Treasure Rush [Wave 1/5] - 20 treasure chests have appeared in %s!", region),
		fmt.Sprintf("[Rebrax] has discovered a Golden Treasure Chest in %s!", region),
	}
	if !slices.Equal(notices, want) {
		t.Fatalf("notices = %q, want %q", notices, want)
	}
	progress := h.display(divisionA, instance)
	if progress.Done != 7 || progress.Total != 100 {
		t.Fatalf("gauge = %d/%d, want 7/100", progress.Done, progress.Total)
	}
}

/*
================
TestRushGoldenFoundBeforeItsWaveIsAnnouncedWaits

A Golden chest destroyed while its wave is still being placed is
announced only after the wave's own notice.
================
*/
func TestRushGoldenFoundBeforeItsWaveIsAnnouncedWaits(t *testing.T) {
	params := rushParams()
	h := newHarnessOf(t, 1, params)
	// Hotan's field is not consulted first; make every field hold one
	// point fewer than a wave so the wave waits on its retries.
	for _, region := range testRegions {
		h.world.capacity[region.Field] = 19
	}
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	h.world.destroy(divisionA, Key(instance, 0), "Rebrax", t0+2*tickMs)
	h.run(divisionA, t0+3*tickMs, t0+3*tickMs)
	if got := h.noticeTexts(divisionA); len(got) != 0 {
		t.Fatalf("notices while the wave is placed = %q", got)
	}
	h.run(divisionA, t0+4*tickMs, t0+8*tickMs)
	notices := h.noticeTexts(divisionA)
	if len(notices) != 2 || !strings.Contains(notices[0], "19 treasure chests") || !strings.HasPrefix(notices[1], "[Rebrax]") {
		t.Fatalf("notices = %q", notices)
	}
}

/*
================
TestRushPartialFailureAdjustsTheTotal

A field that holds fewer points than a wave asks for: the missing chests
retry, then fail; the wave announces the number that stand, and the
achievable total loses the failed ones. A wave that placed nothing is
not announced, and the event does not end on it while waves remain.
================
*/
func TestRushPartialFailureAdjustsTheTotal(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	for _, region := range testRegions {
		h.world.capacity[region.Field] = 12
	}
	instance := h.startRush(divisionA, t0)
	firstField := ""
	h.run(divisionA, t0+tickMs, t0+tickMs)
	state := h.state(divisionA, instance)
	firstField = testRegions[state.Waves[0].Region].Field
	// The second wave's region holds nothing at all.
	for _, region := range testRegions {
		if region.Field != firstField {
			h.world.capacity[region.Field] = 0
		}
	}
	h.run(divisionA, t0+2*tickMs, t0+6*tickMs)
	state = h.state(divisionA, instance)
	failed := 0
	for _, c := range waveChests(state, 0) {
		if c.Status == stateFailed {
			failed++
		}
	}
	if failed != 8 || state.Waves[0].Status != waveAnnounced {
		t.Fatalf("wave 1: %d failed, status %s", failed, state.Waves[0].Status)
	}
	if notices := h.noticeTexts(divisionA); len(notices) != 1 || !strings.Contains(notices[0], "- 12 treasure chests have appeared") {
		t.Fatalf("notices = %q", notices)
	}
	if progress := h.display(divisionA, instance); progress.Total != 92 {
		t.Fatalf("achievable total = %d, want 92", progress.Total)
	}
	for _, key := range h.world.standing(divisionA) {
		h.world.destroy(divisionA, key, "Rebrax", t0+7*tickMs)
	}
	second := state.Waves[1].DueAtMs
	h.run(divisionA, t0+7*tickMs, second+6*tickMs)
	state = h.state(divisionA, instance)
	if state.Waves[1].Status != waveAnnounced || len(h.noticeTexts(divisionA)) != 2 {
		t.Fatalf("wave 2 = %+v, notices %q", state.Waves[1], h.noticeTexts(divisionA))
	}
	if h.event(divisionA, instance).Status != domain.ServerEventRunning {
		t.Fatal("the event ended on an empty wave while waves remain")
	}
	if progress := h.display(divisionA, instance); progress.Done != 12 || progress.Total != 72 {
		t.Fatalf("gauge = %d/%d, want 12/72", progress.Done, progress.Total)
	}
}

/*
================
TestRushRefusedSpawnSearchesAgain

A refused spawn is not a chest: it searches again and, refused to the
end of its window, fails; nothing is announced for it.
================
*/
func TestRushRefusedSpawnSearchesAgain(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	h.world.refuseSpawn = true
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+8*tickMs)
	state := h.state(divisionA, instance)
	for _, c := range waveChests(state, 0) {
		if c.Status != stateFailed || c.Attempts < 2 {
			t.Fatalf("chest %d is %s after %d attempts", c.Slot, c.Status, c.Attempts)
		}
	}
	if got := h.noticeTexts(divisionA); len(got) != 0 {
		t.Fatalf("notices for a wave with no chest = %q", got)
	}
}

/*
================
TestRushEndsOnceEveryChestIsDestroyed

Every chest destroyed as it appears: the event ends after the last wave,
before its time.
================
*/
func TestRushEndsOnceEveryChestIsDestroyed(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	end := h.state(divisionA, instance).EndsAtMs
	finished := int64(0)
	for now := t0 + tickMs; now < end && finished == 0; now += tickMs {
		h.tick(divisionA, now)
		for _, key := range h.world.standing(divisionA) {
			h.world.destroy(divisionA, key, "Rebrax", now)
		}
		if h.event(divisionA, instance).Status == domain.ServerEventFinished {
			finished = now
		}
	}
	last := h.state(divisionA, instance).Waves[4].DueAtMs
	if finished == 0 || finished < last {
		t.Fatalf("the event finished at %d (last wave at %d, end %d)", finished, last, end)
	}
	progress := h.display(divisionA, instance)
	if progress.Done != 100 || progress.Total != 100 {
		t.Fatalf("gauge = %d/%d", progress.Done, progress.Total)
	}
	if golden := len(h.noticeTexts(divisionA)) - 5; golden != 5 {
		t.Fatalf("%d Golden notices, want 5", golden)
	}
}

/*
================
TestRushCancelRemovesEveryStandingChest

A GM cancel ends the event: the standing chests leave silently, the
scheduled waves never start, and no chest is a destruction.
================
*/
func TestRushCancelRemovesEveryStandingChest(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	h.gm(divisionA, "cancel "+strconv.FormatInt(instance, 10), t0+4*tickMs)
	event := h.event(divisionA, instance)
	if event.Status != domain.ServerEventCancelled || event.CancelReason != servermission.CancelGM {
		t.Fatalf("event = %+v", event)
	}
	for _, c := range h.state(divisionA, instance).Chests {
		if c.Status != stateCancelled {
			t.Fatalf("chest %d is %s after the cancel", c.Slot, c.Status)
		}
	}
	spawns := h.world.spawns
	h.run(divisionA, t0+5*tickMs, t0+40*msPerMinute)
	if len(h.world.removed) != 20 || h.world.spawns != spawns || len(h.world.fates) != 0 {
		t.Fatalf("%d removed, %d spawns after the cancel, %d records kept", len(h.world.removed), h.world.spawns-spawns, len(h.world.fates))
	}
	if got := h.noticeTexts(divisionA); len(got) != 1 {
		t.Fatalf("event notices = %q (the cancel announces nothing of its own)", got)
	}
}

/*
================
TestRushRestartCancelsAndNeverRespawns

A restart cancels the running event (the engine's F4): nothing is
recreated, no later wave starts, no chest is a destruction.
================
*/
func TestRushRestartCancelsAndNeverRespawns(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	h.restart()
	spawns := h.world.spawns
	h.run(divisionA, t0+4*tickMs, t0+40*msPerMinute)
	event := h.event(divisionA, instance)
	if event.Status != domain.ServerEventCancelled || event.CancelReason != servermission.CancelRestart {
		t.Fatalf("event after the restart = %+v", event)
	}
	if h.world.spawns != spawns {
		t.Fatalf("%d chests placed after the restart", h.world.spawns-spawns)
	}
	for _, c := range h.state(divisionA, instance).Chests {
		if c.Status != stateCancelled {
			t.Fatalf("chest %d is %s after the restart", c.Slot, c.Status)
		}
	}
}

/*
================
TestRushDivisionsAndConcurrentEventsShareNothing

Two divisions run their own events over one world, and a second event in
one division runs beside the first: every chest has its own key, and a
destruction in one touches no other.
================
*/
func TestRushDivisionsAndConcurrentEventsShareNothing(t *testing.T) {
	h := newHarnessOf(t, 2, rushParams())
	first := h.startRush(divisionA, t0)
	other := h.startRush(divisionB, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	h.run(divisionB, t0+tickMs, t0+3*tickMs)
	h.gm(divisionA, "skipcooldown", t0+4*tickMs)
	second := h.startRush(divisionA, t0+4*tickMs)
	if second == first {
		t.Fatal("the second event reused the first's instance")
	}
	h.run(divisionA, t0+5*tickMs, t0+7*tickMs)
	h.world.destroy(divisionA, Key(first, 0), "Rebrax", t0+8*tickMs)
	h.run(divisionA, t0+8*tickMs, t0+9*tickMs)
	if got := h.state(divisionA, first).Chests[0].Status; got != stateDestroyed {
		t.Fatalf("the destroyed chest is %s", got)
	}
	if got := h.state(divisionA, second).Chests[0].Status; got != stateStanding {
		t.Fatalf("the concurrent event's chest is %s", got)
	}
	if got := h.state(divisionB, other).Chests[0].Status; got != stateStanding {
		t.Fatalf("the other division's chest is %s", got)
	}
}

/*
================
TestRushSpacingAvoidsTheEventsOwnChests

Every search names the points of the event's chests already placed or
being placed, and the spacing in world units.
================
*/
func TestRushSpacingAvoidsTheEventsOwnChests(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+tickMs)
	searches := h.world.searches
	if len(searches) != 20 || searches[0].SpacingUnits != 150 || len(searches[0].Avoid) != 0 || len(searches[19].Avoid) != 19 {
		t.Fatalf("searches = %d, first %+v, last avoids %d", len(searches), searches[0], len(searches[len(searches)-1].Avoid))
	}
}

/*
================
TestNoticeTextsAreASCII

The client draws a notice in its native code page: a character outside
ASCII (the em dash the wave line once carried) shows as "?". Every
Treasure Rush line stays ASCII.
================
*/
func TestNoticeTextsAreASCII(t *testing.T) {
	for _, text := range []string{textWave, textWaveSingle, textGolden} {
		for _, r := range text {
			if r > 0x7f {
				t.Errorf("notice %q holds the non-ASCII %q", text, r)
			}
		}
	}
}
