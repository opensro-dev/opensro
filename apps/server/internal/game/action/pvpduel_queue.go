/*
===========================================================================

pvpduel_queue.go - the ranked duel's queue: join, leave, upkeep, match

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). A join is refused when
the character could not fight now (dead, trading, keeping a stall, in an
instance, an event or its application, mounted, below the PvP level
floor, in a job suit). 2v2 is the leader's join for a party of exactly
two, both able to fight. The upkeep re-checks every queued entry each
second, so a party change, a logout or a busy state drops it with a
notice, and the matcher pairs only entries that were able a moment ago.

===========================================================================
*/

package action

import (
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/pvpqueue"
	"opensro.online/server/internal/platform/pvprating"
)

/*
================
pvpDuelBlocked

Zero when the character may queue and fight now, else the refusal
code. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelBlocked(division string, c *enterworld.Character) uint8 {
	// The cape gets its own answer so the player knows what to take off
	// (owner, 2026-12-12: the busy notice never named the cape).
	if c != nil && rt.inFreeBattle(c) {
		return wire.PvpDuelRefuseCape
	}
	if code := rt.pvpDuelOccupied(division, c); code != 0 {
		return code
	}
	if c.Level == nil || *c.Level < playerCombatMinimumLevel {
		return wire.PvpDuelRefuseLevel
	}
	if enterworld.DressedJob(c) != 0 {
		return wire.PvpDuelRefuseJobSuit
	}
	return 0
}

/*
================
pvpDuelOccupied

Busy for a duel's fighter and its spectator alike: offline, outside the
arena's entry conditions (a cape aside: the queue refuses it on its own
and a spectator may wear one, owner 2026-12-12), trading, watching, or
signed up for the Battle Arena or the flag war. The caller holds the
division lock.
================
*/
func (rt *Runtime) pvpDuelOccupied(division string, c *enterworld.Character) uint8 {
	if c == nil {
		return wire.PvpDuelRefuseBusy
	}
	if _, online := rt.EntryPopulationLease(division, c.Name); !online {
		return wire.PvpDuelRefuseBusy
	}
	if !flagWarFieldReady(c) || !rt.battleArenaFree(division, c) {
		return wire.PvpDuelRefuseBusy
	}
	if rt.Exchanges != nil && rt.Exchanges.Trading(division, c.Name) || rt.pvpDuelWatching(c) {
		return wire.PvpDuelRefuseBusy
	}
	if rt.battleArena != nil && rt.battleArena.book.Has(division, c.Name) || rt.flagWarRegistered(division, c) {
		return wire.PvpDuelRefuseBusy
	}
	return 0
}

/*
================
pvpDuelPartner

The other member of the leader's party of exactly two, or the refusal
code: no party or another size, not the leader, or no partner record.
================
*/
func (rt *Runtime) pvpDuelPartner(division string, c *enterworld.Character) (*enterworld.Character, uint64, uint8) {
	gid := enterworld.ObjectIDForCharacter(c)
	party := rt.rewardPartyOf(division, gid)
	if party == nil || len(party.Members) != pvpDuelPartySize {
		return nil, 0, wire.PvpDuelRefuseParty
	}
	if party.LeaderID != gid {
		return nil, 0, wire.PvpDuelRefuseLeader
	}
	for _, member := range party.Members {
		if member == gid {
			continue
		}
		if partner := rt.findCharacterByGid(division, member); partner != nil {
			return partner, party.Order, 0
		}
	}
	return nil, 0, wire.PvpDuelRefusePartner
}

