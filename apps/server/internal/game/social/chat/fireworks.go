/*
===========================================================================

fireworks.go - the /fireworks line (port-only, custom; SRO_FIREWORKS)

===========================================================================
*/

package chat

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/transport"
)

const fireworksCommand = "/fireworks"

/*
================
handleFireworks

Consumes an All line that is exactly the command; the answer goes to the
speaker alone, and an empty one says nothing. Unwired (the switch off), the
line is ordinary chat.
================
*/
func (rt *Runtime) handleFireworks(s *transport.Session, division string, c *enterworld.Character, payload []byte) bool {
	if rt.Fireworks == nil {
		return false
	}
	request, err := DecodeChatRequestWithLinks(payload)
	if err != nil || (request.ChatType != ChatTypeAll && request.ChatType != ChatTypeGM) ||
		!strings.EqualFold(strings.TrimSpace(request.Message), fireworksCommand) {
		return false
	}
	_ = s.Send(OpChatAck, EncodeChatAckSuccess(request.ChatType, request.Second))
	if answer := rt.Fireworks(division, c); answer != "" {
		_ = s.Send(OpChatBroadcast, HonorAnswer(answer))
	}
	return true
}
