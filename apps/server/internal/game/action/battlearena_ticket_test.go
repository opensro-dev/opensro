/*
===========================================================================

battlearena_ticket_test.go - tests for the arena ticket a death drops

A Score fighter killed by an opponent, a Score spot monster killed by a
fighter and a Flag fighter killed by anyone each roll the world's ticket
rate; a hit leaves one ITEM_ETC_BATTLE_ARENA_TICKET where they fell,
owned by the killer. Rate 0 and a tree without the ticket row drop
nothing.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaTicketTestRefID is a test ticket row's identity (v1.696
// itemdata 27466).
const arenaTicketTestRefID = 27466

/*
================
arenaTicketRig

A running match of four (Score or Flag) whose tree holds the ticket row
when withTicket, its two first opponents, and the pinned draw.
================
*/
type arenaTicketRig struct {
	rt        *Runtime
	match     *battleArenaMatch
	red, blue *enterworld.Character
	draws     int
	clock     *fakeClock
}

/*
================
newArenaTicketRig
================
*/
func newArenaTicketRig(t *testing.T, flag, withTicket bool, rate, draw int) *arenaTicketRig {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	if withTicket {
		rt.deps.(*enterworld.Deps).Items.(staticItemSource)[battlearena.TicketCodename] = &enterworld.ItemRef{
			RefObjID: arenaTicketTestRefID, Codename: battlearena.TicketCodename, TypeIDs: [4]int64{3, 3, 3, 9},
			CanDrop: true,
		}
	}
	if flag {
		rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	} else {
		rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	}
	r := &arenaTicketRig{rt: rt, match: onlyArenaMatch(t, rt), clock: clock}
	rt.battleArenaTicketRoll = func() int { r.draws++; return draw }
	r.match.ticketRate = rate
	for _, c := range fighters {
		switch side := r.match.participants[c.ID].side; {
		case side == 0 && r.red == nil:
			r.red = c
		case side == 1 && r.blue == nil:
			r.blue = c
		}
	}
	// The match begins, so kills score.
	clock.now = clock.now.Add(time.Duration(battlearena.StartCountdownMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	return r
}

/*
================
arenaTicketRig.tickets

The tickets lying in the match's layer.
================
*/
func (r *arenaTicketRig) tickets() []grounditem.Item {
	var out []grounditem.Item
	population := grounditem.Population{World: uint32(r.match.lease.ID), Generation: r.match.lease.Generation}
	for _, item := range r.rt.Ground.AllInPopulation(testDivision, population) {
		if item.Codename == battlearena.TicketCodename {
			out = append(out, item)
		}
	}
	return out
}

/*
================
TestArenaPlayerKillDropsATicketAtTheRate

At rate 100 a Score fighter killed by an opponent drops one ticket
where they fell, owned by the killer, shown to the onlookers.
================
*/
func TestArenaPlayerKillDropsATicketAtTheRate(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 100, 0)
	frames := r.rt.battleArenaRecordDeath(testDivision, r.blue, r.red)
	tickets := r.tickets()
	if len(tickets) != 1 {
		t.Fatalf("tickets on the ground = %d, want 1", len(tickets))
	}
	if tickets[0].OwnerJID != enterworld.ObjectIDForCharacter(r.red) {
		t.Fatalf("ticket owner %d, want the killer %d", tickets[0].OwnerJID, enterworld.ObjectIDForCharacter(r.red))
	}
	fell := r.rt.LiveSpawnFor(testDivision, r.blue)
	if tickets[0].Position.RegionID != fell.RegionID {
		t.Fatalf("ticket in region %d, want where the victim fell (%d)", tickets[0].Position.RegionID, fell.RegionID)
	}
	if len(frames) == 0 {
		t.Fatal("the drop sent the onlookers nothing")
	}
}

/*
================
TestArenaTicketRateZeroDropsNothing

The reference rate, 0: no ticket, and no draw.
================
*/
func TestArenaTicketRateZeroDropsNothing(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 0, 0)
	if frames := r.rt.battleArenaRecordDeath(testDivision, r.blue, r.red); len(frames) != 0 || len(r.tickets()) != 0 {
		t.Fatal("rate 0 dropped a ticket")
	}
	if r.draws != 0 {
		t.Fatal("rate 0 drew")
	}
}