/*
================
pvpDuelJoin

Queues the character (1v1) or its party (2v2). The caller holds the
division lock.
================
*/
func (rt *Runtime) pvpDuelJoin(division string, c *enterworld.Character, mode int) OpResult {
	if !pvprating.ValidMode(mode) {
		return OpResult{DiagnosticRefusal: "pvp-duel-mode"}
	}
	if code := rt.pvpDuelBlocked(division, c); code != 0 {
		return pvpDuelRefusal(code)
	}
	members := []*enterworld.Character{c}
	var party uint64
	if mode == pvprating.Mode2v2 {
		partner, order, code := rt.pvpDuelPartner(division, c)
		if code != 0 {
			return pvpDuelRefusal(code)
		}
		if rt.pvpDuelBlocked(division, partner) != 0 {
			return pvpDuelRefusal(wire.PvpDuelRefusePartner)
		}
		members, party = append(members, partner), order
	}
	if code := rt.pvpDuelEnqueue(division, mode, party, members); code != 0 {
		return pvpDuelRefusal(code)
	}
	rt.announceDuelQueue(division, c, mode)
	for _, m := range members[1:] {
		rt.pvpDuelPush(division, m.Name, rt.pvpDuelStatusFrame(division, m.ID))
	}
	return OpResult{Frames: []wire.Frame{rt.pvpDuelStatusFrame(division, c.ID)}}
}

/*
================
pvpDuelEnqueue

Books the entry and seats its members; the refusal code when a member
is already queued or fighting.
================
*/
func (rt *Runtime) pvpDuelEnqueue(division string, mode int, party uint64, members []*enterworld.Character) uint8 {
	event := rt.pvpDuel
	entry := pvpqueue.Entry{Mode: mode, JoinedAt: rt.Now()}
	sum := 0
	for _, m := range members {
		entry.Members = append(entry.Members, pvpqueue.Member{CharacterID: m.ID, Account: m.AccountID})
		sum += event.ratings.Get(m.ID, mode).Rating
	}
	entry.Rating = sum / len(members)
	event.mu.Lock()
	defer event.mu.Unlock()
	for _, m := range members {
		if event.fighting[m.ID] != nil {
			// The verdict still shows, or the trip home is due.
			return wire.PvpDuelRefuseBusy
		}
		if _, queued := event.seats[m.ID]; queued {
			return wire.PvpDuelRefuseQueued
		}
	}
	if event.book(division).Join(entry) != pvpqueue.JoinOK {
		return wire.PvpDuelRefuseQueued
	}
	for _, m := range members {
		event.seats[m.ID] = pvpDuelSeat{id: m.ID, division: division, name: m.Name, party: party}
	}
	return 0
}

/*
================
pvpDuelLeave

Takes the character's whole entry out of the queue; its partner hears
it too.
================
*/
func (rt *Runtime) pvpDuelLeave(division string, c *enterworld.Character) OpResult {
	for _, seat := range rt.pvpDuelUnqueue(division, c.ID) {
		if seat.name != c.Name {
			rt.pvpDuelPush(seat.division, seat.name, pvpDuelFrame(wire.EncodePvpDuelRefusal(wire.PvpDuelRefusePartner)), rt.pvpDuelStatusFrame(seat.division, seat.id))
		}
	}
	return OpResult{Frames: []wire.Frame{rt.pvpDuelStatusFrame(division, c.ID)}}
}

/*
================
pvpDuelUnqueue

Removes the entry holding characterID and frees its seats; the seats
it held, for the notices.
================
*/
func (rt *Runtime) pvpDuelUnqueue(division string, characterID int64) []pvpDuelSeat {
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	entry, ok := event.book(division).Leave(characterID)
	if !ok {
		return nil
	}
	seats := make([]pvpDuelSeat, 0, len(entry.Members))
	for _, m := range entry.Members {
		seats = append(seats, event.seats[m.CharacterID])
		delete(event.seats, m.CharacterID)
	}
	return seats
}

/*
================
pvpDuelQueued

Every entry queued in the division, one per entry.
================
*/
func (rt *Runtime) pvpDuelQueued(division string) []pvpqueue.Entry {
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	var out []pvpqueue.Entry
	seen := map[int64]bool{}
	for id, seat := range event.seats {
		if seat.division != division || seen[id] {
			continue
		}
		entry, ok := event.book(division).Find(id)
		if !ok {
			continue
		}
		for _, m := range entry.Members {
			seen[m.CharacterID] = true
		}
		out = append(out, entry)
	}
	return out
}

