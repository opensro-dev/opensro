/*
===========================================================================

achievement_window.go - the Achievement page's ask and push (#6176)

The page asks when it opens (achievement.OpAchievementWindowRequest)
and gets the asker's snapshot; a completion pushes the snapshot again
after its door, so an open page follows (achievements.go). The body is
game/achievement's (wire.go).

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
achievementWindowFrame
================
*/
func achievementWindowFrame(c *enterworld.Character) wire.Frame {
	return wire.Frame{Opcode: achievement.OpAchievementWindowSnapshot, Payload: achievement.EncodeWindowSnapshot(c)}
}

/*
================
HandleAchievementWindowRequest

Answers the page's ask with the asker's snapshot. Nothing about the
ask can be refused: a table that carries nothing answers an empty page.
================
*/
func (rt *Runtime) HandleAchievementWindowRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil {
		return OpResult{DiagnosticRefusal: "achievement window refused"}
	}
	return OpResult{Frames: []wire.Frame{achievementWindowFrame(c)}}
}
