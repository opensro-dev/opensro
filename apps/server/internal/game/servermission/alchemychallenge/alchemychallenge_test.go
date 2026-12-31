/*
===========================================================================

alchemychallenge_test.go - the owner's mandatory alchemy-success cases

The numbered cases run Legendary Blacksmith scaled down (3 distinct
items to +3 or higher in a day); the Legendary Blacksmith cases run its
nominal numbers (20 distinct items to +9 or higher). All of them go through the
reinforcement door on a real store. Numbers in the banners are the
owner's Phase 2 test list.

===========================================================================
*/
package alchemychallenge

import (
	"encoding/json"
	"sync"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

// step is one engine step's spacing.
const step = int64(1000)

/*
================
started

A world whose divisions run the short configuration from t0.
================
*/
func started(t *testing.T, async bool) *world {
	w := newWorld(t, async)
	w.tick(t0)
	for _, division := range []string{divisionA, divisionB} {
		if m := w.mission(division); m.Kind != Kind || m.Target != 3 {
			t.Fatalf("%s mission = %+v", division, m)
		}
	}
	return w
}

/*
================
TestReinforceToTargetCounts

1, 4: a success from +2 to +3 counts one; three distinct items complete
the mission once, unlock one test-timer event and start the cooldown.
================
*/
func TestReinforceToTargetCounts(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags, shieldFlags, accessoryFlags}, []uint8{2, 2, 2, 2})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 1 || m.Status != domain.ServerMissionActive {
		t.Fatalf("after one item = %+v", m)
	}
	w.reinforce(divisionA, c, baseSlot+1, true, t0+3*step)
	w.reinforce(divisionA, c, baseSlot+2, true, t0+3*step)
	w.reinforce(divisionA, c, baseSlot+3, true, t0+3*step)
	w.tick(t0 + 4*step)
	state := w.store.ServerMissions(divisionA).State
	m := state.Mission
	if m.Status != domain.ServerMissionSucceeded || m.Progress != 3 || m.CooldownUntilMs != t0+4*step+240*60*1000 {
		t.Fatalf("completed mission = %+v", m)
	}
	if len(state.Events) != 1 || state.Events[0].Kind != servermission.KindTestTimer || w.successes(divisionA) != 1 {
		t.Fatalf("events %+v, %d success notice(s)", state.Events, w.successes(divisionA))
	}
}

/*
================
TestOtherLevelsAndFailuresDoNotCount

2, 3, 7: a success below the target, a failure, and an item that already
stands at +3 without a new success do not count. Ineligible items (the
Devil's Spirit) get no identity.
================
*/
func TestOtherLevelsAndFailuresDoNotCount(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags, shieldFlags, spiritFlags}, []uint8{0, 1, 2, 2})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)    // +0 -> +1
	w.reinforce(divisionA, c, baseSlot+1, true, t0+step)  // +1 -> +2
	w.reinforce(divisionA, c, baseSlot+2, false, t0+step) // failure
	w.reinforce(divisionA, c, baseSlot+3, true, t0+step)  // a Spirit to +3
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("progress = %d, want 0", m.Progress)
	}
	if w.row(c, baseSlot).RecordID == 0 || w.row(c, baseSlot+1).RecordID == 0 {
		t.Fatal("an eligible item reinforced with success has no identity")
	}
	if w.row(c, baseSlot+2).RecordID != 0 || w.row(c, baseSlot+3).RecordID != 0 {
		t.Fatal("a failure or a Devil's Spirit took an identity")
	}
}

/*
================
TestAboveTargetCountsOnce

A success past the target counts: +3 -> +4 counts one item. The same
item raised again (+4 -> +5) and an item raised from below through the
target and beyond (+2 -> +3 -> +4) count once each.
================
*/
func TestAboveTargetCountsOnce(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags}, []uint8{3, 2})
	w.reinforce(divisionA, c, baseSlot, true, t0+step) // +3 -> +4
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("after +3 -> +4 progress = %d, want 1", m.Progress)
	}
	w.reinforce(divisionA, c, baseSlot, true, t0+3*step)   // +4 -> +5
	w.reinforce(divisionA, c, baseSlot+1, true, t0+3*step) // +2 -> +3
	w.reinforce(divisionA, c, baseSlot+1, true, t0+3*step) // +3 -> +4
	w.tick(t0 + 4*step)
	if m := w.mission(divisionA); m.Progress != 2 || m.Status != domain.ServerMissionActive {
		t.Fatalf("two distinct items = %+v, want progress 2", m)
	}
}