/*
================
pvpDuelEntryBlocked

Zero while every member of a queued entry may still fight and a 2v2
party is still the same two, else the code its members hear.
================
*/
func (rt *Runtime) pvpDuelEntryBlocked(division string, entry pvpqueue.Entry) uint8 {
	for _, m := range entry.Members {
		c := rt.findCharacterByID(division, m.CharacterID)
		if code := rt.pvpDuelBlocked(division, c); code != 0 {
			return code
		}
	}
	if entry.Mode != pvprating.Mode2v2 {
		return 0
	}
	leader := rt.findCharacterByID(division, entry.Members[0].CharacterID)
	partner, order, code := rt.pvpDuelPartner(division, leader)
	if code != 0 || partner.ID != entry.Members[1].CharacterID || order != rt.pvpDuelSeatParty(leader.ID) {
		return wire.PvpDuelRefusePartyChange
	}
	return 0
}

/*
================
pvpDuelSeatParty
================
*/
func (rt *Runtime) pvpDuelSeatParty(characterID int64) uint64 {
	rt.pvpDuel.mu.Lock()
	defer rt.pvpDuel.mu.Unlock()
	return rt.pvpDuel.seats[characterID].party
}

/*
================
pvpDuelUpkeep

One division's queue pass: drop the entries that can no longer fight,
then pair the rest and start their matches. The caller holds the
division lock.
================
*/
func (rt *Runtime) pvpDuelUpkeep(division string, nowMs int64) {
	for _, entry := range rt.pvpDuelQueued(division) {
		code := rt.pvpDuelEntryBlocked(division, entry)
		if code == 0 {
			continue
		}
		for _, seat := range rt.pvpDuelUnqueue(division, entry.Members[0].CharacterID) {
			rt.pvpDuelPush(seat.division, seat.name, pvpDuelFrame(wire.EncodePvpDuelRefusal(code)), rt.pvpDuelStatusFrame(seat.division, seat.id))
		}
	}
	event := rt.pvpDuel
	event.mu.Lock()
	pairs := event.book(division).Match(time.UnixMilli(nowMs))
	event.mu.Unlock()
	for _, pair := range pairs {
		rt.pvpDuelStart(division, pair, nowMs)
	}
}

/*
================
pvpDuelRequeue

A found match fell through on the other side: this side goes back to
the queue with its wait kept, and hears why.
================
*/
func (rt *Runtime) pvpDuelRequeue(division string, entry pvpqueue.Entry) {
	event := rt.pvpDuel
	event.mu.Lock()
	event.book(division).Requeue(entry)
	seats := make([]pvpDuelSeat, 0, len(entry.Members))
	for _, m := range entry.Members {
		seats = append(seats, event.seats[m.CharacterID])
	}
	event.mu.Unlock()
	for _, seat := range seats {
		rt.pvpDuelPush(seat.division, seat.name, pvpDuelFrame(wire.EncodePvpDuelRefusal(wire.PvpDuelRefuseOpponent)))
	}
}

/*
================
pvpDuelDrop

A found match fell through on this side: its seats are freed and its
members hear why.
================
*/
func (rt *Runtime) pvpDuelDrop(division string, entry pvpqueue.Entry) {
	event := rt.pvpDuel
	event.mu.Lock()
	seats := make([]pvpDuelSeat, 0, len(entry.Members))
	for _, m := range entry.Members {
		seats = append(seats, event.seats[m.CharacterID])
		delete(event.seats, m.CharacterID)
	}
	event.mu.Unlock()
	for _, seat := range seats {
		rt.pvpDuelPush(seat.division, seat.name, pvpDuelFrame(wire.EncodePvpDuelRefusal(wire.PvpDuelRefuseNotReady)), rt.pvpDuelStatusFrame(seat.division, seat.id))
	}
}
