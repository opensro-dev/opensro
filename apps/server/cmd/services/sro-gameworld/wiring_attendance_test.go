/*
===========================================================================

wiring_attendance_test.go - SRO_ATTENDANCE off opens nothing; on wires the account month

===========================================================================
*/
package main

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	log "github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/attendance"
)

/*
================
TestInstallAttendanceFollowsTheFlag

Off (the native default): no ledger, no feed, no database file, no
request sink. On: the ledger opens in the shard's authority directory,
the feed and the request sink are built over it, and the shard's
ledger close closes it.
================
*/
func TestInstallAttendanceFollowsTheFlag(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(store.EnvStateDir, dir)

	t.Setenv(action.EnvAttendance, "off")
	application, gameplay := &gameWorldApplication{}, &gameplayPlane{items: &action.Runtime{}}
	if err := installAttendance(application, gameplay, "shard-a"); err != nil {
		t.Fatal(err)
	}
	if application.ledgers.attendance != nil || gameplay.attendance != nil || gameplay.attendanceFeed != nil || gameplay.items.AttendanceRequest != nil {
		t.Fatal("flag off wired the attendance ledger")
	}
	if _, err := os.Stat(filepath.Join(dir, attendance.FileName)); !os.IsNotExist(err) {
		t.Fatalf("flag off created %s (%v)", attendance.FileName, err)
	}

	t.Setenv(action.EnvAttendance, "on")
	if err := installAttendance(application, gameplay, "shard-a"); err != nil {
		t.Fatal(err)
	}
	if application.ledgers.attendance == nil || gameplay.attendance != application.ledgers.attendance || gameplay.attendanceFeed == nil || gameplay.items.AttendanceRequest == nil {
		t.Fatal("flag on did not wire the ledger, the feed and the request")
	}
	if _, err := os.Stat(filepath.Join(dir, attendance.FileName)); err != nil {
		t.Fatal(err)
	}
	if err := application.ledgers.close(); err != nil {
		t.Fatal(err)
	}
	if _, err := gameplay.attendance.Current("acct-1"); !errors.Is(err, attendance.ErrClosed) {
		t.Fatalf("ledger still open after close: %v", err)
	}
}

/*
================
TestAttendanceCheckInMarksToday

An empty body (or op 0) marks today and answers with the month
snapshot; a second check-in the same day still answers with today's bit
set; a bad body is refused.
================
*/
func TestAttendanceCheckInMarksToday(t *testing.T) {
	clock := time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC)
	service, err := attendance.Open(t.TempDir(), func() time.Time { return clock })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.Close() })
	request := attendanceRequest(service, nil, nil)
	character := &enterworld.Character{ID: 7, AccountID: "acct-7", Name: "Tester"}

	if frames := request("", character, []byte{9}); frames != nil {
		t.Fatalf("bad body answered %+v", frames)
	}
	frames := request("", character, nil)
	if len(frames) != 1 || frames[0].Opcode != wire.OpAttendanceSnapshot {
		t.Fatalf("first check-in %+v", frames)
	}
	body := frames[0].Payload
	if key := binary.LittleEndian.Uint32(body); key != 202611 {
		t.Fatalf("month key %d", key)
	}
	if body[4] != 26 || binary.LittleEndian.Uint32(body[6:]) != 1<<25 {
		t.Fatalf("today/checked % x", body[4:10])
	}
	again := request("", character, []byte{wire.AttendanceOpCheckIn})
	if len(again) != 1 || binary.LittleEndian.Uint32(again[0].Payload[6:]) != 1<<25 {
		t.Fatalf("same-day check-in %+v", again)
	}
	if frames := request("", character, []byte{wire.AttendanceOpClaimContinuity, 0}); frames != nil {
		t.Fatalf("uneared claim without days answered %+v", frames)
	}
}

// attendanceTestNow is the clock of the claim tests: 5 December, so the
// first three days are checked before it.
var attendanceTestNow = time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)

