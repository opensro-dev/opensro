/*
===========================================================================

wiring_caravanmotion_test.go - exercise the movement frames observers receive

===========================================================================
*/
package main

import (
	"encoding/binary"
	"math"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestCaravanWalkFrames
================
*/
func TestCaravanWalkFrames(t *testing.T) {
	const region = 0x5c5c
	prev := caravanai.AgentUnit{RegionID: region, X: 100, Z: 100}
	at := simulation.Spawn{RegionID: region, X: 103, Z: 100}
	look := simulation.PeerAppearance{Walk: 30, Run: 105}
	pub := caravanPublication{speed: caravanSpeed{20, 105}}
	chord := &caravanChord{at: caravanai.Waypoint{RegionID: region, X: 103, Z: 100}, length: 120, walked: 3, reachesEnd: true}
	advance := func(now int64) []simulation.Frame {
		frames, snap := pub.advance(nil, &prev, at, chord, look, 7, 7, simulation.WalkMode, now)
		if snap {
			t.Fatal("ordinary stroll respawned the actor")
		}
		return frames
	}
	f := advance(100)
	if len(f) != 3 || f[0].Opcode != caravanMovementSpeedOpcode || f[1].Opcode != wire.OpObjectStateRefresh || f[2].Opcode != simulation.OpMovementAck {
		t.Fatalf("walk transition: %v", f)
	}
	sent := math.Float32frombits(binary.LittleEndian.Uint32(f[0].Payload[4:]))
	if sent != 30 {
		t.Fatalf("walk speed %v, want 30 even if run speed is unchanged", sent)
	}
	// Simulate the client between receipts and count the backtracking.
	x := at.X
	goal := float64(binary.LittleEndian.Uint16(f[2].Payload[7:]))
	acks := 1
	for tick := 2; tick <= 38; tick++ {
		prev.X = float32(at.X)
		at.X += 3
		chord.at.X += 3
		chord.walked += 3
		x = min(x+float64(sent)/10, goal)
		if math.Abs(x-at.X) > 0.01 {
			t.Fatalf("tick %d, observer at %.1f server %.1f", tick, x, at.X)
		}
		for _, frame := range advance(int64(tick) * 100) {
			if frame.Opcode != simulation.OpMovementAck {
				t.Fatal("gait restarted mid-stride")
			}
			acks++
			goal = float64(binary.LittleEndian.Uint16(frame.Payload[7:]))
			if goal > 214 {
				t.Fatalf("passed resting point: %v", goal)
			}
		}
	}
	if acks > 6 {
		t.Fatalf("%d corrections for one short stroll", acks)
	}
	prev.X = float32(at.X)
	if f := advance(3900); len(f) != 2 || f[0].Opcode != wire.OpObjectStateRefresh || f[1].Opcode != simulation.OpMovementAck {
		t.Fatalf("first idle step: %v", f)
	}
	if f := advance(4000); len(f) != 0 {
		t.Fatal("idle stop repeated")
	}
	t.Logf("38 walking steps, %d movement receipts, no observer drift", acks)
}

/*
================
TestCaravanStepClock
================
*/
func TestCaravanStepClock(t *testing.T) {
	var g gameplayPlane
	for _, at := range []int64{1000, 1099, 1200, 1301, 1400, 8000, 8100} {
		if !g.caravanStepDue(at) || g.caravanStepDue(at) {
			t.Fatalf("wrong cadence at %d", at)
		}
	}
}

/*
================
TestCaravanRedirectAndDismount
================
*/
func TestCaravanRedirectAndDismount(t *testing.T) {
	const region = 0x5c5c
	prev := caravanai.AgentUnit{RegionID: region, X: 100, Z: 100}
	at := simulation.Spawn{RegionID: region, X: 105, Z: 100}
	look := simulation.PeerAppearance{Walk: 20, Run: 50}
	pub := caravanPublication{speed: caravanSpeed{20, 50}}
	step := func(now int64, mover uint32) []simulation.Frame {
		frames, _ := pub.advance(nil, &prev, at, nil, look, mover, 7, simulation.RunMode, now)
		prev.X, prev.Z = float32(at.X), float32(at.Z)
		return frames
	}
	step(100, 9)
	at.Z += 5
	if f := step(200, 9); len(f) != 1 || f[0].Opcode != simulation.OpMovementAck {
		t.Fatal("turn delayed by straight-line throttle")
	}
	at.Z += 5
	if f := step(300, 7); len(f) != 2 || binary.LittleEndian.Uint32(f[1].Payload) != 7 {
		t.Fatal("rider reused mount movement")
	}
}

func TestCaravanParkedTransport(t *testing.T) {
	prev := caravanai.AgentUnit{RegionID: 23687, State: caravanai.StateIdleInTown}
	next := prev
	if caravanPetMoved(&prev, &next) {
		t.Fatal("stationary transport emitted a duplicate correction")
	}
	next.Z++
	if !caravanPetMoved(&prev, &next) {
		t.Fatal("missed reposition")
	}
	next = prev
	next.State = caravanai.StateTraveling
	if !caravanPetMoved(&prev, &next) {
		t.Fatal("missed departure")
	}
}

/*
================
TestCaravanRides

A Thief rides with its haul: on the scroll to the Den, and there until its
hirer comes to sell it. Without goods it walks; a Trader always rides.
================
*/
func TestCaravanRides(t *testing.T) {
	const division, hirer, thief = "division", "Rogue", "[AI]Thief_Wisp"
	den := caravanai.TownWaypoint(caravanai.TownThiefDen)
	agents := caravanai.NewRuntime(caravanai.Config{Enabled: true}, nil, nil, caravanai.WorldHooks{
		Player: func(_, name string) (caravanai.PlayerPosition, bool) {
			seen := caravanai.ObservedPlayer{Name: name, JobType: domain.JobThief, HPPercent: 100}
			return caravanai.PlayerPosition{ObservedPlayer: seen, At: den}, true
		},
		OnHireFee: func(string, string, int64) bool { return true },
	})
	t.Cleanup(func() { _ = agents.Close() })
	game := &gameplayPlane{divisionID: division, caravanAgents: agents, caravanThiefReturning: map[string]bool{}}
	rides := func(name string) bool {
		roster := agents.EnsureDivisionRoster(division)
		return game.caravanRides(name, roster[slices.IndexFunc(roster, func(u *caravanai.AgentUnit) bool { return u.Name == name })])
	}
	if rides(thief) || !rides("[AI]Trader_Fen") {
		t.Fatal("want a Trader riding and a Thief without goods on foot")
	}
	game.caravanThiefReturning[thief] = true
	if !rides(thief) {
		t.Fatal("a Thief on its scroll is on foot")
	}
	delete(game.caravanThiefReturning, thief)
	if agents.HireAgent(division, hirer, domain.JobThief, thief, 1000) == "" || agents.ThiefLandedInDen(division, thief, den, 2000) {
		t.Fatal("the hired Thief did not hold its haul")
	}
	if !rides(thief) {
		t.Fatal("a Thief leads its loaded transport on foot in the Den")
	}
	if _, sold := agents.ThiefDenSale(division, thief); !sold || rides(thief) {
		t.Fatal("a Thief still rides after the sale")
	}
}
