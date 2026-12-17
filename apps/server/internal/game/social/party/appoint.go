/*
===========================================================================

appoint.go - voluntary party master appoint (0x706E)

Port-only, later-native (v1.696): the current master names another
member. Success fans 0x3E58 type-9 LEADER DELEGATE to every sitting
member. The v1.150 client never composes 0x706E.

===========================================================================
*/
package party

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/transport"
)

/*
==================
handleAppoint

handleAppoint applies one 0x706E request: body {u32 memberId}. Refusals
are silent.
==================
*/
func (r *Runtime) handleAppoint(s *transport.Session, opcode uint16, payload []byte) {
	actor, divisionID, ok := r.sessionIdentity(s, opcode)
	if !ok {
		return
	}
	memberID, err := DecodePartyAppointRequest(payload)
	if err != nil {
		log.Debugf("party: 0x%04X malformed from %s: %v", opcode, actor.Name, err)
		return
	}
	successor, members, refusal := r.registry.Appoint(divisionID, actor.Name, memberID)
	if refusal != "" {
		log.Debugf("party: 0x706E (appoint) refused for %s: %s", actor.Name, refusal)
		return
	}
	delegate := EncodePartyDelegate3E58(successor.MemberID)
	for _, member := range members {
		if peer, online := r.sessionByName(divisionID, member.Name); online {
			_ = peer.Send(OpPartyUpdate, delegate)
		}
	}
	if r.PartyChanged != nil {
		for _, member := range members {
			r.PartyChanged(divisionID, member.Name)
		}
	}
	log.Debugf("party: %s appointed %s (member %d) as master", actor.Name, successor.Name, successor.MemberID)
}