/*
================
openCheckedLedger

A ledger whose account acct-7 checked in on 1..3 December: continuity
tier 0 (three days) is earned. The clock ends on the 5th.
================
*/
func openCheckedLedger(t *testing.T) *attendance.Service {
	t.Helper()
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	service, err := attendance.Open(t.TempDir(), func() time.Time { return at })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.Close() })
	for day := 1; day <= 3; day++ {
		at = time.Date(2026, 12, day, 12, 0, 0, 0, time.UTC)
		if _, _, err := service.CheckIn("acct-7"); err != nil {
			t.Fatal(err)
		}
	}
	at = attendanceTestNow
	return service
}

/*
================
TestAttendanceAccountSharedByItsCharacters

Two characters of one account read and write one month: the second
sees the first's check-in, its own check-in adds nothing, and a tier
the first received is refused to the second. Both get the tier's whole
item list in one grant call.
================
*/
func TestAttendanceAccountSharedByItsCharacters(t *testing.T) {
	service := openCheckedLedger(t)
	var grants [][]inventory.ItemAmount
	grant := func(_ string, _ *enterworld.Character, items []inventory.ItemAmount) ([]wire.Frame, error) {
		grants = append(grants, items)
		return nil, nil
	}
	request := attendanceRequest(service, grant, nil)
	first := &enterworld.Character{ID: 7, AccountID: "acct-7", Name: "First"}
	second := &enterworld.Character{ID: 8, AccountID: "acct-7", Name: "Second"}

	frames := request("", second, nil)
	if len(frames) != 1 || binary.LittleEndian.Uint32(frames[0].Payload[6:]) != 0b10111 {
		t.Fatalf("second character's check-in %+v", frames)
	}
	if month, err := service.Current(first.AccountID); err != nil || !month.CheckedOn(5) {
		t.Fatalf("first character does not see the shared check-in %+v, %v", month, err)
	}
	if frames := request("", first, []byte{wire.AttendanceOpClaimContinuity, 2}); frames != nil {
		t.Fatalf("an unearned 16-day tier answered %+v", frames)
	}
	if frames := request("", first, []byte{wire.AttendanceOpClaimContinuity, 0}); len(frames) != 1 {
		t.Fatalf("first character's claim %+v", frames)
	}
	if frames := request("", second, []byte{wire.AttendanceOpClaimContinuity, 0}); frames != nil {
		t.Fatalf("second character claimed the account's tier again %+v", frames)
	}
	want := []inventory.ItemAmount{{Codename: "ITEM_ETC_E060517_SUMMON_PARTY_SCROLL", Count: 5}}
	if len(grants) != 1 || len(grants[0]) != 1 || grants[0][0] != want[0] {
		t.Fatalf("grants %+v, want one of %+v", grants, want)
	}
	other := &enterworld.Character{ID: 9, AccountID: "acct-9", Name: "Other"}
	if frames := request("", other, []byte{wire.AttendanceOpClaimContinuity, 0}); frames != nil {
		t.Fatal("another account claimed with acct-7's days")
	}
	if frames := request("", &enterworld.Character{ID: 10, Name: "NoAccount"}, nil); frames != nil {
		t.Fatal("a character without an account checked in")
	}
}

