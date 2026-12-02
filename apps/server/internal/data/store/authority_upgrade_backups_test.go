/*
===========================================================================

authority_upgrade_backups_test.go - the pre-upgrade copies are bounded

Each committed upgrade keeps a full copy of the authority; before #5038
none was ever removed and the owner's shard held 22. A validated upgrade
keeps the newest upgradeBackupsKept, its own always among them.

===========================================================================
*/
package store

import (
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

/*
================
TestUpgradeKeepsTheNewestBackups
================
*/
func TestUpgradeKeepsTheNewestBackups(t *testing.T) {
	dir := t.TempDir()
	start := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	names := []string{"a", "b", "c", "d", "e"}
	for i, name := range names {
		path := filepath.Join(dir, "state.before-upgrade-"+name+".db")
		if err := os.WriteFile(path, []byte(name), 0o600); err != nil {
			t.Fatal(err)
		}
		when := start.Add(time.Duration(i) * 24 * time.Hour)
		if err := os.Chtimes(path, when, when); err != nil {
			t.Fatal(err)
		}
	}
	// The copy this upgrade made, oldest by its clock, and an unrelated file.
	current := filepath.Join(dir, "state.before-upgrade-a.db")
	other := filepath.Join(dir, DBFileName)
	if err := os.WriteFile(other, []byte("live"), 0o600); err != nil {
		t.Fatal(err)
	}
	pruneUpgradeBackups(dir, current)
	left, err := filepath.Glob(filepath.Join(dir, "*"))
	if err != nil {
		t.Fatal(err)
	}
	for i := range left {
		left[i] = filepath.Base(left[i])
	}
	sort.Strings(left)
	want := []string{DBFileName, "state.before-upgrade-a.db", "state.before-upgrade-d.db", "state.before-upgrade-e.db"}
	sort.Strings(want)
	if len(left) != len(want) {
		t.Fatalf("left %v, want %v", left, want)
	}
	for i := range want {
		if left[i] != want[i] {
			t.Fatalf("left %v, want %v", left, want)
		}
	}
}
