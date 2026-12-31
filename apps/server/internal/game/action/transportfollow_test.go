/*
===========================================================================

transportfollow_test.go - tests for transportfollow.go

Both settings of SRO_TRANSPORT_FOLLOW: off, the dismounted trade transport
parks and tethers its trader (native); on, it walks after the trader with
no tether, and the job monsters still find it where it walks.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
dismountedTransportApart

A caravanFixture trader steps off the transport at parked and then stands
walked well away from it; returns the trader's new pose.
================
*/
func dismountedTransportApart(rt *Runtime, c *enterworld.Character) (parked, trader simulation.Spawn) {
	parked = simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	trader = simulation.Spawn{RegionID: caravanBattlefield, X: 1260, Y: 20, Z: 960}
	// An open field: every step lands where it aims.
	rt.ConstrainMovement = func(_ string, _, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	c.ActiveCOS.Mounted = false
	rt.rememberTransportCOS(testDivision, c, parked)
	rideCaravanTo(rt, c, trader)
	return parked, trader
}

/*
================
advanceTransportTicks
================
*/
func advanceTransportTicks(rt *Runtime, clock *fakeClock, ticks int) {
	for i := 0; i < ticks; i++ {
		clock.Advance(500 * time.Millisecond)
		rt.advancePets(clock.NowMs())
	}
}

/*
================
TestTransportFollowFromEnv
================
*/
func TestTransportFollowFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true, "TRUE": true, "1": true} {
		t.Setenv(EnvTransportFollow, value)
		if got := TransportFollowFromEnv(); got != want {
			t.Fatalf("%q: %v, want %v", value, got, want)
		}
	}
}

/*
================
TestDismountedTransportParksWhenFollowIsOff

Native: the transport stays where its trader stepped off and holds the
trader by the tether.
================
*/
func TestDismountedTransportParksWhenFollowIsOff(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	parked, _ := dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 10)
	if _, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name)); !held {
		t.Fatal("the parked transport did not tether its trader")
	}
	if at := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(at, parked) > 0.01 {
		t.Fatalf("the parked transport moved to %+v", at)
	}
}

/*
================
TestDismountedTransportFollowsItsTrader

With the flag on the transport sets out from where the trader left it,
closes on the trader, and never tethers it.
================
*/
func TestDismountedTransportFollowsItsTrader(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow = true
	parked, trader := dismountedTransportApart(rt, c)
	rt.advancePets(clock.NowMs())
	if at := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(at, parked) > 0.01 {
		t.Fatalf("the transport set out from %+v, not where it was left (%+v)", at, parked)
	}
	advanceTransportTicks(rt, clock, 20)
	if _, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name)); held {
		t.Fatal("a following transport tethered its trader")
	}
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if before, after := simulation.WorldDistance2D(parked, trader), simulation.WorldDistance2D(at, trader); after > before/2 {
		t.Fatalf("the transport stands %.0f from its trader after 10 s, was %.0f", after, before)
	}
}

/*
================
TestDismountedTransportFollowsAThief

The rule keys on the transport (a vehicle COS, TID4 2), never on the
owner's job: a thief's dismounted transport follows the thief exactly as a
trader's follows the trader, and holds no tether.
================
*/
func TestDismountedTransportFollowsAThief(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	c.Job.Type = domain.JobThief
	rt.TransportFollow = true
	parked, thief := dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 20)
	if _, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name)); held {
		t.Fatal("a thief's following transport tethered its owner")
	}
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if before, after := simulation.WorldDistance2D(parked, thief), simulation.WorldDistance2D(at, thief); after > before/2 {
		t.Fatalf("the thief's transport stands %.0f from its owner after 10 s, was %.0f", after, before)
	}
	// Off, the thief's transport parks and tethers, as natively.
	rt2, clock2, c2 := caravanFixture(t)
	c2.Job.Type = domain.JobThief
	parked2, _ := dismountedTransportApart(rt2, c2)
	advanceTransportTicks(rt2, clock2, 10)
	if _, held := rt2.Worlds.TetherOf(simulation.WorldKey(testDivision, c2.Name)); !held {
		t.Fatal("with the rule off a thief's parked transport did not tether its owner")
	}
	if at := rt2.cosLiveSpawn(testDivision, c2, clock2.NowMs()); simulation.WorldDistance2D(at, parked2) > 0.01 {
		t.Fatalf("with the rule off the thief's transport moved to %+v", at)
	}
}