/*
================
TestSameItemCountsOncePerMission

5, 8, 9: the same item reaching +3 twice in one mission counts once,
also from another character's bag (a moved item keeps its identity);
an item knocked from +3 to +0 and raised again counts once.
================
*/
func TestSameItemCountsOncePerMission(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags}, []uint8{3})
	w.reinforce(divisionA, c, baseSlot, false, t0+step) // the old +3 breaks to +0
	for plus := 0; plus < 3; plus++ {
		w.reinforce(divisionA, c, baseSlot, true, t0+step)
	}
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("after +0 -> +3 progress = %d, want 1", m.Progress)
	}
	moved := w.row(c, baseSlot)
	moved.Plus = 2
	other := w.character(divisionA, "Buyer", []uint16{weaponFlags}, []uint8{2})
	w.store.UpdateCharacter(other, "trade", func() bool {
		other.MissionInventory[0].RecordID = moved.RecordID
		return true
	})
	w.reinforce(divisionA, other, baseSlot, true, t0+3*step)
	w.reinforce(divisionA, c, baseSlot, false, t0+3*step)
	for plus := 0; plus < 3; plus++ {
		w.reinforce(divisionA, c, baseSlot, true, t0+3*step)
	}
	w.tick(t0 + 4*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the same item counted again: progress = %d", m.Progress)
	}
	if got := w.row(other, baseSlot).RecordID; got != moved.RecordID {
		t.Fatalf("the moved item's identity changed: %d -> %d", moved.RecordID, got)
	}
}

/*
================
TestItemCountsAgainInALaterMission

6: an item that counted in one mission counts again in the next one,
once it reaches the target through a new success.
================
*/
func TestItemCountsAgainInALaterMission(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags}, []uint8{2})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	w.tick(t0 + 2*step)
	first := w.mission(divisionA).Instance
	w.tick(t0 + dayMs + step) // the first mission expires; the next starts
	m := w.mission(divisionA)
	if m.Instance == first || m.Progress != 0 {
		t.Fatalf("next mission = %+v", m)
	}
	w.reinforce(divisionA, c, baseSlot, false, t0+dayMs+2*step)
	for plus := 0; plus < 3; plus++ {
		w.reinforce(divisionA, c, baseSlot, true, t0+dayMs+2*step)
	}
	w.tick(t0 + dayMs + 3*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the item did not count in the later mission: %+v", m)
	}
}

/*
================
TestConcurrentReinforcementsCompleteOnce

12: many items reach +3 at once from several characters while the engine
ticks: the mission completes once, at its target, with one event.
================
*/
func TestConcurrentReinforcementsCompleteOnce(t *testing.T) {
	w := started(t, false)
	const characters, items = 4, 3
	flags := []uint16{weaponFlags, armorFlags, shieldFlags}
	plus := []uint8{2, 2, 2}
	var bags []*domain.Character
	for i := 0; i < characters; i++ {
		bags = append(bags, w.character(divisionA, "Smith"+string(rune('A'+i)), flags, plus))
	}
	var wg sync.WaitGroup
	for _, c := range bags {
		for slot := 0; slot < items; slot++ {
			wg.Add(1)
			go func(c *domain.Character, slot int64) {
				defer wg.Done()
				w.reinforce(divisionA, c, slot, true, t0+step)
			}(c, int64(baseSlot+slot))
		}
	}
	ticking := make(chan struct{})
	go func() {
		defer close(ticking)
		for i := int64(1); i <= 5; i++ {
			w.tick(t0 + i*step)
		}
	}()
	wg.Wait()
	<-ticking
	w.tick(t0 + 10*step)
	state := w.store.ServerMissions(divisionA).State
	if m := state.Mission; m.Status != domain.ServerMissionSucceeded || m.Progress != 3 || len(m.Counted) != 3 {
		t.Fatalf("mission = %+v", m)
	}
	if len(state.Events) != 1 || w.successes(divisionA) != 1 {
		t.Fatalf("events %d, success notices %d", len(state.Events), w.successes(divisionA))
	}
}

/*
================
TestRestartKeepsQueuedContributions

13, 14, 19: a contribution committed with its item before the engine
applied it survives a restart and counts once; a restart after it was
applied does not count it again. Both commit modes.
================
*/
func TestRestartKeepsQueuedContributions(t *testing.T) {
	for _, async := range []bool{false, true} {
		w := started(t, async)
		c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags}, []uint8{2, 2})
		w.reinforce(divisionA, c, baseSlot, true, t0+step)
		w.restart() // before the engine ran its step
		w.tick(t0 + 2*step)
		if m := w.mission(divisionA); m.Progress != 1 {
			t.Fatalf("async=%v: queued contribution lost over a restart: %+v", async, m)
		}
		w.restart() // after it was applied
		w.tick(t0 + 3*step)
		plane := w.store.ServerMissions(divisionA)
		if m := plane.State.Mission; m.Progress != 1 || len(plane.Outbox) != 0 {
			t.Fatalf("async=%v: applied contribution counted again: %+v, outbox %+v", async, m, plane.Outbox)
		}
	}
}

