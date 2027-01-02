package action

import (
	"encoding/json"
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"reflect"
	"testing"
)

func TestWaitressFIFO(t *testing.T) {
	var s tableLine
	a, b, c := patron{101, 1, 18}, patron{102, 2, 10}, patron{103, 3, 2}
	seated := map[uint32]patron{101: a, 102: b, 103: c}
	viewers := map[uint32]int64{101: 1, 102: 2, 103: 3, 104: 4}
	for _, p := range []patron{a, b, b, c, a} {
		s.command(p, 0, 1000)
	}
	check := func(now int64) {
		t.Helper()
		frames := s.publish("inn", now, viewers, seated)
		if len(frames) != 4 {
			t.Fatalf("expected 4 watchers, got %d", len(frames))
		}
		for _, f := range frames {
			var snap struct {
				Position int
				Trip     *waitressTrip
			}
			if json.Unmarshal(f.Frames[0].Payload, &snap) != nil || !reflect.DeepEqual(snap.Trip, s.trip) || snap.Position != s.position(uint32(100+f.OnlyCharacterID)) {
				t.Fatalf("different view %s", f.Frames[0].Payload)
			}
		}
	}
	check(1000)
	if s.position(101) != 1 || s.position(102) != 2 || s.position(103) != 3 || len(s.waiting) != 2 {
		t.Fatal(s.waiting)
	}
	check(s.trip.Due)
	s.command(b, 2, s.trip.Start)
	if s.trip.Stage != "menu" {
		t.Fatal("queue jump")
	}
	s.command(a, 4, s.trip.Start)
	check(s.trip.Start)
	if s.trip.Stage != "pickup" {
		t.Fatal(s.trip)
	}
	check(s.trip.Due)
	if s.trip.Stage != "return" || s.trip.Slot != 2 {
		t.Fatal(s.trip)
	}
	check(s.trip.Due)
	if s.trip.Stage != "pay" {
		t.Fatal(s.trip)
	}
	s.hold("served", s.trip.Start, 3000)
	check(s.trip.Due)
	s.command(a, 0, s.trip.Start)
	check(s.trip.Due)
	if s.active != b || s.position(103) != 2 || s.position(101) != 3 {
		t.Fatal("reorder skipped the line")
	}
	delete(seated, 102)
	check(s.trip.Start + 300)
	check(s.trip.Due)
	if s.active != c {
		t.Fatal("disconnect stalled service")
	}
	check(s.trip.Due)
	check(s.trip.Due)
	check(s.trip.Due)
	if s.active != a {
		t.Fatal("idle menu stalled service")
	}
	s.command(a, 1, s.trip.Start+400)
	check(s.trip.Due)
	if s.trip != nil {
		t.Fatal("cancel failed")
	}
}
func TestWaitressSessions(t *testing.T) {
	a, b := rebirthTestCharacter(20, 100), rebirthTestCharacter(20, 100)
	a.ID, a.Name, b.ID, b.Name = 1, "First", 2, "Second"
	rt, clock := newTestRuntime(a, testItems())
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {a, b}}
	rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 0, false }
	var views []simulation.SessionView
	for i, c := range []*enterworld.Character{a, b} {
		x, z, y := -20.82, -10., 230.
		if i == 1 {
			x, y = 39.8, 295
		}
		w := simulation.SeedWorldState(c)
		w.Spawn = simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: y})
		w.Sitting = true
		w.SpawnSet = true
		rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return w }, func(world *simulation.WorldState) { *world = w })
		views = append(views, simulation.SessionView{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: c.ID, World: w})
		rt.HandlePortal(testDivision, c, wire.NewWriter(9).U32(enterworld.ObjectIDForCharacter(c)).U8(serviceReport).U32(0).Payload())
	}
	seen := 0
	for _, f := range rt.AdvanceBoats(testDivision, clock.now.UnixMilli(), views) {
		if f.Frames[0].Opcode != serviceOpcode {
			continue
		}
		var row struct {
			Position int64
			Trip     *waitressTrip
		}
		if json.Unmarshal(f.Frames[0].Payload, &row) != nil || row.Position != f.OnlyCharacterID || row.Trip == nil || row.Trip.GID != enterworld.ObjectIDForCharacter(a) {
			t.Fatalf("bad session view %s", f.Frames[0].Payload)
		}
		seen++
	}
	if seen != 2 {
		t.Fatal(seen)
	}
}
func TestWaitressRecoversSunkenPlayer(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, clock := newTestRuntime(c, testItems())
	rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 0, false }
	p := simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(-20.82+10)/math.Sqrt2, Z: 30 + 5*(-20.82-10)/math.Sqrt2, Y: 65})
	w := simulation.SeedWorldState(c)
	w.Spawn = p
	w.SpawnSet = true
	w.Sitting = true
	key := simulation.WorldKey(testDivision, c.Name)
	rt.Worlds.Update(key, func() simulation.WorldState { return w }, func(world *simulation.WorldState) { *world = w })
	views := []simulation.SessionView{{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: c.ID, World: w}}
	frames := rt.AdvanceBoats(testDivision, clock.NowMs(), views)
	corrected := 0
	for _, f := range frames {
		if f.Frames[0].Opcode == wire.OpObjectSourceCorrection {
			corrected++
		}
	}
	actual := rt.liveWorld(key, c, clock.NowMs())
	if corrected != 2 || !actual.Sitting || actual.Spawn.Y != 230 || simulation.DiningSeat(actual.Spawn) != 10 {
		t.Fatal(corrected, actual.Spawn)
	}
}