/*
================
TestJobMonstersTargetAFollowingTransport

A thief or hunter monster gathers its companion targets from the
presentation: the following transport is offered where it walks, not where
it was parked, so thieves still attack it.
================
*/
func TestJobMonstersTargetAFollowingTransport(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow = true
	parked, _ := dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 20)
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if simulation.WorldDistance2D(at, parked) < 50 {
		t.Fatalf("the transport did not leave its parking place: %+v", at)
	}
	for _, target := range rt.CompanionTargets(testDivision, enterworld.ObjectIDForCharacter(c), clock.NowMs()) {
		if target.Gid != c.ActiveCOS.GID {
			continue
		}
		if simulation.WorldDistance2D(target.Pose, at) > 1 {
			t.Fatalf("the transport is offered at %+v, walks at %+v", target.Pose, at)
		}
		return
	}
	t.Fatal("the following transport is not a companion target")
}

/*
================
TestFollowingTransportKeepsTheTether

With SRO_TRANSPORT_FOLLOW_TETHER on, the following transport tethers its
trader at the transport's own walking position, 1000 units with the
native trade-transport reason: past it, a step away is refused and a
step back is allowed.
================
*/
func TestFollowingTransportKeepsTheTether(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow, rt.TransportFollowTether = true, true
	dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 4)
	tether, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name))
	if !held || tether.Range != simulation.TradeTransportTetherRange || tether.Reason != simulation.TetherTradeTransport {
		t.Fatalf("following transport tether = %+v held %v, want the 1000-unit trade tether", tether, held)
	}
	// One tick later the anchor is where the transport walked to then.
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if simulation.WorldDistance2D(tether.Anchor, at) > 10 {
		t.Fatalf("tether anchor %+v, want the walking transport near %+v", tether.Anchor, at)
	}
	far := simulation.Spawn{RegionID: tether.Anchor.RegionID, X: tether.Anchor.X + 1001, Y: tether.Anchor.Y, Z: tether.Anchor.Z}
	farther, back := far, far
	farther.X += 5
	back.X -= 5
	if !tether.Refuses(far, farther) || tether.Refuses(far, back) {
		t.Fatal("past 1000 units a step away must be refused and a step back allowed")
	}
}

/*
================
TestFollowTetherNeedsFollowing

The tether switch alone changes nothing: with following off the transport
parks and tethers at the parked spot, as natively.
================
*/
func TestFollowTetherNeedsFollowing(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollowTether = true
	parked, _ := dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 4)
	tether, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name))
	if !held || simulation.WorldDistance2D(tether.Anchor, parked) > 0.01 {
		t.Fatalf("tether = %+v held %v, want the native tether at the parked transport %+v", tether, held, parked)
	}
}

/*
================
TestTransportFollowTetherFromEnv
================
*/
func TestTransportFollowTetherFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true, "TRUE": true, "1": true} {
		t.Setenv(EnvTransportFollowTether, value)
		if got := TransportFollowTetherFromEnv(); got != want {
			t.Fatalf("%q: %v, want %v", value, got, want)
		}
	}
}

