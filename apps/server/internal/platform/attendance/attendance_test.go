/*
===========================================================================

attendance_test.go - the 04:00 day, the month, the rewards and the account store

===========================================================================
*/
package attendance

import (
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

// clock is a settable test clock.
type clock struct{ at time.Time }

func (c *clock) now() time.Time { return c.at }

func utc(year int, month time.Month, day, hour, minute int) time.Time {
	return time.Date(year, month, day, hour, minute, 0, 0, time.UTC)
}

func openAt(t *testing.T, dir string, c *clock) *Service {
	t.Helper()
	service, err := Open(dir, c.now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.Close() })
	return service
}

/*
================
TestTodayTurnsAtFourUTC

03:59 UTC is still the day before; 04:00 opens the new one. The first
hours of a month belong to the last day of the one before.
================
*/
func TestTodayTurnsAtFourUTC(t *testing.T) {
	cases := []struct {
		at       time.Time
		monthKey int
		day      int
	}{
		{utc(2026, 11, 26, 3, 59), 202611, 25},
		{utc(2026, 11, 26, 4, 0), 202611, 26},
		{utc(2026, 12, 1, 3, 59), 202611, 30},
		{utc(2026, 12, 1, 4, 0), 202612, 1},
		{utc(2027, 1, 1, 2, 0), 202612, 31},
		{utc(2027, 1, 1, 4, 0), 202701, 1},
		{time.Date(2026, 11, 26, 5, 30, 0, 0, time.FixedZone("UTC+2", 2*3600)), 202611, 25},
	}
	for _, tc := range cases {
		key, day := Today(tc.at)
		if key != tc.monthKey || day != tc.day {
			t.Fatalf("Today(%s) = %d/%d, want %d/%d", tc.at, key, day, tc.monthKey, tc.day)
		}
	}
	if got := DayStart(utc(2026, 11, 26, 3, 59)); !got.Equal(utc(2026, 11, 25, 4, 0)) {
		t.Fatalf("DayStart before 04:00 = %s", got)
	}
	if got := NextReset(utc(2026, 11, 26, 4, 0)); !got.Equal(utc(2026, 11, 27, 4, 0)) {
		t.Fatalf("NextReset at 04:00 = %s", got)
	}
}

/*
================
TestDaysIn
================
*/
func TestDaysIn(t *testing.T) {
	for key, want := range map[int]int{202601: 31, 202602: 28, 202802: 29, 202604: 30, 202612: 31} {
		if got := DaysIn(key); got != want {
			t.Fatalf("DaysIn(%d) = %d, want %d", key, got, want)
		}
	}
}

/*
================
TestTracksCountTheMonth

Accumulation counts the checked days; continuity is the longest run,
kept after a later gap.
================
*/
func TestTracksCountTheMonth(t *testing.T) {
	var m Month
	for _, day := range []int{1, 2, 3, 4, 5, 7, 8, 31} {
		m.Checked |= 1 << (day - 1)
	}
	if got := m.Accumulation(); got != 8 {
		t.Fatalf("accumulation %d, want 8", got)
	}
	if got := m.Continuity(); got != 5 {
		t.Fatalf("continuity %d, want 5", got)
	}
	if m.CheckedOn(6) || !m.CheckedOn(31) || m.CheckedOn(0) || m.CheckedOn(32) {
		t.Fatal("CheckedOn disagrees with the bits")
	}
	if (Month{}).Continuity() != 0 || (Month{Checked: 0xffffffff >> 1}).Continuity() != 31 {
		t.Fatal("continuity edges")
	}
}

