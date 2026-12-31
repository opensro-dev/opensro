/*
===========================================================================

register.go - the authenticated GM command hub boundary and diagnostics

Privilege denials retain the rate-limited audit path. Detailed diagnostic
payloads are bounded and are emitted only for privileged requests.

===========================================================================
*/
package gmcommand

import (
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/transport"
)

const gmPayloadLogBytes = 64

// Register wires the GM command lane's 0x75B6 handler onto the hub. Called
// from wiring.go with the SAME deps/presence instances every other lane
// captures, after the store collaborators are assigned. 0x75B6 registers
// exactly once and no other lane touches 0x75B6/0xB5B6 (survey date
// 2026-07-29).
/*
================
Register
================
*/
func Register(hub *transport.Hub, deps Dependencies, presence PresenceView, status ...BodyStatusCommands) {
	RegisterWithNotices(hub, deps, presence, nil, status...)
}

/*
================
RegisterWithNotices

Share the public chat admission lock on shards with a history owner.
================
*/
func RegisterWithNotices(hub *transport.Hub, deps Dependencies, presence PresenceView, public *chat.Runtime, status ...BodyStatusCommands) {
	hub.Handle(OpGmCommand, gmCommandHubHandler(hub, deps, presence, public, status...))
}

/*
================
noticeRecipient

Who sees a /NOTICE line: a live, world-ready session of the GM's division
(the same cohort the chat lane's public lines reach).
================
*/
func noticeRecipient(s *transport.Session, divisionID string) bool {
	division, bound := s.DivisionID()
	return bound && division == divisionID && s.WorldReady() && !s.Evicted()
}

// gmCommandHubHandler adapts HandleGmCommand onto the hub: resolve the bound
// character through the session identity keys (never a client-supplied
// name), gate on GMPrivilege inside HandleGmCommand, and answer the sender
// with the 0xB5B6 ack. A nil Ack stays silent on the wire (an unprivileged
// sender, a decode refusal, or a bound-character miss).
/*
================
gmCommandHubHandler
================
*/
func gmCommandHubHandler(hub *transport.Hub, deps Dependencies, presence PresenceView, public *chat.Runtime, status ...BodyStatusCommands) transport.HandlerFunc {
	audit := newPrivilegeAudit()
	return func(s *transport.Session, opcode uint16, payload []byte) {
		character, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("gmcommand: 0x%04X from unbound session %d discarded", opcode, s.ID)
			return
		}
		outcome := HandleGmCommand(deps, presence, divisionID, character, payload, status...)
		logGMRequest(opcode, character.Name, payload, outcome)
		if outcome.PrivilegeDenied {
			audit.deny(divisionID, character.Name, s.ID, len(payload), time.Now())
		} else if outcome.Refusal != "" {
			log.Debugf("gmcommand: 0x75B6 refused for %s: %s", character.Name, outcome.Refusal)
		}
		if outcome.Ack != nil {
			_ = s.Send(OpGmCommandAck, outcome.Ack)
		}
		for _, extra := range outcome.ExtraAcks {
			_ = s.Send(OpGmCommandAck, extra)
		}
		if outcome.Notice != nil && public != nil {
			public.PublishAnnouncement(divisionID, outcome.Notice)
			return
		}
		if outcome.Notice != nil {
			hub.BroadcastFunc(func(peer *transport.Session) bool { return noticeRecipient(peer, divisionID) },
				chat.OpChatBroadcast, outcome.Notice)
		}
	}
}

/*
================
logGMRequest

Never bypass the privilege audit's flood limit for a denied sender. A GM's
bounded preview keeps the discriminator and ordinary argument bytes visible.
================
*/
func logGMRequest(opcode uint16, name string, payload []byte, outcome Outcome) {
	if outcome.PrivilegeDenied {
		return
	}
	log.Infof("gmcommand: 0x%04X from %s payload=% X bytes=%d ack=%v refusal=%q", opcode, name, payload[:min(len(payload), gmPayloadLogBytes)], len(payload), outcome.Ack, outcome.Refusal)
}
