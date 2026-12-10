/*
===========================================================================

wiring_attendance_auto_test.go - SRO_ATTENDANCE_AUTO checks an account
in at world entry (wave 1 slice 9, port-only, custom)

===========================================================================
*/
package main

import (
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/attendance"
)

/*
================
TestInstallAttendanceAutoNeedsBothFlags

The world-entry check-in is armed only beside an open ledger: auto on
with SRO_ATTENDANCE off arms nothing; auto off leaves the button alone.
================
*/
func TestInstallAttendanceAutoNeedsBothFlags(t *testing.T) {
	for _, tc := range []struct {
		attendance, auto string
		want             bool
	}{
		{"off", "on", false},
		{"on", "off", false},
		{"on", "on", true},
	} {
		t.Setenv(store.EnvStateDir, t.TempDir())
		t.Setenv(action.EnvAttendance, tc.attendance)
		t.Setenv(action.EnvAttendanceAuto, tc.auto)
		application, gameplay := &gameWorldApplication{}, &gameplayPlane{items: &action.Runtime{}}
		if err := installAttendance(application, gameplay, "shard-a"); err != nil {
			t.Fatal(err)
		}
		if gameplay.attendanceAuto != tc.want {
			t.Fatalf("attendance %s, auto %s: armed %t, want %t", tc.attendance, tc.auto, gameplay.attendanceAuto, tc.want)
		}
		if err := application.ledgers.close(); err != nil {
			t.Fatal(err)
		}
	}
}

/*
================
TestAttendanceWorldBoundChecksInOncePerDay

On, the first entry of the day checks the account in, earns its honor
once and sends the month with today marked; the account's second
character, entering the same day, earns nothing more. Off, an entry
sends nothing and leaves today unmarked.
================
*/
func TestAttendanceWorldBoundChecksInOncePerDay(t *testing.T) {
	clock := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	service, err := attendance.Open(t.TempDir(), func() time.Time { return clock })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.Close() })
	earned := 0
	earn := func(*enterworld.Character, int, int) { earned++ }
	gameplay := &gameplayPlane{items: &action.Runtime{}}
	gameplay.items.AttendanceRequest = attendanceRequest(service, nil, earn)
	var sent []uint16
	send := func(opcode uint16, _ []byte) error {
		sent = append(sent, opcode)
		return nil
	}
	first := &enterworld.Character{ID: 7, AccountID: "acct-7", Name: "Tester"}
	second := &enterworld.Character{ID: 8, AccountID: "acct-7", Name: "Alt"}
	_, day := attendance.Today(clock)

	gameplay.attendanceWorldBound(send, "shard-a", first)
	month, err := service.Current("acct-7")
	if err != nil {
		t.Fatal(err)
	}
	if len(sent) != 0 || month.CheckedOn(day) || earned != 0 {
		t.Fatalf("off: sent %v, checked %t, earned %d", sent, month.CheckedOn(day), earned)
	}

	gameplay.attendanceAuto = true
	gameplay.attendanceWorldBound(send, "shard-a", first)
	gameplay.attendanceWorldBound(send, "shard-a", second)
	if month, err = service.Current("acct-7"); err != nil || !month.CheckedOn(day) {
		t.Fatalf("on: today unmarked (%v)", err)
	}
	if earned != 1 {
		t.Fatalf("on: earned %d times, want once", earned)
	}
	if want := []uint16{wire.OpAttendanceSnapshot, wire.OpAttendanceSnapshot}; len(sent) != len(want) || sent[0] != want[0] || sent[1] != want[1] {
		t.Fatalf("on: sent %v, want %v", sent, want)
	}
}
