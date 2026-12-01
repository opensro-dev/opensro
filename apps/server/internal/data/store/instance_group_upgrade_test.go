/*
===========================================================================

instance_group_upgrade_test.go - additive Forgotten World cooldown storage

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestInstanceGroupCooldownUpgradeAndRestart

A schema-61 record upgrades without losing its row; the new clock then
survives a commit and reopening the authority, independently of sockets.
================
*/
func TestInstanceGroupCooldownUpgradeAndRestart(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	s.Close()
	before := rowRecord(t, dir, "SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID)
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preInstanceGroupCooldownVersion)
	if _, err := UpgradeAuthority(dir, true); err != nil {
		t.Fatal(err)
	}
	after := rowRecord(t, dir, "SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID)
	if before != after {
		t.Fatal("upgrade rewrote an existing character")
	}
	s = openTest(t, dir, newTestClock())
	c = s.Characters().CharactersForDivision(testDivision)[0]
	want := domain.InstanceGroupCooldown{Layer: 0x1003f, Allocation: ^uint64(0) - 1, ExpiryUnixMs: 19_000_000}
	s.MutateCharacter(c, "instance-group-cooldown", func() {
		c.InstanceGroupCooldowns = map[string]domain.InstanceGroupCooldown{"GROUP_INS_GOD": want}
	})
	s.Close()
	s = openTest(t, dir, newTestClock())
	if got := s.Characters().CharactersForDivision(testDivision)[0].InstanceGroupCooldowns["GROUP_INS_GOD"]; got != want {
		t.Fatalf("restarted clock %+v, want %+v", got, want)
	}
}
