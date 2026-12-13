/*
===========================================================================

duel_ad.go - Consume GM chat commands in chat before it can enter history.

===========================================================================
*/
package chat

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/transport"
)

// duelAdCommand is the only public chat form of the invitation.
const duelAdCommand = "/pvp-ad"
const caravanCommand = "/caravan"
const jobWarCommand = "/jobwar"
const caravanUsage = "Usage: /caravan start, stop, restart, debug or status"

/*
================
handleGMChat

Consume a public command before history, item links and room delivery.
================
*/
func (rt *Runtime) handleGMChat(s *transport.Session, c *enterworld.Character, division string, payload []byte) bool {
	if len(payload) == 0 || (payload[0] != ChatTypeAll && payload[0] != ChatTypeGM) {
		return false
	}
	req, err := DecodeChatRequestWithLinks(payload)
	if err != nil {
		return false
	}
	answer, handled := rt.gmChat(c, division, req.Message)
	if !handled {
		return false
	}
	_ = s.Send(OpChatAck, EncodeChatAckSuccess(req.ChatType, req.Second))
	if answer != "" {
		_ = s.Send(OpChatBroadcast, HonorAnswer(answer))
	}
	return true
}

/*
================
gmChat

Only the authenticated character carries authority. Chat type is user input.
================
*/
func (rt *Runtime) gmChat(c *enterworld.Character, division, message string) (string, bool) {
	line := strings.TrimSpace(message)
	if !strings.HasPrefix(line, "/") {
		return "", false
	}
	fields := strings.Fields(line)
	command := strings.ToLower(fields[0])
	if command != duelAdCommand && command != caravanCommand && command != jobWarCommand {
		return "", false
	}
	if c == nil || !c.GMPrivilege {
		return "GM privilege required.", true
	}
	if command == caravanCommand || command == jobWarCommand {
		if len(fields) != 2 {
			return caravanUsage, true
		}
		op := strings.ToLower(fields[1])
		if op != "start" && op != "stop" && op != "restart" && op != "debug" && op != "status" {
			return caravanUsage, true
		}
		if rt.JobWarCommand == nil {
			return "Job War is unavailable.", true
		}
		return rt.JobWarCommand(division, c.Name, c.ID, op), true
	}
	if len(fields) != 1 {
		return "Usage: /pvp-ad", true
	}
	if rt.AdvertiseDuel == nil || !rt.AdvertiseDuel(division) {
		return "Ranked PvP is unavailable.", true
	}
	return "", true
}
