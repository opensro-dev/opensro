/*
===========================================================================

servermissions_test.go - the Server Mission Engine's record survives a
restart, and a failed save changes nothing

===========================================================================
*/
package store

import (
	"encoding/json"
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
serverMissionStateFixture
================
*/
func serverMissionStateFixture() domain.ServerMissionState {
	return domain.ServerMissionState{
		Enabled: true, Generation: 2, Revision: 7, NextMissionInstance: 3, NextEventInstance: 2,
		MissionPool: domain.ServerMissionPool{Consumed: []string{"m1"}},
		Mission: &domain.ServerMissionCycle{Instance: 3, Definition: "m1", Kind: "test-counter", Status: domain.ServerMissionActive,
			Target: 3, Progress: 1, Counted: []string{"item:9"}, StartedAtMs: 1000, ExpiresAtMs: 2000, Config: json.RawMessage(`{"a":1}`)},
		Events: []domain.ServerEvent{{Instance: 2, Mission: 2, Definition: "e1", Kind: "test-timer", Status: domain.ServerEventScheduled,
			StartAtMs: 1500, Reminders: []domain.ServerEventReminder{{LeadMs: 300_000, Status: domain.ServerReminderPending}}, Config: json.RawMessage(`{}`)}},
	}
}

/*
================
TestServerMissionsSurviveAReopen

The state and the unapplied outbox come back as they were saved; another
division keeps none.
================
*/
func TestServerMissionsSurviveAReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	if _, err := s.AppendServerMissionContribution(testDivision, domain.ServerMissionContribution{Instance: 3, Kind: "test-counter", Key: "item:10", Amount: 1}); err != nil {
		t.Fatal(err)
	}
	want := serverMissionStateFixture()
	if err := s.SaveServerMissionState(testDivision, want); err != nil {
		t.Fatal(err)
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	got := reopened.ServerMissions(testDivision)
	if !got.State.Enabled || got.State.Revision != 7 || got.State.Mission == nil || got.State.Mission.Progress != 1 ||
		len(got.State.Events) != 1 || got.State.Events[0].Reminders[0].LeadMs != 300_000 {
		t.Fatalf("after reopen: %+v", got.State)
	}
	if len(got.Outbox) != 1 || got.Outbox[0].Seq != 1 || got.Outbox[0].Key != "item:10" || got.OutboxSeq != 1 {
		t.Fatalf("outbox after reopen: %+v (seq %d)", got.Outbox, got.OutboxSeq)
	}
	if other := reopened.ServerMissions("another"); other.State.Enabled || other.State.Mission != nil {
		t.Fatalf("another division: %+v", other)
	}
}

/*
================
TestServerMissionsSaveDropsAppliedOutbox

Saving a state that applied a sequence drops it from the outbox, and the
outbox sequence never goes back.
================
*/
func TestServerMissionsSaveDropsAppliedOutbox(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	for i := 0; i < 3; i++ {
		if _, err := s.AppendServerMissionContribution(testDivision, domain.ServerMissionContribution{Instance: 1, Kind: "k", Key: "x", Amount: 1}); err != nil {
			t.Fatal(err)
		}
	}
	state := serverMissionStateFixture()
	state.AppliedSeq = 2
	if err := s.SaveServerMissionState(testDivision, state); err != nil {
		t.Fatal(err)
	}
	got := s.ServerMissions(testDivision)
	if len(got.Outbox) != 1 || got.Outbox[0].Seq != 3 || got.OutboxSeq != 3 {
		t.Fatalf("outbox = %+v (seq %d)", got.Outbox, got.OutboxSeq)
	}
	state.AppliedSeq = 9
	if err := s.SaveServerMissionState(testDivision, state); err == nil {
		t.Fatal("an applied sequence ahead of the outbox was accepted")
	}
}

/*
================
TestServerMissionsFailedSaveReverts

A failed commit returns the error and leaves the previous plane in
memory, so the engine never adopts an unkept state; the same holds for a
contribution, which is not queued.
================
*/
func TestServerMissionsFailedSaveReverts(t *testing.T) {
	t.Parallel()

	s := openTestSync(t, t.TempDir(), newTestClock())
	first := serverMissionStateFixture()
	if err := s.SaveServerMissionState(testDivision, first); err != nil {
		t.Fatal(err)
	}
	s.commitFail = errors.New("disk on fire")
	second := serverMissionStateFixture()
	second.Revision = 8
	if err := s.SaveServerMissionState(testDivision, second); err == nil {
		t.Fatal("a failed commit reported success")
	}
	if got := s.ServerMissions(testDivision); got.State.Revision != 7 {
		t.Fatalf("revision after a failed save = %d, want 7", got.State.Revision)
	}
	if _, err := s.AppendServerMissionContribution(testDivision, domain.ServerMissionContribution{Instance: 3, Kind: "k", Key: "x", Amount: 1}); err == nil {
		t.Fatal("a failed contribution commit reported success")
	}
	if got := s.ServerMissions(testDivision); len(got.Outbox) != 0 || got.OutboxSeq != 0 {
		t.Fatalf("outbox after a failed append = %+v (seq %d)", got.Outbox, got.OutboxSeq)
	}
	s.commitFail = nil
	if err := s.SaveServerMissionState(testDivision, second); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestServerMissionsDisabledMark

A feature-off boot marks a division that ran the engine and nothing
else; the mark survives a reopen.
================
*/
func TestServerMissionsDisabledMark(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	if err := s.MarkServerMissionsDisabled(testDivision); err != nil {
		t.Fatal(err)
	}
	if got := s.ServerMissions(testDivision); got.State.Enabled || got.State.Mission != nil {
		t.Fatalf("a never-run division was written: %+v", got)
	}
	if err := s.SaveServerMissionState(testDivision, serverMissionStateFixture()); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkServerMissionsDisabled(testDivision); err != nil {
		t.Fatal(err)
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	got := reopened.ServerMissions(testDivision)
	if got.State.Enabled || got.State.Mission == nil || got.State.Revision != 7 {
		t.Fatalf("after the mark: %+v", got.State)
	}
}