/*
================
TestAttendanceRefusedGrantRollsBackAndLogs

A refused grant clears the claim, so the tier stays claimable, and is
logged. When the rollback fails too (here the ledger closes under the
grant), that failure is logged beside the refusal, not swallowed.
================
*/
func TestAttendanceRefusedGrantRollsBackAndLogs(t *testing.T) {
	hook := logtest.NewGlobal()
	t.Cleanup(hook.Reset)
	service := openCheckedLedger(t)
	character := &enterworld.Character{ID: 7, AccountID: "acct-7", Name: "Tester"}
	refuse := func(string, *enterworld.Character, []inventory.ItemAmount) ([]wire.Frame, error) {
		return nil, errors.New("bag full")
	}
	if frames := attendanceRequest(service, refuse, nil)("", character, []byte{wire.AttendanceOpClaimContinuity, 0}); frames != nil {
		t.Fatalf("refused grant answered %+v", frames)
	}
	if month, err := service.Current("acct-7"); err != nil || month.ContinuityClaimed != 0 {
		t.Fatalf("claim not rolled back %+v, %v", month, err)
	}
	if !attendanceLogged(hook, "reward for Tester refused: bag full") || attendanceLogged(hook, "rollback") {
		t.Fatalf("refusal log %v", hook.AllEntries())
	}

	hook.Reset()
	closeThenRefuse := func(string, *enterworld.Character, []inventory.ItemAmount) ([]wire.Frame, error) {
		_ = service.Close()
		return nil, errors.New("bag full")
	}
	if frames := attendanceRequest(service, closeThenRefuse, nil)("", character, []byte{wire.AttendanceOpClaimContinuity, 0}); frames != nil {
		t.Fatalf("refused grant answered %+v", frames)
	}
	if !attendanceLogged(hook, "continuity tier 0 claim rollback for Tester failed: "+attendance.ErrClosed.Error()) {
		t.Fatalf("rollback failure not logged: %v", hook.AllEntries())
	}
}

/*
================
attendanceLogged

Whether an info line containing want was logged.
================
*/
func attendanceLogged(hook *logtest.Hook, want string) bool {
	for _, entry := range hook.AllEntries() {
		if entry.Level == log.InfoLevel && strings.Contains(entry.Message, want) {
			return true
		}
	}
	return false
}

/*
================
TestAttendanceAccountResolvesThroughTheDivision

The feed's poll and the boot fold reach the month through the
character's account in this shard's division; a character the lookup
does not know resolves to no account.
================
*/
func TestAttendanceAccountResolvesThroughTheDivision(t *testing.T) {
	character := &enterworld.Character{ID: 7, AccountID: "acct-7", Name: "Tester"}
	gameplay := &gameplayPlane{divisionID: "shard-a",
		deps: &enterworld.Deps{Characters: enterworld.StaticCharacterSource{"shard-a": {character}}}}
	if got := gameplay.attendanceAccount(7); got != "acct-7" {
		t.Fatalf("character 7 resolved to %q", got)
	}
	if got := gameplay.attendanceAccount(8); got != "" {
		t.Fatalf("unknown character resolved to %q", got)
	}
	if got := (&gameplayPlane{divisionID: "shard-a"}).attendanceAccount(7); got != "" {
		t.Fatalf("no lookup resolved to %q", got)
	}
}

/*
================
TestAttendanceFirstCheckInEarnsOnce

Wave 1, slice 2: only the account's first check-in of the day earns its
honor - a repeated request and the account's second character do not -
and it names the calendar day the ledger marked.
================
*/
func TestAttendanceFirstCheckInEarnsOnce(t *testing.T) {
	clock := time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC)
	service, err := attendance.Open(t.TempDir(), func() time.Time { return clock })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.Close() })
	type earned struct{ charID, monthKey, day int }
	var earnings []earned
	earn := func(c *enterworld.Character, monthKey, day int) {
		earnings = append(earnings, earned{int(c.ID), monthKey, day})
	}
	request := attendanceRequest(service, nil, earn)
	first := &enterworld.Character{ID: 7, AccountID: "acct-7", Name: "Tester"}
	second := &enterworld.Character{ID: 8, AccountID: "acct-7", Name: "Alt"}
	request("", first, nil)
	request("", first, []byte{wire.AttendanceOpCheckIn})
	request("", second, nil)
	if want := []earned{{7, 202611, 26}}; !reflect.DeepEqual(earnings, want) {
		t.Fatalf("earnings = %+v, want %+v", earnings, want)
	}
}
