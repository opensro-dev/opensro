/*
===========================================================================

mission.go - the /MISSION GM command (Server Mission Engine tooling)

Port-only, custom (SRO_SERVER_MISSIONS): staff with the world-control
grant read and drive the division's mission cycle (the owner's F9
commands). The lane only carries the text; the owner (sro-gameworld's
lane owner, over game/servermission) parses it, so the command answers
"off" on a native shard. Every applied command is logged with the GM,
the division, the text and the result.

===========================================================================
*/
package gmcommand

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
ServerMissionControl

The owner of /MISSION. ServerMissionGM answers the GM's text with the
line to show and whether it acted.
================
*/
type ServerMissionControl interface {
	ServerMissionGM(division, gm, text string) (string, bool)
}

/*
================
handleServerMission
================
*/
func handleServerMission(divisionID string, sender *enterworld.Character, request Request, status []BodyStatusCommands) Outcome {
	if len(status) == 0 {
		return Outcome{Ack: EncodeModerationReply(AckResultFail, SubServerMission, "server missions unavailable"), Refusal: "mission-unavailable"}
	}
	owner, ok := status[0].(ServerMissionControl)
	if !ok {
		return Outcome{Ack: EncodeModerationReply(AckResultFail, SubServerMission, "server missions unavailable"), Refusal: "mission-unavailable"}
	}
	text, acted := owner.ServerMissionGM(divisionID, sender.Name, request.Text)
	if !acted {
		return Outcome{Ack: EncodeModerationReply(AckResultFail, SubServerMission, text), Refusal: "mission-refused: " + text}
	}
	log.WithFields(log.Fields{"gm": sender.Name, "division": divisionID, "command": request.Text, "result": text}).Info("gmcommand: /MISSION")
	return Outcome{Ack: EncodeModerationReply(AckResultOK, SubServerMission, text)}
}
