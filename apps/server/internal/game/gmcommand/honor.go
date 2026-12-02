/*
===========================================================================

honor.go - the /HONOR GM command (Activity Honor tooling)

Port-only, not native (SRO_ACTIVITY_HONOR): staff with the economy grant
award honor points, read a character's honor, or run the current
period's evaluation now, so the ranking and the buffs can be checked
without waiting for an activity or the 00:00/12:00 UTC schedule. The
lane only carries the text; the owner (sro-gameworld's lane owner,
over game/honor) parses it, so the command answers "off" on a native
shard.

===========================================================================
*/
package gmcommand

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
HonorControl

The owner of /HONOR. HonorGM answers the GM's text with the line to
show and whether it acted.
================
*/
type HonorControl interface {
	HonorGM(division, gm, text string) (string, bool)
}

/*
================
handleHonor
================
*/
func handleHonor(divisionID string, sender *enterworld.Character, request Request, status []BodyStatusCommands) Outcome {
	if len(status) == 0 {
		return Outcome{Ack: EncodeModerationReply(AckResultFail, SubHonor, "honor unavailable"), Refusal: "honor-unavailable"}
	}
	owner, ok := status[0].(HonorControl)
	if !ok {
		return Outcome{Ack: EncodeModerationReply(AckResultFail, SubHonor, "honor unavailable"), Refusal: "honor-unavailable"}
	}
	text, acted := owner.HonorGM(divisionID, sender.Name, request.Text)
	if !acted {
		return Outcome{Ack: EncodeModerationReply(AckResultFail, SubHonor, text), Refusal: "honor-refused: " + text}
	}
	log.WithFields(log.Fields{"gm": sender.Name, "division": divisionID, "command": request.Text, "result": text}).Info("gmcommand: /HONOR")
	return Outcome{Ack: EncodeModerationReply(AckResultOK, SubHonor, text)}
}
