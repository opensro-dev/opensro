/*
===========================================================================

training.go - private All chat commands for beta skill training

===========================================================================
*/
package chat

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

const (
	skillProgressCommand = "/sp"
	rebuildHelp          = "/rebuild"
)

/*
================
handleTrainingChat

Replies go to the bound session only. No target name or other channel
may select a character, and disabled commands keep ordinary chat routing.
A GM's All line arrives as chat type 3 (wire.go ChatTypeGM), so both types
count as All here, as handleGMChat reads them.
================
*/
func (rt *Runtime) handleTrainingChat(s *transport.Session, division string, c *enterworld.Character, payload []byte) bool {
	if rt.SkillProgress == nil && rt.ConfirmRebuild == nil {
		return false
	}
	request, err := DecodeChatRequestWithLinks(payload)
	if err != nil || (request.ChatType != ChatTypeAll && request.ChatType != ChatTypeGM) {
		return false
	}
	line := strings.TrimSpace(request.Message)
	var answers []string
	switch {
	case rt.SkillProgress != nil && strings.EqualFold(line, skillProgressCommand):
		answers = rt.SkillProgress(division, c)
	case rt.RebuildPending != nil && strings.EqualFold(line, rebuildHelp):
		// Help never confirms, even when sent by a macro.
		if rt.RebuildPending(division, c) {
			_ = s.Send(OpChatAck, EncodeChatAckSuccess(request.ChatType, request.Second))
			_ = s.Send(OpChatBroadcast, wire.GuideNotificationFrame(wire.RebuildPrompt).Payload)
			return true
		}
		answers = []string{wire.NoPendingRebuild}
	case rt.ConfirmRebuild != nil && strings.EqualFold(line, wire.RebuildCommand):
		answers = []string{rt.ConfirmRebuild(division, c)}
	default:
		return false
	}
	_ = s.Send(OpChatAck, EncodeChatAckSuccess(request.ChatType, request.Second))
	for _, answer := range answers {
		_ = s.Send(OpChatBroadcast, HonorAnswer(answer))
	}
	return true
}
