/*
===========================================================================

schedule_test.go - the Battle Arena windows and their notices

===========================================================================
*/
package battlearena

import (
	"testing"
	"time"
)

/*
================
utc
================
*/
func utc(hour, minute int) time.Time {
	return time.Date(2026, 11, 25, hour, minute, 0, 0, time.UTC)
}

/*
================
TestDefaultSlotsParseFromAnEmptyValue
================
*/
func TestDefaultSlotsParseFromAnEmptyValue(t *testing.T) {
	slots, err := ParseSchedule("  ")
	if err != nil {
		t.Fatal(err)
	}
	if len(slots) != len(DefaultSlots) {
		t.Fatalf("slots = %d, want the %d defaults", len(slots), len(DefaultSlots))
	}
}

// shardParticipationRows are the v1.188 shard database's live
// participation rows (_Schedule under SCHEDULE_DEF_BATTLE_ARENA_RANDOM_
// and _PARTY_PARTICIPATION, 600 s each), each with the rule define
// (MATCH_POINT score, MATCH_FLAG flag) whose row covers it. The
// database schedules no guild and no job participation; its 22:30 and
// 23:00 two-hour rows are the Egypt temples' (defines 9 and 10).
const shardParticipationRows = "party@00:20=flag, random@02:20=score, random@03:20=score, party@03:50=score, " +
	"random@04:20=flag, random@06:20=score, random@08:20=score, random@09:20=score, random@10:20=score, " +
	"random@11:20=score, random@12:20=flag, random@13:20=score, random@14:20=score, party@20:20=score"

/*
================
TestDefaultSlotsAreTheShardRows

The default windows are exactly the shard database's participation
rows: no window the database does not schedule.
================
*/
func TestDefaultSlotsAreTheShardRows(t *testing.T) {
	want, err := ParseSchedule(shardParticipationRows)
	if err != nil {
		t.Fatal(err)
	}
	got, err := ParseSchedule("")
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(want) {
		t.Fatalf("default windows = %+v, want the shard's %+v", got, want)
	}
	for index := range want {
		if got[index] != want[index] {
			t.Fatalf("default window %d = %+v, want the shard's %+v", index, got[index], want[index])
		}
	}
}

/*
================
TestParseScheduleReadsModesTimesAndRules
================
*/
func TestParseScheduleReadsModesTimesAndRules(t *testing.T) {
	slots, err := ParseSchedule("guild@21:00=score+flag, random@02:20=flag")
	if err != nil {
		t.Fatal(err)
	}
	want := []Slot{
		{Mode: ModeRandom, OpenMinute: 2*60 + 20, RuleMask: MaskFlag},
		{Mode: ModeGuild, OpenMinute: 21 * 60, RuleMask: MaskScore | MaskFlag},
	}
	if len(slots) != len(want) {
		t.Fatalf("slots = %+v, want %+v", slots, want)
	}
	for index := range want {
		if slots[index] != want[index] {
			t.Fatalf("slot %d = %+v, want %+v", index, slots[index], want[index])
		}
	}
}

/*
================
TestParseScheduleRefusesBadValues
================
*/
func TestParseScheduleRefusesBadValues(t *testing.T) {
	for _, value := range []string{
		"random",                               // no time
		"duel@02:20=score",                     // unknown mode
		"random@25:00=score",                   // hour out of range
		"random@02:20=occupy",                  // Occupy is not offered
		"random@02:20=score,party@02:25=score", // overlapping windows
		"random@23:55=score,party@00:00=flag",  // overlapping across midnight
	} {
		if _, err := ParseSchedule(value); err == nil {
			t.Errorf("%q: want a refusal", value)
		}
	}
}

/*
================
TestAWindowsNoticesFallAtTheirInstants

The open at the slot's minute, the five- and one-minute alarms before
the close, the close ten minutes after the open; no reminder fits in a
ten-minute window.
================
*/
func TestAWindowsNoticesFallAtTheirInstants(t *testing.T) {
	slot := Slot{Mode: ModeRandom, OpenMinute: 2*60 + 20, RuleMask: MaskScore}
	edges := EdgesBetween([]Slot{slot}, utc(2, 0), utc(3, 0))
	want := []struct {
		at     time.Time
		notice uint8
	}{
		{utc(2, 20), NoticeOpen},
		{utc(2, 25), NoticeAlarm5},
		{utc(2, 29), NoticeAlarm1},
		{utc(2, 30), NoticeClosed},
	}
	if len(edges) != len(want) {
		t.Fatalf("edges = %+v, want %d", edges, len(want))
	}
	for index, edge := range edges {
		if !edge.At.Equal(want[index].at) || edge.Notice != want[index].notice || edge.Slot != slot {
			t.Fatalf("edge %d = %+v, want %v at %v", index, edge, want[index].notice, want[index].at)
		}
	}
}

/*
================
TestEdgesBetweenIsHalfOpen

An edge fires once: on the first interval whose end reaches it, never
again on the next.
================
*/
func TestEdgesBetweenIsHalfOpen(t *testing.T) {
	slot := Slot{Mode: ModeParty, OpenMinute: 20*60 + 20, RuleMask: MaskScore}
	at := utc(20, 20)
	if got := EdgesBetween([]Slot{slot}, at.Add(-time.Second), at); len(got) != 1 || got[0].Notice != NoticeOpen {
		t.Fatalf("interval ending on the open = %+v, want the open", got)
	}
	if got := EdgesBetween([]Slot{slot}, at, at.Add(time.Second)); len(got) != 0 {
		t.Fatalf("interval starting on the open = %+v, want nothing", got)
	}
}

/*
================
TestALongerWindowRepeatsTheReminder

The reminder repeats every ten minutes while a window is open; a
window that opens before midnight closes after it.
================
*/
func TestALongerWindowRepeatsTheReminder(t *testing.T) {
	slot := Slot{Mode: ModeJob, OpenMinute: 23*60 + 55, RuleMask: MaskScore}
	edges := EdgesBetween([]Slot{slot}, utc(23, 50), utc(23, 50).Add(30*time.Minute))
	if len(edges) == 0 || edges[len(edges)-1].Notice != NoticeClosed {
		t.Fatalf("edges = %+v, want the close after midnight", edges)
	}
	if !edges[len(edges)-1].At.Equal(utc(23, 55).Add(ParticipationWindow)) {
		t.Fatalf("close at %v, want ten minutes after 23:55", edges[len(edges)-1].At)
	}
	for _, edge := range edges {
		if edge.Notice == NoticeReminder {
			t.Fatalf("a ten-minute window carries a reminder: %+v", edge)
		}
	}
}

/*
================
TestOpenSlotIsTheWindowInProgress
================
*/
func TestOpenSlotIsTheWindowInProgress(t *testing.T) {
	slots := []Slot{{Mode: ModeRandom, OpenMinute: 2*60 + 20, RuleMask: MaskScore}}
	if _, open := OpenSlot(slots, utc(2, 19)); open {
		t.Fatal("open before the window")
	}
	if slot, open := OpenSlot(slots, utc(2, 20)); !open || slot.Mode != ModeRandom {
		t.Fatal("closed at the opening instant")
	}
	if _, open := OpenSlot(slots, utc(2, 29)); !open {
		t.Fatal("closed inside the window")
	}
	if _, open := OpenSlot(slots, utc(2, 30)); open {
		t.Fatal("open at the closing instant")
	}
}
