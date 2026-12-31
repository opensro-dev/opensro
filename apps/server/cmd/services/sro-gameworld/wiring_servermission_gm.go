/*
===========================================================================

wiring_servermission_gm.go - /MISSION, the Server Mission Engine's GM
console

Port-only, custom (SRO_SERVER_MISSIONS). The GM lane
(gmcommand/mission.go) has checked the world-control grant and carries
the typed text here; the engine (servermission/gm.go) parses and
applies it on its tick. Off, the command answers that the switch is
off.

===========================================================================
*/
package main

import "opensro.online/server/internal/game/servermission"

/*
================
ServerMissionGM
================
*/
func (owner gmLaneOwner) ServerMissionGM(division, gm, text string) (string, bool) {
	m := owner.missions
	if m == nil {
		return "server missions are off (" + servermission.EnvEnabled + ")", false
	}
	if division != m.division {
		return "server missions run on " + m.division + ", not " + division, false
	}
	return m.engine.GM(text)
}