/*
================
TestFollowingTransportStaysWhereItWalkedWhenItsTraderDies

A following transport's live pose is its follower; the parked anchor
still holds the dismount spot. The trader's death stops the follower,
and the transport must keep the pose it walked to - for thieves that
find it, its cargo and the follow that resumes on revival - instead of
jumping back to where the trader stepped off.
================
*/
func TestFollowingTransportStaysWhereItWalkedWhenItsTraderDies(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow = true
	parked, _ := dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 20)
	walked := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if simulation.WorldDistance2D(walked, parked) < 100 {
		t.Fatalf("the transport only walked to %+v from %+v", walked, parked)
	}
	*c.CurrentHP = 0
	advanceTransportTicks(rt, clock, 1)
	if at := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(at, walked) > 1 {
		t.Fatalf("the dead trader's transport reads %+v, want where it walked (%+v); parked was %+v", at, walked, parked)
	}
	*c.CurrentHP = 100
	advanceTransportTicks(rt, clock, 1)
	if at := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(at, parked) < simulation.WorldDistance2D(walked, parked)/2 {
		t.Fatalf("the revived trader's transport set out from %+v, back near the dismount %+v", at, parked)
	}
}

// The wall of the trail test: along x = trailWallX from z = 900 to z =
// 1020; the gap is above it.
const (
	trailWallX    = 1000.0
	trailWallLowZ = 900.0
	trailWallTopZ = 1020.0
)

/*
================
trailWall

A step that crosses the wall stops one unit short of it.
================
*/
func trailWall(_ string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
	if (from.X-trailWallX)*(to.X-trailWallX) >= 0 {
		return to, nil
	}
	z := from.Z + (to.Z-from.Z)*(trailWallX-from.X)/(to.X-from.X)
	if z < trailWallLowZ || z > trailWallTopZ {
		return to, nil
	}
	stop := trailWallX - 1
	if to.X < from.X {
		stop = trailWallX + 1
	}
	return simulation.Spawn{RegionID: from.RegionID, X: stop, Y: to.Y, Z: from.Z + (to.Z-from.Z)*(stop-from.X)/(to.X-from.X)}, nil
}

/*
================
TestFollowingTransportTakesItsTradersWayPastAWall

The trader steps off and walks round a wall through its gap (a town wall
at a region seam); the following transport takes the trader's way
instead of standing at the wall.
================
*/
func TestFollowingTransportTakesItsTradersWayPastAWall(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow = true
	rt.ConstrainMovement = trailWall
	parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	c.ActiveCOS.Mounted = false
	rt.rememberTransportCOS(testDivision, c, parked)
	walk := []simulation.Spawn{{X: 970, Z: 960}, {X: 970, Z: 1060}, {X: 1040, Z: 1060}, {X: 1040, Z: 960}, {X: 1200, Z: 960}}
	for i := 1; i < len(walk); i++ {
		// The trader outruns its transport (it went ahead and the
		// transport met the wall alone): one follow tick a leg.
		rideCaravanTo(rt, c, simulation.Spawn{RegionID: caravanBattlefield, X: walk[i].X, Y: 20, Z: walk[i].Z})
		advanceTransportTicks(rt, clock, 1)
	}
	advanceTransportTicks(rt, clock, 40)
	at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	trader := simulation.Spawn{RegionID: caravanBattlefield, X: 1200, Y: 20, Z: 960}
	if at.X < trailWallX || simulation.WorldDistance2D(at, trader) > simulation.PetFollowDistance+1 {
		t.Fatalf("the transport stands at %+v, %.0f from its trader", at, simulation.WorldDistance2D(at, trader))
	}
}

// transportInFlightStep bounds the one tick of walking a transport may finish
// after its trader jumps: a run of under 300 units per second for 500 ms.
const transportInFlightStep = 150.0

