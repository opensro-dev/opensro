/*
===========================================================================

jobwar_record_test.go - the Job War's record fields through the store

Port-only, not native (SRO_JOB_WAR). Marked event goods are ordinary
cargo rows whose trade owner is the run's marker, and a character's
paid payout keys (jobWarPaid, schema 64) ride its record: both survive a
restart, and the schema 64 step rewrites no older record.

===========================================================================
*/
package store

import (
	"errors"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/testsupport/tier"
)

// jobWarRecordRun is the run id the record tests mark goods and keys with.
const jobWarRecordRun = "20261124-2000-donwhang-hotan"

/*
================
reloadCharacter

The named character as a reopened store loads it.
================
*/
func reloadCharacter(t *testing.T, dir, name string) *domain.Character {
	t.Helper()
	reopened := openTest(t, dir, newTestClock())
	t.Cleanup(reopened.Close)
	for _, c := range reopened.Characters().CharactersForDivision(testDivision) {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("%s did not reload", name)
	return nil
}

/*
================
TestJobWarGoodsRecordRoundTrip

A transport's marked cargo rows reload with their marker (tradeOwner),
so a reconnect or a restart keeps the goods bound to their run.
================
*/
func TestJobWarGoodsRecordRoundTrip(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	c.ActiveCOS = &domain.CharacterCOS{GID: 77, RefObjID: 3914, Codename: "COS_T_DHORSE3", Container: &domain.COSContainer{
		Capacity: 4, Rows: []domain.InventoryRow{{Slot: 0, RefObjID: 2151, Codename: "ITEM_ETC_TRADE_WC_01",
			TypeFlags: 0x046c, StackCount: 20, TradeOwner: jobwar.Marker(jobWarRecordRun)}}}}
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	s.Close()
	loaded := reloadCharacter(t, dir, c.Name)
	if loaded.ActiveCOS == nil || loaded.ActiveCOS.Container == nil || len(loaded.ActiveCOS.Container.Rows) != 1 {
		t.Fatalf("cargo did not reload: %+v", loaded.ActiveCOS)
	}
	if run, ok := jobwar.ParseMarker(loaded.ActiveCOS.Container.Rows[0].TradeOwner); !ok || run != jobWarRecordRun {
		t.Fatalf("reloaded owner %q, want the run's marker", loaded.ActiveCOS.Container.Rows[0].TradeOwner)
	}
}

/*
================
TestJobWarPaidRecordRoundTrip

The paid keys a payment door appends persist with the record and
reload as they were written.
================
*/
func TestJobWarPaidRecordRoundTrip(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	keys := []string{jobWarRecordRun + "|1|hunter-base|1", jobWarRecordRun + "|1|hunter-kill|2"}
	s.MutateCharacter(c, "job-war-pay", func() { c.SetPaidJobWarKeys(append(c.PaidJobWarKeys(), keys...)) })
	s.Close()
	if got := reloadCharacter(t, dir, c.Name).PaidJobWarKeys(); !slices.Equal(got, keys) {
		t.Fatalf("reloaded keys %q, want %q", got, keys)
	}
}

/*
================
TestJobWarUpgradeRewritesNothing

A schema 62 authority upgrades to 63 with its records untouched (the
paid keys are optional and absent: nothing was paid); a second upgrade
has nothing to do.
================
*/
func TestJobWarUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-62 authority upgrades to 63 with its records untouched")
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	var before string
	if err := s.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preJobWarVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, newTestClock())
	var after string
	if err := reopened.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatal("the upgrade rewrote the character")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
}
