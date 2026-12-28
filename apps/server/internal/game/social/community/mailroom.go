/*
===========================================================================

mailroom.go - a recipient hears of letters in the order they are stored

A letter has no id on the wire: a read or a delete names its place in the
mailbox (letter.go's index contract). So the list a client builds from the
0xB3CD list and the 0x3F9A pushes must be the stored one, row for row, or a
delete erases a different letter.

Two senders to one mailbox run on two sessions. Storing and pushing are two
steps, so the mailroom's lock makes them one: the push order is the store
order. The lock is the letter lane's own, never the store's, and a Send only
queues, so nothing waits on the network under it.

A list is a snapshot, so it goes out under the same lock, and only to a
session the pushes already reach (Relist).

===========================================================================
*/
package community

import (
	"sync"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/transport"
)

/*
================
Mailroom
================
*/
type Mailroom struct {
	// mu holds from storing a letter until its push is queued, and from
	// reading a mailbox until its list is queued.
	mu       sync.Mutex
	deps     Dependencies
	presence Presence
}

/*
================
Mailroom.notify

Queues one stored letter's push to its recipient, if online. An offline
recipient, or one still loading, gets it with their next list. Caller
holds mu since before the letter was stored.
================
*/
func (room *Mailroom) notify(divisionID, recipient string, push []byte) {
	if peer, online := presenceSession(room.presence, divisionID, recipient); online {
		_ = peer.Send(OpFriendLetterEventPush, push)
	}
}

/*
================
Mailroom.Relist

Sends the whole mailbox again, to a session letters are pushed to; any
other session is left alone.

The entry batch carries the list too, but pushes reach a character only
once their world is bound, a whole loading screen later: a letter stored in
between was in neither. A resumed session is bound already, and a letter
stored while its replacement batch was built was in both.
================
*/
func (room *Mailroom) Relist(s *transport.Session, divisionID string, character *enterworld.Character) {
	letters := room.deps.LetterAuthority()
	if letters == nil || character == nil {
		return
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if bound, online := presenceSession(room.presence, divisionID, character.Name); !online || bound != s {
		return
	}
	_ = s.Send(OpLetterListAnswer, EncodeLetterListB3CD(MailboxListEntries(letters.Mailbox(divisionID, character.ID))))
}
