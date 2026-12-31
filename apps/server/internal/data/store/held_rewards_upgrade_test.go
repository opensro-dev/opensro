/*
===========================================================================

held_rewards_upgrade_test.go - the schema 105 step (rewards that wait for
bag room)

===========================================================================
*/
package store

import (
	"errors"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/tier"
)

// preHeldRewardsVersion is the schema before the waiting rewards (104).
const preHeldRewardsVersion = 104

/*
================
TestHeldRewardsUpgradeRewritesNothing

A schema 104 authority upgrades to 105 with its records untouched, and a
reward kept afterwards survives a restart.
================
*/
func TestHeldRewardsUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-104 authority upgrades to 105 with its records untouched")
	const recordQuery = "SELECT record FROM characters WHERE division = ? AND id = ?"
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	var before, after string
	if err := s.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preHeldRewardsVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	if err := reopened.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if before != after || loaded.HeldRewards != nil {
		t.Fatalf("the upgrade changed the character: %+v", loaded.HeldRewards)
	}
	want := domain.HeldReward{Source: "styria", Items: []domain.HeldRewardItem{{Codename: "ITEM_MALL_GACHA_CARD", Count: 1, CharacterBound: true}}}
	if !reopened.UpdateCharacter(loaded, "hold-reward", func() bool { return loaded.HoldReward(want) }) {
		t.Fatal("the reward was not written")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
	got := openTest(t, dir, clock).Characters().CharactersForDivision(testDivision)[0].HeldRewards
	if got == nil || !reflect.DeepEqual(*got, domain.HeldRewards{want}) {
		t.Fatalf("the reward after a restart = %+v, want %+v", got, want)
	}
}
