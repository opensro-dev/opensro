/*
===========================================================================

vehiclespacing_test.go - tests for vehiclespacing.go (#5716)

With the port-only transport follow off, an unridden transport keeps a
random spot near its owner instead of standing frozen: inside 65 it
walks to its spot, past 65 it idles, across regions it never jumps, and
peers see it where it walks. With the follow on, nothing changes.

===========================================================================
*/
package action

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

// scriptedSpotRadius is the radius the scripted draws below pick: the
// base 10, plus 1, plus a jitter draw of 2.
const scriptedSpotRadius = 13.0

/*
================
scriptSpotDraws

Script the spacing spot's draws for the test: direction word, then
jitter word, cycling. Direction 0 walks the spot due +X of the owner.
================
*/
func scriptSpotDraws(t *testing.T, words ...uint32) {
	t.Helper()
	previous := vehicleSpotDraw
	next := 0
	vehicleSpotDraw = func() uint32 {
		word := words[next%len(words)]
		next++
		return word
	}
	t.Cleanup(func() { vehicleSpotDraw = previous })
}

/*
================
parkTransportAt

A caravanFixture trader steps off its transport at parked and stands
at owner, on an open field where every step lands where it aims.
================
*/
func parkTransportAt(rt *Runtime, c *enterworld.Character, parked, owner simulation.Spawn) {
	rt.ConstrainMovement = func(_ string, _, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	c.ActiveCOS.Mounted = false
	rt.rememberTransportCOS(testDivision, c, parked)
	rideCaravanTo(rt, c, owner)
}

/*
================
TestUnriddenTransportKeepsARandomSpotNearItsOwner

Native spacing: with its trader 30 away (inside the 65 reach) the
parked transport leaves its spot and settles in the random-spot ring
about the trader - here scripted to 13 units due +X of him.
================
*/
func TestUnriddenTransportKeepsARandomSpotNearItsOwner(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	scriptSpotDraws(t, 0, 2)
	parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	owner := simulation.Spawn{RegionID: caravanBattlefield, X: 990, Y: 20, Z: 960}
	parkTransportAt(rt, c, parked, owner)
	advanceTransportTicks(rt, clock, 30)
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if moved := simulation.WorldDistance2D(at, parked); moved < 20 {
		t.Fatalf("the unridden transport stands at %+v, %.0f from where it was left", at, moved)
	}
	if ring := simulation.WorldDistance2D(at, owner); math.Abs(ring-scriptedSpotRadius) > vehicleSpotArrival+1 {
		t.Fatalf("the transport stands %.0f from its trader, want the scripted spot ring at %.0f", ring, scriptedSpotRadius)
	}
	if at.RegionID != caravanBattlefield {
		t.Fatalf("the transport stands in region %d, want %d", at.RegionID, caravanBattlefield)
	}
}

/*
================
TestUnriddenTransportIdlesBeyondItsReach

Past 65 the native spacing state ends: the transport stands where it
was left and keeps its tether. When the trader walks back inside the
reach, the state takes up its spot again.
================
*/
func TestUnriddenTransportIdlesBeyondItsReach(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	scriptSpotDraws(t, 0, 2)
	parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	far := simulation.Spawn{RegionID: caravanBattlefield, X: 1260, Y: 20, Z: 960}
	parkTransportAt(rt, c, parked, far)
	advanceTransportTicks(rt, clock, 10)
	if at := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(at, parked) > 0.01 {
		t.Fatalf("past its reach the transport moved to %+v", at)
	}
	if _, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name)); !held {
		t.Fatal("the idle transport did not tether its trader")
	}
	near := simulation.Spawn{RegionID: caravanBattlefield, X: 990, Y: 20, Z: 960}
	rideCaravanTo(rt, c, near)
	advanceTransportTicks(rt, clock, 30)
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if moved := simulation.WorldDistance2D(at, parked); moved < 20 {
		t.Fatalf("with its trader back in reach the transport stands at %+v, %.0f from where it was left", at, moved)
	}
	if ring := simulation.WorldDistance2D(at, near); math.Abs(ring-scriptedSpotRadius) > vehicleSpotArrival+1 {
		t.Fatalf("the transport stands %.0f from its trader, want the scripted spot ring at %.0f", ring, scriptedSpotRadius)
	}
}

/*
================
TestUnriddenTransportStandsWhenItsOwnerIsAcrossRegions

A vehicle is never moved to its owner: with the trader standing in a
region the transport cannot be walked to, it stands where it was left,
in its own region, however close the coordinates read.
================
*/
func TestUnriddenTransportStandsWhenItsOwnerIsAcrossRegions(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	scriptSpotDraws(t, 0, 2)
	parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	owner := simulation.Spawn{RegionID: 24900, X: 990, Y: 20, Z: 960}
	parkTransportAt(rt, c, parked, owner)
	advanceTransportTicks(rt, clock, 10)
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if simulation.WorldDistance2D(at, parked) > 0.01 || at.RegionID != caravanBattlefield {
		t.Fatalf("the transport stands at %+v, want it left at %+v", at, parked)
	}
}

/*
================
TestSpacingTransportPresentsWhereItWalks

Peers see a spacing vehicle where it walks, not at the admission
anchor where it was parked.
================
*/
func TestSpacingTransportPresentsWhereItWalks(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	scriptSpotDraws(t, 0, 2)
	parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	owner := simulation.Spawn{RegionID: caravanBattlefield, X: 990, Y: 20, Z: 960}
	parkTransportAt(rt, c, parked, owner)
	advanceTransportTicks(rt, clock, 30)
	for _, peer := range rt.CompanionPresentations(testDivision, c.Name) {
		if peer.Row.Gid != c.ActiveCOS.GID {
			continue
		}
		if peer.Revision == 0 {
			t.Fatal("peers get revision 0 for the walking transport, want its follower's")
		}
		at := peer.World.LiveSpawnAt(clock.NowMs())
		if moved := simulation.WorldDistance2D(at, parked); moved < 20 {
			t.Fatalf("peers see the transport at %+v, %.0f from where it was left", at, moved)
		}
		if ring := simulation.WorldDistance2D(at, owner); math.Abs(ring-scriptedSpotRadius) > vehicleSpotArrival+1 {
			t.Fatalf("peers see the transport %.0f from its trader, want the scripted spot ring at %.0f", ring, scriptedSpotRadius)
		}
		return
	}
	t.Fatal("the spacing transport has no peer presentation")
}

/*
================
TestFollowingTransportTakesItsSpotWithoutATether

The port-only follow ends in the native spot: near its trader the transport
walks to it, as with the switch off, but holds him by no tether.
================
*/
func TestFollowingTransportTakesItsSpotWithoutATether(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow = true
	scriptSpotDraws(t, 0, 2)
	parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	owner := simulation.Spawn{RegionID: caravanBattlefield, X: 990, Y: 20, Z: 960}
	parkTransportAt(rt, c, parked, owner)
	advanceTransportTicks(rt, clock, 10)
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if ring := simulation.WorldDistance2D(at, owner); math.Abs(ring-scriptedSpotRadius) > vehicleSpotArrival+1 {
		t.Fatalf("the transport stands %.0f from its trader at %+v, want the scripted spot ring at %.0f", ring, at, scriptedSpotRadius)
	}
	if _, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name)); held {
		t.Fatal("a following transport tethered its trader")
	}
}