/*
================
TestDeadlineBoundary

15: a contribution committed before the expiry counts although the
engine applies it on a later tick past the expiry, and can complete the
mission there; one committed at or after the expiry is never queued.
================
*/
func TestDeadlineBoundary(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags, shieldFlags, accessoryFlags}, []uint8{2, 2, 2, 2})
	expires := w.mission(divisionA).ExpiresAtMs
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	w.reinforce(divisionA, c, baseSlot+1, true, t0+step)
	w.tick(t0 + 2*step)
	w.reinforce(divisionA, c, baseSlot+2, true, expires-1)
	w.reinforce(divisionA, c, baseSlot+3, true, expires)
	if outbox := w.store.ServerMissions(divisionA).Outbox; len(outbox) != 1 || outbox[0].AtMs != expires-1 {
		t.Fatalf("outbox at the deadline = %+v", outbox)
	}
	w.tick(expires + 5*step)
	state := w.store.ServerMissions(divisionA).State
	if m := state.Mission; m.Status != domain.ServerMissionSucceeded || m.Progress != 3 {
		t.Fatalf("the contribution committed before the expiry was lost: %+v", m)
	}
}

/*
================
TestReplacedMissionTakesNoContribution

15: contributions queued for a mission a GM replaced do not reach the
replacing mission.
================
*/
func TestReplacedMissionTakesNoContribution(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags}, []uint8{2, 2})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	if reply, ok := w.gm(divisionA, "start legendary-blacksmith", t0+step+500); !ok {
		t.Fatalf("/mission start = %q", reply)
	}
	w.tick(t0 + 2*step)
	state := w.store.ServerMissions(divisionA).State
	if state.Previous == nil || state.Previous.Status != domain.ServerMissionReplaced || state.Mission.Progress != 0 {
		t.Fatalf("previous %+v, mission %+v", state.Previous, state.Mission)
	}
	w.reinforce(divisionA, c, baseSlot+1, true, t0+3*step)
	w.tick(t0 + 4*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the replacing mission's own contribution = %+v", m)
	}
}

/*
================
TestDivisionsAreIsolated

16: one division's reinforcements feed only its own mission, and an
observer ignores another division's door.
================
*/
func TestDivisionsAreIsolated(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags}, []uint8{2, 2})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	w.tick(t0 + 2*step)
	if a, b := w.mission(divisionA).Progress, w.mission(divisionB).Progress; a != 1 || b != 0 {
		t.Fatalf("progress A=%d B=%d", a, b)
	}
	stray := w.row(c, baseSlot+1)
	item := itemOf(stray)
	item.Plus = 3
	w.store.UpdateCharacter(c, "alchemy", func() bool {
		w.watchers[divisionB].ReinforcedInDoor(divisionA, 2, &item, t0+3*step)
		return true
	})
	if item.RecordID != 0 || len(w.store.ServerMissions(divisionB).Outbox) != 0 {
		t.Fatal("division B's observer acted on division A's door")
	}
}

/*
================
TestMissionParams
================
*/
func TestMissionParams(t *testing.T) {
	for raw, ok := range map[string]bool{
		`{"targetPlus":3}`:       true,
		`{"targetPlus":0}`:       false,
		`{"targetPlus":251}`:     false,
		`{"targetPlus":3,"x":1}`: false,
		`{}`:                     false,
		``:                       false,
	} {
		err := Mission{}.Validate(servermission.MissionDef{ID: "m", Params: json.RawMessage(raw)})
		if (err == nil) != ok {
			t.Errorf("params %q: err = %v", raw, err)
		}
	}
}

/*
================
TestNewItemsTakeFreshIdentities

11: an item created on its own carries no identity (a new row's RecordID
is zero: shop, loot, GM grant, a split stack) and takes a fresh one at
its first success: never another item's, also after a restart.
================
*/
func TestNewItemsTakeFreshIdentities(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags, shieldFlags}, []uint8{0, 0, 0})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	w.reinforce(divisionA, c, baseSlot+1, true, t0+step)
	w.restart()
	again := w.store.Characters().CharactersForDivision(divisionA)[0]
	w.reinforce(divisionA, again, baseSlot+2, true, t0+2*step)
	seen := map[uint64]bool{}
	for slot := int64(baseSlot); slot < baseSlot+3; slot++ {
		id := w.row(again, slot).RecordID
		if id < domain.ItemRecordBase || seen[id] {
			t.Fatalf("slot %d identity %d is out of range or repeated (%v)", slot, id, seen)
		}
		seen[id] = true
	}
	w.reinforce(divisionA, again, baseSlot, true, t0+3*step)
	if !seen[w.row(again, baseSlot).RecordID] {
		t.Fatal("an item with an identity took a new one")
	}
}

