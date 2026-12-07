/*
===========================================================================

vpnblock_test.go - the address lists: parsing, lookup, modes and reload

===========================================================================
*/
package vpnblock

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/testsupport/wait"
)

/*
================
writeList
================
*/
func writeList(t *testing.T, dir, name string, lines ...string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	return path
}

/*
================
mustLoad
================
*/
func mustLoad(t *testing.T, config Config) *List {
	t.Helper()
	list, err := Load(config)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	return list
}

/*
================
TestConfigFromEnvReadsTheSwitch
================
*/
func TestConfigFromEnvReadsTheSwitch(t *testing.T) {
	sep := string(os.PathListSeparator)
	rows := []struct {
		name    string
		env     map[string]string
		mode    Mode
		lists   int
		wantErr bool
	}{
		{name: "unset is off", env: map[string]string{}, mode: ModeOff},
		{name: "off", env: map[string]string{EnvMode: "off", EnvLists: "a"}, mode: ModeOff},
		{name: "log", env: map[string]string{EnvMode: "log", EnvLists: "a"}, mode: ModeLog, lists: 1},
		{name: "on with two lists", env: map[string]string{EnvMode: " ON ", EnvLists: "a" + sep + " b " + sep}, mode: ModeOn, lists: 2},
		{name: "on without a list", env: map[string]string{EnvMode: "on"}, wantErr: true},
		{name: "a typo refuses to start", env: map[string]string{EnvMode: "yes", EnvLists: "a"}, wantErr: true},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			config, err := ConfigFromEnv(func(key string) string { return row.env[key] })
			if row.wantErr {
				if err == nil {
					t.Fatalf("ConfigFromEnv = %+v, want an error", config)
				}
				return
			}
			if err != nil {
				t.Fatalf("ConfigFromEnv: %v", err)
			}
			if config.Mode != row.mode || len(config.Lists) != row.lists {
				t.Fatalf("ConfigFromEnv = mode %s, %d lists; want %s, %d", config.Mode, len(config.Lists), row.mode, row.lists)
			}
		})
	}
}

/*
================
TestOffRefusesNothing
================
*/
func TestOffRefusesNothing(t *testing.T) {
	list := mustLoad(t, Config{Mode: ModeOff, Lists: []string{"never-read"}})
	if list != nil {
		t.Fatalf("Load(off) = %v, want nil", list)
	}
	if list.Refuses("203.0.113.9") || list.Mode() != ModeOff {
		t.Fatal("a nil list refused an address or reported a mode")
	}
}

/*
================
TestOnRefusesListedAddressesInEveryForm
================
*/
func TestOnRefusesListedAddressesInEveryForm(t *testing.T) {
	dir := t.TempDir()
	lists := []string{
		writeList(t, dir, "mullvad.txt", "# Mullvad relays", "185.65.134.10", "2a03:1b20::/32"),
		writeList(t, dir, "hosting.txt", "198.51.100.0/24   # a hosting range", "not-an-address", ""),
	}
	allow := []string{writeList(t, dir, "allow.txt", "198.51.100.77")}
	list := mustLoad(t, Config{Mode: ModeOn, Lists: lists, Allow: allow})

	rows := []struct {
		address string
		refused bool
	}{
		{"185.65.134.10", true},
		{"185.65.134.10:41000", true},
		{"::ffff:185.65.134.10", true},
		{"185.65.134.11", false},
		{"198.51.100.0", true},
		{"198.51.100.255", true},
		{"198.51.101.0", false},
		{"198.51.100.77", false}, // the allow list wins
		{"[2a03:1b20:1:f011::a01f]:443", true},
		{"2a03:1b21::1", false},
		{"", false},
		{"garbage", false},
	}
	for _, row := range rows {
		if got := list.Refuses(row.address); got != row.refused {
			t.Errorf("Refuses(%q) = %v, want %v", row.address, got, row.refused)
		}
	}
}

/*
================
TestLogModeRefusesNothing
================
*/
func TestLogModeRefusesNothing(t *testing.T) {
	path := writeList(t, t.TempDir(), "tor.txt", "192.0.2.1")
	list := mustLoad(t, Config{Mode: ModeLog, Lists: []string{path}})
	if list.Refuses("192.0.2.1") {
		t.Fatal("log mode refused a listed address")
	}
}

/*
================
TestRangesMergeAndKeepTheirEdges

Overlapping, touching and nested ranges collapse into one, and the
merged edges still hold exactly: one past either end is not listed.
================
*/
func TestRangesMergeAndKeepTheirEdges(t *testing.T) {
	path := writeList(t, t.TempDir(), "ranges.txt",
		"10.0.0.0/25", "10.0.0.128/25", "10.0.0.64/26", "10.0.1.0", "255.255.255.255", "::/128")
	list := mustLoad(t, Config{Mode: ModeOn, Lists: []string{path}})
	if blocked, _ := list.Counts(); blocked != 3 {
		t.Fatalf("merged ranges = %d, want 3 (10.0.0.0-10.0.1.0, 255.255.255.255, ::)", blocked)
	}
	for address, refused := range map[string]bool{
		"9.255.255.255": false, "10.0.0.0": true, "10.0.0.200": true, "10.0.1.0": true,
		"10.0.1.1": false, "255.255.255.255": true, "::": true, "::1": false,
	} {
		if got := list.Refuses(address); got != refused {
			t.Errorf("Refuses(%q) = %v, want %v", address, got, refused)
		}
	}
}

/*
================
TestReloadSwapsListsAndKeepsThemOnFailure
================
*/
func TestReloadSwapsListsAndKeepsThemOnFailure(t *testing.T) {
	dir := t.TempDir()
	path := writeList(t, dir, "list.txt", "192.0.2.1")
	list := mustLoad(t, Config{Mode: ModeOn, Lists: []string{path}})

	writeList(t, dir, "list.txt", "192.0.2.2")
	if err := list.Reload(); err != nil {
		t.Fatalf("Reload: %v", err)
	}
	if list.Refuses("192.0.2.1") || !list.Refuses("192.0.2.2") {
		t.Fatal("Reload did not swap in the new list")
	}

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := list.Reload(); err == nil {
		t.Fatal("Reload of a missing file succeeded")
	}
	if !list.Refuses("192.0.2.2") {
		t.Fatal("a failed reload dropped the previous list")
	}
}

/*
================
TestLoadFailsOnAMissingFile
================
*/
func TestLoadFailsOnAMissingFile(t *testing.T) {
	if _, err := Load(Config{Mode: ModeOn, Lists: []string{filepath.Join(t.TempDir(), "absent.txt")}}); err == nil {
		t.Fatal("Load of a missing list succeeded")
	}
}

/*
================
TestRunReloadsOnEveryTick
================
*/
func TestRunReloadsOnEveryTick(t *testing.T) {
	dir := t.TempDir()
	path := writeList(t, dir, "list.txt", "192.0.2.1")
	list := mustLoad(t, Config{Mode: ModeOn, Lists: []string{path}})
	ctx, cancel := context.WithCancel(context.Background())
	ticks := make(chan time.Time)
	done := make(chan struct{})
	go func() {
		list.Run(ctx, ticks)
		close(done)
	}()

	writeList(t, dir, "list.txt", "192.0.2.9")
	ticks <- time.Now()
	wait.Eventually(t, 5*time.Second, "the tick reloads the list", func() bool {
		return list.Refuses("192.0.2.9")
	})
	cancel()
	<-done
}
