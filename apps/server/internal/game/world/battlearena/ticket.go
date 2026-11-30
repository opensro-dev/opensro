/*
===========================================================================

ticket.go - the Battle Arena's entry ticket drop roll

Port-only, not native to v1.150 (#3910). The reference server rolls an
arena entry ticket (ITEM_ETC_BATTLE_ARENA_TICKET) on three deaths inside
a match: a Score monster killed by a player, a Score fighter killed by
an opponent, and any Flag fighter's death. The rate is the world
group's BATTLE_ARENA_TICKET_DROP_RATE (a percent, World.TicketDropRate),
loaded with the match. On a hit the one who died drops one ticket where
they lie, the killer named its owner (action/battlearena_ticket.go).

The roll is not a plain percent draw: it is the server's error-diffusion
roll, one running threshold per match. A draw is 0-100 (rand() % 101).
The first roll hits when the draw is at most the rate; every later one
when it is at most the threshold. A hit moves the threshold by
rate - 100, a miss by rate, starting from the rate, so the hits keep
close to the rate however the draws fall. A rate of 0 never hits and a
rate of 100 or more always does, without a draw.

===========================================================================
*/
package battlearena

// TicketCodename is the dropped ticket's item.
const TicketCodename = "ITEM_ETC_BATTLE_ARENA_TICKET"

// TicketDrawRange is the draw's range: 0 up to and including 100.
const TicketDrawRange = 101

// ticketCertainRate is the rate from which every roll hits.
const ticketCertainRate = 100

/*
================
TicketDiffusion

One match's running ticket threshold. The zero value is a match that has
not rolled yet.
================
*/
type TicketDiffusion struct {
	threshold int
	rolled    bool
}

/*
================
TicketDiffusion.Roll

One ticket roll at rate (percent) with draw (0-100). draw is called only
when the rate needs one.
================
*/
func (d *TicketDiffusion) Roll(rate int, draw func() int) bool {
	if rate <= 0 {
		return false
	}
	if rate >= ticketCertainRate {
		return true
	}
	if !d.rolled {
		d.threshold, d.rolled = rate, true
	}
	hit := draw() <= d.threshold
	if hit {
		d.threshold += rate - ticketCertainRate
	} else {
		d.threshold += rate
	}
	return hit
}
