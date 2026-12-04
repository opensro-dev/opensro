/*
===========================================================================

wiring_vpnblock.go - the VPN and proxy lists at HELLO (port-only, not native)

Installs the SRO_VPN_BLOCK lists (internal/platform/vpnblock) as the
transport's address gate. Off, the native posture, installs nothing.
The Agent refuses the same lists at login with the native "IP" title
message; this gate catches the player who logged in from a clean
address and reconnects through a VPN, which would otherwise also slip
past the per-address session cap.

===========================================================================
*/
package main

import (
	"os"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/platform/vpnblock"
	"opensro.online/server/internal/transport"
)

/*
================
installVPNBlock

Reads the environment, loads the lists and installs the gate. A bad
switch value or an unreadable list fails the start: the operator asked
for a block and must not get a silent open door.
================
*/
func installVPNBlock(application *gameWorldApplication, ts *transport.Server) error {
	config, err := vpnblock.ConfigFromEnv(os.Getenv)
	if err != nil {
		return err
	}
	list, err := vpnblock.Load(config)
	if err != nil {
		return err
	}
	if list == nil {
		return nil
	}
	ts.Hub.SetAddressGate(list.Refuses)
	application.vpnBlock = list
	blocked, allowed := list.Counts()
	log.Infof("transport: VPN and proxy lists armed, mode %s: %d blocked ranges, %d allowed (%s, port-only, not native)",
		list.Mode(), blocked, allowed, vpnblock.EnvMode)
	return nil
}
