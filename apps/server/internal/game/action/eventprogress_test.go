/*
===========================================================================

eventprogress_test.go - live counts, cooldowns and reminders in the division drain

===========================================================================
*/

package action

import (
	"encoding/binary"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

const (
	progressOffset   = 12
	testClockSeconds = 135
)

/*
================
firstStatus
================
*/
func firstStatus(t *testing.T, all []simulation.DivisionFrames, want string, alert bool) {
	t.Helper()
	for _, row := range all {
		p := row.Frames[0].Payload
		if p[0] != wire.EventProgressChannel {
			continue
		}
		units := make([]uint16, binary.LittleEndian.Uint16(p[progressOffset-2:]))
		for i := range units {
			units[i] = binary.LittleEndian.Uint16(p[progressOffset+2*i:])
		}
		line := string(utf16.Decode(units))
		if !strings.Contains(line, want) || (p[5] != 0) != alert || binary.LittleEndian.Uint16(p[3:]) != testClockSeconds {
			t.Fatalf("status %q (%v)", line, p[:progressOffset])
		}
		return
	}
	t.Fatal("no progress")
}

/*
================
TestEventProgressTracksWithdrawals
================
*/
func TestEventProgressTracksWithdrawals(t *testing.T) {
	a, b, c := flagWarPlayer(1, "A", 90), flagWarPlayer(2, "B", 90), flagWarPlayer(3, "C", 90)
	rig := newFlagWarMatchRuntime(t, a, b, c)
	rt := rig.rt
	rt.FlagWar.MinPlayers = 4
	rt.EventCalls = true
	rig.clock.now = flagWarStart().Add(-testClockSeconds * time.Second)
	for _, p := range []string{"A", "B", "C"} {
		rt.characterAdmissions.Store(simulation.WorldKey(testDivision, p), populationAdmission{division: testDivision, name: p})
	}
	rt.flagWarToggle(testDivision, a)
	rt.flagWarToggle(testDivision, b)
	rt.flagWarToggle(testDivision, c)
	now := rig.clock.now.UnixMilli()
	firstStatus(t, rt.drainAnnouncements(now), "3/4 ready - One more needed!", true)
	if n := len(rt.drainAnnouncements(now + eventSecond)); n != 0 {
		t.Fatal("quiet tick sent more lines")
	}
	rt.flagWarToggle(testDivision, c)
	rig.clock.now = rig.clock.now.Add(-2 * time.Second)
	rt.FlagWar = DefaultFlagWarSettings()
	rt.FlagWar.MinPlayers = 4
	rt.FlagWar.Practice = true
	rt.eventCalls.progress.next = 0
	firstStatus(t, rt.drainAnnouncements(now), "2/4 ready", false)
	rt.flagWarToggle(testDivision, c)
	rt.eventCalls.progress.next = 0
	firstStatus(t, rt.drainAnnouncements(now), "3/4 ready", false)
}

/*
================
TestRecruitmentReceipts

Separate a real new signup, a repeat, a withdrawal and a stale click.
Neither forged outcome codes nor receipts for older invitations can count.
================
*/
func TestRecruitmentReceipts(t *testing.T) {
	c := flagWarPlayer(11, "Alice", 90)
	c.AccountID = "one"
	rig := newFlagWarMatchRuntime(t, c)
	rt := rig.rt
	rt.EventCalls = true
	rig.clock.now = flagWarStart().Add(-time.Minute)
	key := eventLobby{testDivision, wire.EventCallFlagWar, 0}
	now := rig.clock.now.UnixMilli()
	id := rt.trackInvitation(key, now, false, true)
	rows := rt.appendEventProgress(nil, key, "test", testClockSeconds, false, id)
	gid := enterworld.ObjectIDForCharacter(c)
	// A chat announcement and the timer normally share a public route.
	plain := rows[0]
	plain.OnQueue = nil
	batches := coalesceDivisionFrames([]simulation.DivisionFrames{plain, rows[0], plain, rows[0]})
	if len(batches) != 4 || batches[1].OnQueue == nil || batches[3].OnQueue == nil {
		t.Fatal("announcement coalescing stole a progress receipt")
	}
	batches[1].OnQueue(gid, true)
	batches[3].OnQueue(gid, true)
	rows[0].OnQueue(gid+1, false)
	packet := make([]byte, wire.EventViewBytes)
	packet[0], packet[2] = key.event, wire.EventViewMarker
	binary.LittleEndian.PutUint32(packet[wire.EventViewIDOffset:], id)
	for _, stage := range []byte{eventLinkReceived, eventLinkTab, eventLinkVisible, eventLinkVisible, eventLinkRegistered, eventLinkCancelled} {
		packet[wire.EventViewStageOffset] = stage
		rt.recordEventReceipt(testDivision, gid, packet)
	}
	m := rt.eventCalls.metrics[key]
	if m.unconfirmed != 0 || m.unseen != 0 {
		t.Fatal("receipt and view did not resolve queue gap")
	}
	m.record(gid+1, eventLinkQueued)
	m.record(gid+2, eventLinkReceived)
	m.record(gid+2, eventLinkQueued)
	if m.unconfirmed != 1 || m.unseen != 1 {
		t.Fatal("missing reports must be counted by identity, not by subtracting totals")
	}
	if m.unique[eventLinkQueued] != 3 || m.unique[eventLinkSkipped] != 1 {
		t.Fatal(m.unique)
	}
	if m.unique[eventLinkVisible] != 1 || m.unique[eventLinkReceived] != 2 || m.unique[eventLinkTab] != 1 || m.unique[eventLinkRegistered] != 0 || m.unique[eventLinkCancelled] != 0 {
		t.Fatal(m.unique)
	}
	payload := joinPayload(key.event, key.option)
	_, cancel := eventCancellation(t, rt.HandleEventJoin(testDivision, c, payload))
	rt.HandleEventJoin(testDivision, c, payload)
	rt.HandleEventJoin(testDivision, c, cancel)
	rt.HandleEventJoin(testDivision, c, cancel)
	if m.clicks != 2 || m.withdrawals != 2 || m.unique[eventLinkRegistered] != 1 || m.unique[eventLinkExisting] != 1 || m.unique[eventLinkCancelled] != 1 || m.unique[eventLinkStaleCancel] != 1 {
		t.Fatalf("outcomes %+v", m)
	}
	m.action(gid+1, eventLinkRegistered)
	if m.unique[eventLinkJoiner] != 2 || m.unique[eventLinkViewedClick] != 1 || m.unique[eventLinkViewedSignup] != 1 {
		t.Fatal(m.unique)
	}
	if rt.trackInvitation(key, now+1, false, true) != id {
		t.Fatal("count update inflated reach")
	}
	if rt.trackInvitation(key, now+2, true, true) == id {
		t.Fatal("last seat not measured separately")
	}
	packet[wire.EventViewStageOffset] = eventLinkVisible
	rt.recordEventReceipt(testDivision, 1, packet)
	if rt.eventCalls.metrics[key].unique[eventLinkVisible] != 0 {
		t.Fatal("stale receipt")
	}
	rt.endInvitation(key)
}

/*
================
TestFlagWarRecruitmentLine

A lone player starts an AI match, so its line never counts towards a
quorum or calls for one more. Without AI the count stays.
================
*/
func TestFlagWarRecruitmentLine(t *testing.T) {
	for _, row := range []struct {
		ai      bool
		minimum int
		count   int
		want    string
		missing int
	}{
		{true, 1, 0, "Capture the Flag · 0 joined · AI fills both teams", 0},
		{true, 1, 3, "Capture the Flag · 3 joined · AI fills both teams", 0},
		{true, 4, 3, "Capture the Flag · 3/4 ready · AI fills open slots", 1},
		{true, 4, 4, "Capture the Flag · 4 joined · AI fills both teams", 0},
		{false, 4, 3, "Capture the Flag · 3/4 ready", 1},
	} {
		text, missing := FlagWarSettings{AI: row.ai, MinPlayers: row.minimum}.recruitment(row.count)
		if text != row.want || missing != row.missing {
			t.Errorf("%+v: %q, %d missing", row, text, missing)
		}
	}
}
