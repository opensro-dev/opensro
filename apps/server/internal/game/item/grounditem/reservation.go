/*
===========================================================================

reservation.go - a drop reserved to a list of characters

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22). A rank's drops belong, for the event's reservation,
to the characters the ranking froze at the kill, not to a live party:
nobody invited after the kill takes them, and a beneficiary who left
the party still may. Share is the party's item-share mode at the kill:
on, a pickup is handed round the beneficiaries by the reservation's own
cursor (the native rotation's rules, applied by the caller); off, the
picker keeps it. Every drop of one rank holds the same reservation, so
the rotation runs across them. Memory only, like OwnerExclusive: the
release (OwnerUntil) clears it, and a restart finds it gone with it.

===========================================================================
*/
package grounditem

import (
	"slices"
	"sync"
)

/*
================
Reservation
================
*/
type Reservation struct {
	members []uint32
	share   bool

	mu     sync.Mutex
	cursor int
}

/*
================
NewReservation

Reserves to members (character gids, in the order the rotation walks).
================
*/
func NewReservation(members []uint32, share bool) *Reservation {
	return &Reservation{members: slices.Clone(members), share: share}
}

/*
================
Reservation.Allows

Whether gid is a beneficiary; a nil reservation allows nobody.
================
*/
func (r *Reservation) Allows(gid uint32) bool {
	return r != nil && gid != 0 && slices.Contains(r.members, gid)
}

/*
================
Reservation.Share

The party's item-share mode at the kill.
================
*/
func (r *Reservation) Share() bool {
	return r != nil && r.share
}

/*
================
Reservation.Members

A copy of the beneficiaries, in rotation order.
================
*/
func (r *Reservation) Members() []uint32 {
	if r == nil {
		return nil
	}
	return slices.Clone(r.members)
}

/*
================
Reservation.Next

The next beneficiary eligible admits, after the last one served; false
when it admits none.
================
*/
func (r *Reservation) Next(eligible func(gid uint32) bool) (uint32, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for range r.members {
		gid := r.members[r.cursor%len(r.members)]
		r.cursor = (r.cursor + 1) % len(r.members)
		if eligible(gid) {
			return gid, true
		}
	}
	return 0, false
}

/*
================
Item.PresentedTo

The item as viewer is shown it: a beneficiary other than the owner
sees no owner, so its client (which offers a reserved drop only to its
owner and the owner's item-share party, and a pet's pickup likewise)
lets it pick the drop up; every other viewer sees the representative.
The server's own checks never read this copy.
================
*/
func (i Item) PresentedTo(viewer uint32) Item {
	if viewer != i.OwnerJID && i.Reserved.Allows(viewer) {
		i.OwnerJID = 0
	}
	return i
}
