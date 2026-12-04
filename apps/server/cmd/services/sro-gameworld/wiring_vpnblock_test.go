/*
===========================================================================

wiring_vpnblock_test.go - the SRO_VPN_BLOCK switch at GameWorld start

Off installs nothing (the native posture); log and on install the lists
the Run group reloads; a mistyped switch or an unreadable list stops the
start instead of leaving the door silently open.

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/platform/vpnblock"
)

/*
================
TestInstallVPNBlockFollowsTheSwitch
================
*/
func TestInstallVPNBlockFollowsTheSwitch(t *testing.T) {
	list := filepath.Join(t.TempDir(), "mullvad.txt")
	if err := os.WriteFile(list, []byte("185.65.134.10\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	rows := []struct {
		name    string
		mode    string
		lists   string
		want    vpnblock.Mode
		wantErr bool
	}{
		{name: "unset", mode: "", lists: list, want: vpnblock.ModeOff},
		{name: "log", mode: "log", lists: list, want: vpnblock.ModeLog},
		{name: "on", mode: "on", lists: list, want: vpnblock.ModeOn},
		{name: "typo", mode: "yes", lists: list, wantErr: true},
		{name: "missing list", mode: "on", lists: filepath.Join(t.TempDir(), "absent.txt"), wantErr: true},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			t.Setenv(vpnblock.EnvMode, row.mode)
			t.Setenv(vpnblock.EnvLists, row.lists)
			t.Setenv(vpnblock.EnvAllow, "")
			application := &gameWorldApplication{}
			err := installVPNBlock(application, bootTestTransport(t))
			if row.wantErr {
				if err == nil {
					t.Fatal("installVPNBlock accepted a bad configuration")
				}
				return
			}
			if err != nil {
				t.Fatalf("installVPNBlock: %v", err)
			}
			if got := application.vpnBlock.Mode(); got != row.want {
				t.Fatalf("installed mode = %s, want %s", got, row.want)
			}
			if refused := application.vpnBlock.Refuses("185.65.134.10"); refused != (row.want == vpnblock.ModeOn) {
				t.Fatalf("Refuses(listed) = %v in mode %s", refused, row.want)
			}
		})
	}
}