/*
================
TestArenaTicketNeedsTheItemRow

A tree without the ticket row drops nothing, whatever the rate.
================
*/
func TestArenaTicketNeedsTheItemRow(t *testing.T) {
	r := newArenaTicketRig(t, false, false, 100, 0)
	if frames := r.rt.battleArenaRecordDeath(testDivision, r.blue, r.red); len(frames) != 0 || len(r.tickets()) != 0 {
		t.Fatal("a tree without the ticket row dropped one")
	}
}

/*
================
TestArenaTicketRollDiffusesAcrossDeaths

At 50 percent with every draw 100, the match's running threshold lets
every second death drop: two tickets in four kills.
================
*/
func TestArenaTicketRollDiffusesAcrossDeaths(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 50, 100)
	for kill := 0; kill < 4; kill++ {
		r.rt.battleArenaRecordDeath(testDivision, r.blue, r.red)
	}
	if got := len(r.tickets()); got != 2 {
		t.Fatalf("tickets after four kills at 50 percent = %d, want 2", got)
	}
}

/*
================
TestArenaSpotMonsterKillDropsATicket

A Score spot's monster killed by a fighter drops one where it died; a
monster of no spot rolls nothing.
================
*/
func TestArenaSpotMonsterKillDropsATicket(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 100, 0)
	if len(r.match.spawns) == 0 {
		t.Fatal("fixture: the Score world has no monster spots")
	}
	const spotGid, strayGid = 900, 901
	r.match.mu.Lock()
	r.match.monsters[spotGid] = 0
	r.match.mu.Unlock()
	died := simulation.Spawn{RegionID: r.match.world.Gates[0].RegionID, X: 500, Z: 500}
	kill := func(gid uint32) []byte {
		frames := r.rt.battleArenaMonsterKill(testDivision, r.red, simulation.MonsterDamageResult{
			Fatal: true, Population: r.match.lease, Instance: monster.Instance{Gid: gid},
			Contributions: []simulation.MonsterContribution{
				{CreditGID: enterworld.ObjectIDForCharacter(r.red), Damage: 10},
			},
		}, died, r.rt.Now().UnixMilli())
		if len(frames) == 0 {
			return nil
		}
		return frames[0].Payload
	}
	if kill(strayGid) != nil || len(r.tickets()) != 0 {
		t.Fatal("a monster of no spot dropped a ticket")
	}
	if kill(spotGid) == nil {
		t.Fatal("the spot monster's drop sent nothing")
	}
	tickets := r.tickets()
	if len(tickets) != 1 || tickets[0].Position.RegionID != died.RegionID ||
		tickets[0].OwnerJID != enterworld.ObjectIDForCharacter(r.red) {
		t.Fatalf("tickets = %+v, want one where the monster died, owned by its killer", tickets)
	}
}

/*
================
TestArenaFlagDeathDropsATicket

Under the Flag rule a fighter's death at a killer's hand drops one; a
death with no killer rolls nothing.
================
*/
func TestArenaFlagDeathDropsATicket(t *testing.T) {
	r := newArenaTicketRig(t, true, true, 100, 0)
	r.rt.battleArenaRecordDeath(testDivision, r.blue, nil)
	if len(r.tickets()) != 0 || r.draws != 0 {
		t.Fatal("a Flag death with no killer rolled a ticket")
	}
	r.rt.battleArenaRecordDeath(testDivision, r.blue, r.red)
	if len(r.tickets()) != 1 {
		t.Fatal("a Flag death at the killer's hand dropped no ticket")
	}
}

/*
================
TestArenaDeathAfterTheVerdictCountsForNothing

Between the verdict and the close the reference server hands a match
no deaths: a Score kill scores no points and rolls no ticket, and a
Flag death scores no kill and rolls no ticket.
================
*/
func TestArenaDeathAfterTheVerdictCountsForNothing(t *testing.T) {
	for _, flag := range []bool{false, true} {
		r := newArenaTicketRig(t, flag, true, 100, 0)
		r.clock.now = time.UnixMilli(r.match.endsMs)
		r.rt.advanceBattleArenaMatches(r.clock.NowMs())
		if r.match.closeMs == 0 {
			t.Fatal("fixture: no verdict")
		}
		score, kills := r.match.score, [2]int{}
		if flag {
			kills = r.match.flag.Kills
		}
		r.rt.battleArenaRecordDeath(testDivision, r.blue, r.red)
		if len(r.tickets()) != 0 || r.draws != 0 {
			t.Fatalf("flag=%v: a death after the verdict rolled a ticket", flag)
		}
		if r.match.score != score || flag && r.match.flag.Kills != kills {
			t.Fatalf("flag=%v: a death after the verdict scored", flag)
		}
	}
}