/*
================
TestFollowingTransportParksWhenItsTraderJumpsAway

A trader that lands far from its following transport (a town revive that
leaves the transport behind, #4543) did not walk there: the transport parks
where it stands and tethers the trader, so it neither walks the trail
across the map nor warps to town. Once the trader walks back within reach,
it follows again.
================
*/
func TestFollowingTransportParksWhenItsTraderJumpsAway(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportFollow, rt.TransportFollowTether = true, true
	_, trader := dismountedTransportApart(rt, c)
	advanceTransportTicks(rt, clock, 4)
	stood := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	far := simulation.Spawn{RegionID: trader.RegionID, X: stood.X + 3*transportFollowReach/2, Y: trader.Y, Z: stood.Z}
	rideCaravanTo(rt, c, far)
	// The first tick ends the step already under way; nothing after it
	// moves the transport.
	advanceTransportTicks(rt, clock, 1)
	parked := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
	if moved := simulation.WorldDistance2D(stood, parked); moved > transportInFlightStep {
		t.Fatalf("the transport walked %.0f units after its trader jumped %.0f away, want it parked", moved, simulation.WorldDistance2D(stood, far))
	}
	tether, held := rt.Worlds.TetherOf(simulation.WorldKey(testDivision, c.Name))
	if !held || simulation.WorldDistance2D(tether.Anchor, parked) > 1 {
		t.Fatalf("tether = %+v held %v, want the trade tether at the parked transport %+v", tether, held, parked)
	}
	advanceTransportTicks(rt, clock, 6)
	if still := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(parked, still) > 0.01 {
		t.Fatalf("the parked transport moved from %+v to %+v", parked, still)
	}
	near := simulation.Spawn{RegionID: trader.RegionID, X: parked.X + 400, Y: trader.Y, Z: parked.Z}
	rideCaravanTo(rt, c, near)
	advanceTransportTicks(rt, clock, 6)
	if after := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(after, near) >= simulation.WorldDistance2D(parked, near) {
		t.Fatalf("with its trader back in reach the transport stayed at %+v, want it following toward %+v", after, near)
	}
}

/*
================
TestFollowingTransportWaitsWhereItsTraderCanMount

Its trader stands still: the transport comes to a spot beside him inside the
mount range and stays there, from far away and from where the pets' follow
would already stop.
================
*/
func TestFollowingTransportWaitsWhereItsTraderCanMount(t *testing.T) {
	for _, apart := range []float64{45, 300} {
		rt, clock, c := caravanFixture(t)
		rt.TransportFollow = true
		rt.ConstrainMovement = func(_ string, _, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
		parked := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
		trader := parked
		trader.X += apart
		c.ActiveCOS.Mounted = false
		rt.rememberTransportCOS(testDivision, c, parked)
		rideCaravanTo(rt, c, trader)
		advanceTransportTicks(rt, clock, 60)
		at := rt.cosLiveSpawn(testDivision, c, clock.NowMs())
		if d := simulation.WorldDistance2D(at, trader); d >= cosMountRange {
			t.Fatalf("from %.0f away: the transport waits %.1f from its trader, mounting needs %d", apart, d, cosMountRange)
		}
		advanceTransportTicks(rt, clock, 20)
		if later := rt.cosLiveSpawn(testDivision, c, clock.NowMs()); simulation.WorldDistance2D(at, later) > 0.1 {
			t.Fatalf("from %.0f away: the waiting transport went from %+v to %+v", apart, at, later)
		}
	}
}

/*
================
TestSpotInSightStaysOnTheTradersSide
================
*/
func TestSpotInSightStaysOnTheTradersSide(t *testing.T) {
	walls := func(from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
		return trailWall("", from, to)
	}
	owner := simulation.Spawn{RegionID: caravanBattlefield, X: trailWallX - 5, Y: 20, Z: 960}
	beyond, beside := owner, owner
	beyond.X += 12
	beside.X -= 12
	if spot := spotInSight(owner, beyond, walls); spot.X >= trailWallX {
		t.Fatalf("a spot through the wall: %+v", spot)
	}
	if spot := spotInSight(owner, beside, walls); spot != beside {
		t.Fatalf("a clear spot moved to %+v", spot)
	}
}