//============================================================================

/*
================
nominalStarted

A world whose divisions run the nominal Legendary Blacksmith from t0.
================
*/
func nominalStarted(t *testing.T) *world {
	w := newWorldWith(t, false, nominalConfig)
	w.tick(t0)
	if m := w.mission(divisionA); m.Definition != "legendary-blacksmith" || m.Target != nominalTarget {
		t.Fatalf("mission = %+v", m)
	}
	return w
}

/*
================
raiseToNominal

Successes from the item's plus up to the nominal target plus.
================
*/
func raiseToNominal(w *world, c *domain.Character, slot int64, nowMs int64) {
	for plus := w.row(c, slot).Plus; plus < nominalPlus; plus++ {
		w.reinforce(divisionA, c, slot, true, nowMs)
	}
}

/*
================
TestLostEnchantmentDoesNotCountTwice

Legendary Blacksmith: an item that counted at +9, broke to +0 and
was raised to +9 again in the same mission counts once, with the same
identity.
================
*/
func TestLostEnchantmentDoesNotCountTwice(t *testing.T) {
	w := nominalStarted(t)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags}, []uint8{nominalPlus - 1})
	w.reinforce(divisionA, c, baseSlot, true, t0+step)
	w.tick(t0 + 2*step)
	identity := w.row(c, baseSlot).RecordID
	if m := w.mission(divisionA); m.Progress != 1 || identity == 0 {
		t.Fatalf("first +9: progress %d, identity %d", m.Progress, identity)
	}
	w.reinforce(divisionA, c, baseSlot, false, t0+3*step)
	if plus := w.row(c, baseSlot).Plus; plus != 0 {
		t.Fatalf("the failure left +%d", plus)
	}
	raiseToNominal(w, c, baseSlot, t0+3*step)
	w.tick(t0 + 4*step)
	row := w.row(c, baseSlot)
	if m := w.mission(divisionA); m.Progress != 1 || row.Plus != nominalPlus || row.RecordID != identity {
		t.Fatalf("after the second +9: progress %d, +%d, identity %d -> %d", m.Progress, row.Plus, identity, row.RecordID)
	}
}

/*
================
TestOneCharacterCompletesTheMission

Legendary Blacksmith: one character's twenty distinct items, each raised
from +8 to +9, count twenty and complete the mission alone (no limit per
character, account or HWID), unlocking one event.
================
*/
func TestOneCharacterCompletesTheMission(t *testing.T) {
	w := nominalStarted(t)
	flags := make([]uint16, nominalTarget)
	pluses := make([]uint8, nominalTarget)
	families := []uint16{weaponFlags, armorFlags, shieldFlags, accessoryFlags}
	for i := range flags {
		flags[i], pluses[i] = families[i%len(families)], nominalPlus-1
	}
	c := w.character(divisionA, "Smith", flags, pluses)
	for i := 0; i < nominalTarget-1; i++ {
		w.reinforce(divisionA, c, baseSlot+int64(i), true, t0+step)
	}
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != nominalTarget-1 || m.Status != domain.ServerMissionActive {
		t.Fatalf("one item short = %+v", m)
	}
	w.reinforce(divisionA, c, baseSlot+nominalTarget-1, true, t0+3*step)
	w.tick(t0 + 4*step)
	state := w.store.ServerMissions(divisionA).State
	if m := state.Mission; m.Status != domain.ServerMissionSucceeded || m.Progress != nominalTarget {
		t.Fatalf("completed mission = %+v", m)
	}
	if len(state.Events) != 1 || w.successes(divisionA) != 1 {
		t.Fatalf("events %+v, %d success notice(s)", state.Events, w.successes(divisionA))
	}
}

func TestBeforeMissionStart(t *testing.T) {
	w := started(t, false)
	c := w.character(divisionA, "Smith", []uint16{weaponFlags, armorFlags}, []uint8{2, 2})
	start := w.mission(divisionA).StartedAtMs
	w.reinforce(divisionA, c, baseSlot, true, start-1)
	w.reinforce(divisionA, c, baseSlot+1, true, start)
	if out := w.store.ServerMissions(divisionA).Outbox; len(out) != 1 || out[0].AtMs != start {
		t.Fatalf("outbox at opening = %+v", out)
	}
}