/*
================
TestCheckInOncePerDay

A first check-in marks the day and persists across a reopen; a second
the same attendance day writes nothing; the next day adds its bit.
================
*/
func TestCheckInOncePerDay(t *testing.T) {
	dir := t.TempDir()
	c := &clock{at: utc(2026, 11, 26, 4, 0)}
	service := openAt(t, dir, c)

	if m, err := service.Current("acct-7"); err != nil || m != (Month{Key: 202611}) {
		t.Fatalf("empty month %+v, %v", m, err)
	}
	m, checked, err := service.CheckIn("acct-7")
	if err != nil || !checked || !m.CheckedOn(26) || m.Accumulation() != 1 {
		t.Fatalf("first check-in %+v, %v, %v", m, checked, err)
	}
	c.at = utc(2026, 11, 27, 3, 59)
	if _, checked, err := service.CheckIn("acct-7"); err != nil || checked {
		t.Fatalf("same-day check-in checked=%v, %v", checked, err)
	}
	c.at = utc(2026, 11, 27, 4, 0)
	if m, checked, err := service.CheckIn("acct-7"); err != nil || !checked || m.Continuity() != 2 {
		t.Fatalf("next-day check-in %+v, %v, %v", m, checked, err)
	}
	if m, _ := service.Current("acct-8"); m.Checked != 0 {
		t.Fatalf("another account sees %+v", m)
	}
	if err := service.Close(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := service.CheckIn("acct-7"); !errors.Is(err, ErrClosed) {
		t.Fatalf("closed check-in %v", err)
	}

	reopened := openAt(t, dir, c)
	m, err = reopened.Current("acct-7")
	if err != nil || !m.CheckedOn(26) || !m.CheckedOn(27) || m.Accumulation() != 2 {
		t.Fatalf("reopened %+v, %v", m, err)
	}
	if _, _, err := reopened.CheckIn(""); err == nil {
		t.Fatal("an empty account checked in")
	}
}

/*
================
TestNewMonthStartsEmpty

The month turns at 04:00 UTC on the 1st; the old month's row stays
behind, and retention prunes it once it ages out.
================
*/
func TestNewMonthStartsEmpty(t *testing.T) {
	dir := t.TempDir()
	c := &clock{at: utc(2026, 12, 1, 3, 0)}
	service := openAt(t, dir, c)
	if m, _, err := service.CheckIn("acct-7"); err != nil || m.Key != 202611 || !m.CheckedOn(30) {
		t.Fatalf("late-night check-in %+v, %v", m, err)
	}
	c.at = utc(2026, 12, 1, 4, 0)
	m, err := service.Current("acct-7")
	if err != nil || m != (Month{Key: 202612}) {
		t.Fatalf("new month %+v, %v", m, err)
	}
	if m, checked, err := service.CheckIn("acct-7"); err != nil || !checked || m.Key != 202612 || !m.CheckedOn(1) {
		t.Fatalf("first of the month %+v, %v, %v", m, checked, err)
	}
	if err := service.Close(); err != nil {
		t.Fatal(err)
	}

	c.at = utc(2028, 1, 15, 12, 0)
	pruned := openAt(t, dir, c)
	var rows int
	if err := pruned.db.QueryRow(`SELECT COUNT(*) FROM attendance_account_months`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 1 {
		t.Fatalf("after retention %d rows, want only 202612", rows)
	}
}

/*
================
TestClaimTiersOnce

A claim needs the days, pays once, and Unclaim clears the bit for a
failed grant rollback. Continuity and accumulation are separate tracks.
================
*/
func TestClaimTiersOnce(t *testing.T) {
	c := &clock{at: utc(2026, 11, 10, 12, 0)}
	service := openAt(t, t.TempDir(), c)
	for day := 1; day <= 5; day++ {
		c.at = utc(2026, 11, day, 12, 0)
		if _, _, err := service.CheckIn("acct-7"); err != nil {
			t.Fatal(err)
		}
	}
	c.at = utc(2026, 11, 10, 12, 0)
	m, err := service.ClaimContinuity("acct-7", 0)
	if err != nil || m.ContinuityClaimed&1 == 0 || m.Continuity() != 5 {
		t.Fatalf("continuity claim %+v, %v", m, err)
	}
	if _, err := service.ClaimContinuity("acct-7", 0); !errors.Is(err, ErrAlreadyClaimed) {
		t.Fatalf("repeat continuity %v", err)
	}
	if _, err := service.ClaimContinuity("acct-7", 1); !errors.Is(err, ErrNotEarned) {
		t.Fatalf("uneared continuity tier 1 %v", err)
	}
	if _, err := service.ClaimContinuity("acct-7", 99); !errors.Is(err, ErrBadTier) {
		t.Fatalf("bad continuity tier %v", err)
	}

	m, err = service.ClaimAccumulation("acct-7", 0)
	if err != nil || m.AccumulationClaimed&1 == 0 {
		t.Fatalf("accumulation claim %+v, %v", m, err)
	}
	if _, err := service.ClaimAccumulation("acct-7", 0); !errors.Is(err, ErrAlreadyClaimed) {
		t.Fatalf("repeat accumulation %v", err)
	}
	if err := service.UnclaimAccumulation("acct-7", m.Key, 0); err != nil {
		t.Fatal(err)
	}
	m, err = service.Current("acct-7")
	if err != nil || m.AccumulationClaimed&1 != 0 || m.ContinuityClaimed&1 == 0 {
		t.Fatalf("after unclaim %+v, %v", m, err)
	}
}

/*
================
TestUnclaimRollsBackTheClaimedMonth

A grant refused across the 04:00 UTC turn of the 1st rolls back the
month the claim marked, and leaves the new month untouched.
================
*/
func TestUnclaimRollsBackTheClaimedMonth(t *testing.T) {
	c := &clock{at: time.Date(2026, 11, 1, 5, 0, 0, 0, time.UTC)}
	service := openAt(t, t.TempDir(), c)
	for day := 1; day <= 5; day++ {
		c.at = time.Date(2026, 11, day, 5, 0, 0, 0, time.UTC)
		if _, _, err := service.CheckIn("acct-7"); err != nil {
			t.Fatal(err)
		}
	}
	claimed, err := service.ClaimAccumulation("acct-7", 0)
	if err != nil {
		t.Fatal(err)
	}
	c.at = time.Date(2026, 12, 1, 4, 0, 0, 0, time.UTC)
	if _, _, err := service.CheckIn("acct-7"); err != nil {
		t.Fatal(err)
	}
	if err := service.UnclaimAccumulation("acct-7", claimed.Key, 0); err != nil {
		t.Fatal(err)
	}
	var bitsLeft uint8
	if err := service.db.QueryRow(`SELECT accumulation_claimed FROM attendance_account_months
WHERE account_id = 'acct-7' AND month_key = 202611`).Scan(&bitsLeft); err != nil || bitsLeft != 0 {
		t.Fatalf("November claim bits %d, %v; want 0", bitsLeft, err)
	}
	december, err := service.Current("acct-7")
	if err != nil || december.Key != 202612 || december.Checked != 1 || december.AccumulationClaimed != 0 {
		t.Fatalf("December %+v, %v", december, err)
	}
}

/*
================
TestTierRewardTables

Every tier pays the owner's list (2026-12-05), item by item with its
count; Rewards hands out a copy and nil for an unknown tier.
================
*/
func TestTierRewardTables(t *testing.T) {
	type want struct {
		days    int
		rewards []RewardItem
	}
	continuity := []want{
		{3, []RewardItem{{"ITEM_ETC_E060517_SUMMON_PARTY_SCROLL", 5}}},
		{8, []RewardItem{{"ITEM_ETC_E060517_MON_GENERATION_BOX", 6}}},
		{16, []RewardItem{{"ITEM_MALL_HWAN", 6}}},
		{23, []RewardItem{{"ITEM_COS_P_EXTENSION", 1}}},
		{30, []RewardItem{{"ITEM_ETC_E060517_MON_GENERATION_BOX", 12}}},
	}
	accumulation := []want{
		{5, []RewardItem{{"ITEM_MALL_GACHA_CARD", 3}}},
		{10, []RewardItem{{"ITEM_MALL_REVERSE_RETURN_SCROLL", 11}}},
		{15, []RewardItem{{"ITEM_ETC_E051123_AGILITY_SCROLL", 10}}},
		{21, []RewardItem{{"ITEM_ETC_E060517_MON_GENERATION_BOX", 6}}},
		{27, []RewardItem{{"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS", 1}}},
	}
	for _, track := range []struct {
		continuity bool
		tiers      []Tier
		want       []want
	}{{true, ContinuityTiers[:], continuity}, {false, AccumulationTiers[:], accumulation}} {
		if len(track.tiers) != len(track.want) {
			t.Fatalf("continuity=%v: %d tiers, want %d", track.continuity, len(track.tiers), len(track.want))
		}
		for i, w := range track.want {
			if track.tiers[i].Days != w.days || !reflect.DeepEqual(Rewards(track.continuity, i), w.rewards) {
				t.Fatalf("continuity=%v tier %d: %d days %+v, want %d %+v", track.continuity, i,
					track.tiers[i].Days, Rewards(track.continuity, i), w.days, w.rewards)
			}
		}
	}
	copied := Rewards(true, 2)
	copied[0].Count = 99
	if ContinuityTiers[2].Rewards[0].Count != 6 {
		t.Fatal("Rewards handed out the table itself")
	}
	if Rewards(true, -1) != nil || Rewards(false, len(AccumulationTiers)) != nil {
		t.Fatal("an unknown tier paid something")
	}
}

/*
================
TestOneMonthPerAccount

The month is the account's: a check-in by one character's account is
today checked for every character of it, and a tier the account
received cannot be received again; another account is untouched.
================
*/
func TestOneMonthPerAccount(t *testing.T) {
	c := &clock{at: utc(2026, 12, 1, 12, 0)}
	service := openAt(t, t.TempDir(), c)
	for day := 1; day <= 3; day++ {
		c.at = utc(2026, 12, day, 12, 0)
		if _, checked, err := service.CheckIn("acct-7"); err != nil || !checked {
			t.Fatalf("day %d check-in %v, %v", day, checked, err)
		}
		if _, checked, err := service.CheckIn("acct-7"); err != nil || checked {
			t.Fatalf("day %d second check-in by the same account checked=%v, %v", day, checked, err)
		}
	}
	if _, err := service.ClaimContinuity("acct-7", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := service.ClaimContinuity("acct-7", 0); !errors.Is(err, ErrAlreadyClaimed) {
		t.Fatalf("second claim by the account %v", err)
	}
	if m, err := service.Current("acct-8"); err != nil || m.Checked != 0 || m.ContinuityClaimed != 0 {
		t.Fatalf("another account %+v, %v", m, err)
	}
	if _, err := service.Current(""); !errors.Is(err, ErrNoAccount) {
		t.Fatalf("empty account read %v", err)
	}
	if _, err := service.ClaimAccumulation("", 0); !errors.Is(err, ErrNoAccount) {
		t.Fatalf("empty account claim %v", err)
	}
}

/*
================
writeFirstSchema

A ledger file as the first schema (#4756, keyed by character id) wrote
it, holding rows.
================
*/
func writeFirstSchema(t *testing.T, dir string, rows string) {
	t.Helper()
	old, err := sql.Open("sqlite", filepath.Join(dir, FileName))
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	if _, err := old.Exec(`CREATE TABLE attendance_months (
	character_id         INTEGER NOT NULL,
	month_key            INTEGER NOT NULL,
	checked_bits         INTEGER NOT NULL DEFAULT 0,
	continuity_claimed   INTEGER NOT NULL DEFAULT 0,
	accumulation_claimed INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (character_id, month_key)
);
INSERT INTO attendance_months VALUES ` + rows); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestFoldCharacterMonthsMergesAnAccount

A first-schema file opens, and the fold moves its rows to accounts:
two characters of acct-7 become one month with both their days, and
their old claims are dropped, so every tier can be received again with
the new rewards (the owner's "start December fresh", 2026-12-05); a
character the store does not know keeps its row for a later pass; a
row past retention is dropped; a second pass changes nothing.
================
*/
func TestFoldCharacterMonthsMergesAnAccount(t *testing.T) {
	dir := t.TempDir()
	// Character 7 checked 1..3 and took continuity tier 0; character 8
	// (same account) checked 4..5 and took accumulation tier 0;
	// character 99 is unknown; the 202501 row is past retention.
	writeFirstSchema(t, dir, `(7, 202612, 7, 1, 0), (8, 202612, 24, 0, 1), (99, 202612, 1, 0, 0), (7, 202501, 1, 0, 0)`)
	c := &clock{at: utc(2026, 12, 5, 12, 0)}
	service := openAt(t, dir, c)
	if m, err := service.Current("acct-7"); err != nil || m != (Month{Key: 202612}) {
		t.Fatalf("before the fold %+v, %v", m, err)
	}
	accounts := map[int64]string{7: "acct-7", 8: "acct-7"}
	accountOf := func(id int64) string { return accounts[id] }
	result, err := service.FoldCharacterMonths(accountOf)
	if err != nil || result != (FoldResult{Folded: 2, Kept: 1}) {
		t.Fatalf("fold %+v, %v", result, err)
	}
	m, err := service.Current("acct-7")
	want := Month{Key: 202612, Checked: 31}
	if err != nil || m != want {
		t.Fatalf("folded month %+v, %v; want %+v", m, err, want)
	}
	var left int
	if err := service.db.QueryRow(`SELECT COUNT(*) FROM attendance_months`).Scan(&left); err != nil || left != 1 {
		t.Fatalf("first-schema rows left %d, %v; want the unknown character's", left, err)
	}
	if again, err := service.FoldCharacterMonths(accountOf); err != nil || again != (FoldResult{Kept: 1}) {
		t.Fatalf("second pass %+v, %v", again, err)
	}
	if m, _ := service.Current("acct-7"); m != want {
		t.Fatalf("second pass changed the month %+v", m)
	}
	if claimed, err := service.ClaimContinuity("acct-7", 0); err != nil || claimed.ContinuityClaimed != 1 {
		t.Fatalf("a tier an old claim covered is not claimable with the new rewards: %+v, %v", claimed, err)
	}
	if again, err := service.FoldCharacterMonths(accountOf); err != nil || again != (FoldResult{Kept: 1}) {
		t.Fatalf("pass after a claim %+v, %v", again, err)
	}
	if m, _ := service.Current("acct-7"); m.ContinuityClaimed != 1 {
		t.Fatalf("a later pass undid a new claim %+v", m)
	}

	accounts[99] = "acct-99"
	if last, err := service.FoldCharacterMonths(accountOf); err != nil || last != (FoldResult{Folded: 1}) {
		t.Fatalf("last pass %+v, %v", last, err)
	}
	if err := service.db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'attendance_months'`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("emptied first-schema table still present (%d, %v)", left, err)
	}
	if result, err := service.FoldCharacterMonths(accountOf); err != nil || result != (FoldResult{}) {
		t.Fatalf("fold without the old table %+v, %v", result, err)
	}
	if err := service.Close(); err != nil {
		t.Fatal(err)
	}
	if m, err := openAt(t, dir, c).Current("acct-99"); err != nil || m.Checked != 1 {
		t.Fatalf("reopened %+v, %v", m, err)
	}
}
