/*
===========================================================================

trade_delivery_upgrade_test.go - the schema 97 step (the Trade
Festival's trade run)

===========================================================================
*/
package store

import (
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/tier"
)

// preTradeDeliveryVersion is the schema before the trade run (96).
const preTradeDeliveryVersion = 96

/*
================
TestTradeDeliveryUpgradeRewritesNothing

A schema 96 authority upgrades to 97 with its records untouched (the
run is optional and absent, so every character reads with no run); a
second upgrade has nothing to do; a run written afterwards survives a
restart.
================
*/
func TestTradeDeliveryUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-96 authority upgrades to 97 with its records untouched")
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	var before string
	if err := s.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preTradeDeliveryVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	var after string
	if err := reopened.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatal("the upgrade rewrote the character")
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if loaded.TradeDelivery != nil {
		t.Fatalf("an upgraded character reads a run: %+v", loaded.TradeDelivery)
	}
	run := &domain.TradeDeliveryRun{Seq: 3, TransportRef: 3914, Generation: 2, Goods: []domain.TradeDeliveryGoods{{Codename: "ITEM_ETC_TRADE_CH_01", Count: 120}}}
	if !reopened.UpdateCharacter(loaded, "trade-load", func() bool {
		loaded.TradeDelivery = run
		return true
	}) {
		t.Fatal("the run was not written")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
	again := openTest(t, dir, clock)
	got := again.Characters().CharactersForDivision(testDivision)[0].TradeDelivery
	if got == nil || got.Seq != run.Seq || got.TransportRef != run.TransportRef || got.Generation != run.Generation ||
		len(got.Goods) != 1 || got.Goods[0] != run.Goods[0] {
		t.Fatalf("the run after a restart = %+v, want %+v", got, run)
	}
}
