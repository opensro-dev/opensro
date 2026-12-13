// The GM's fixed, chat-only invitation to ranked 1v1.
package chat

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/transport"
)

const duelAdCommand = "/pvp-ad"

// Consume a public command before history, item links and room delivery.
func (rt *Runtime) handleDuelAd(s *transport.Session, c *enterworld.Character, division string, payload []byte) bool {
	if len(payload) == 0 || (payload[0] != ChatTypeAll && payload[0] != ChatTypeGM) {
		return false
	}
	req, err := DecodeChatRequestWithLinks(payload)
	if err != nil {
		return false
	}
	answer, handled := rt.duelAd(c, division, req.Message)
	if !handled {
		return false
	}
	_ = s.Send(OpChatAck, EncodeChatAckSuccess(req.ChatType, req.Second))
	if answer != "" {
		_ = s.Send(OpChatBroadcast, HonorAnswer(answer))
	}
	return true
}

// Only the authenticated character carries authority. Chat type is user input.
func (rt *Runtime) duelAd(c *enterworld.Character, division, message string) (string, bool) {
	line := strings.TrimSpace(message)
	if !strings.HasPrefix(line, "/") {
		return "", false
	}
	fields := strings.Fields(line)
	if !strings.EqualFold(fields[0], duelAdCommand) {
		return "", false
	}
	if c == nil || !c.GMPrivilege {
		return "GM privilege required.", true
	}
	if len(fields) != 1 {
		return "Usage: /pvp-ad", true
	}
	if rt.AdvertiseDuel == nil || !rt.AdvertiseDuel(division) {
		return "Ranked PvP is unavailable.", true
	}
	return "", true
}
