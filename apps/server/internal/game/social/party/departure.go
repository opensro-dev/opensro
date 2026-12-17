/*
===========================================================================

departure.go - publish party removal and automatic succession in wire order

===========================================================================
*/
package party

/*
==================
notifyDeparture

notifyDeparture pushes one member's removal to every remaining
pre-departure member: the type-3 frame first (the row removal +
reason toast), then the type-1 BROKEN when the departure dissolved
the remainder, or the type-9 LEADER DELEGATE naming the successor
when the leader left.
==================
*/
func (r *Runtime) notifyDeparture(divisionID string, outcome LeaveOutcome, leaveFrame []byte) {
	broken := EncodePartyBroken3E58()
	delegate := EncodePartyDelegate3E58(outcome.Successor.MemberID)
	for _, member := range outcome.Others {
		peer, online := r.sessionByName(divisionID, member.Name)
		if !online {
			continue
		}
		_ = peer.Send(OpPartyUpdate, leaveFrame)
		if outcome.Dissolved {
			_ = peer.Send(OpPartyUpdate, broken)
		} else if outcome.WasLeader {
			_ = peer.Send(OpPartyUpdate, delegate)
		}
	}
}
