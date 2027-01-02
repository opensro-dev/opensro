package movement

import (
	"math"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

func TestTavernRoute(t *testing.T) {
	p := func(x, z, h float64) simulation.Spawn {
		return simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: h})
	}
	at := p(14, 139.8, 78)
	for _, dest := range [][3]float64{{14, 112, 78}, {14, 72, 154}, {14, 32, 230}, {14, -12, 230}, {14, -29, 230}, {-42, -30, 230}, {-42, -42, 230}, {-14, -42, 230}, {-1, -42, 262.5}, {12, -42, 295}, {38, -42, 295}, {38, -28, 295}, {14, -28, 295}, {14, -13, 295}} {
		next, ok, hit := innClip(at, p(dest[0], dest[1], 0))
		if !ok || hit || math.Abs(next.Y-dest[2]) > .01 {
			t.Fatalf("bad step %v -> %v %v", at, dest, next)
		}
		at = next
	}
	for _, step := range []struct {
		from, to simulation.Spawn
		height   float64
	}{
		{p(-18, -42, 230), p(-18, -31, 230), 230},
		{p(16, -42, 295), p(16, -31, 295), 295},
		{p(-81, -17, 230), p(-52, -17, 0), 230},
		{p(32, -19, 230), p(39, -19, 0), 234.3},
		{p(46, -22, 230), p(46, -27, 0), 230},
		{p(-52, -17, 230), p(-29, -17, 0), 230},
		{p(0, -14, 230), p(-44, -14, 0), 230},
	} {
		next, ok, hit := innClip(step.from, step.to)
		if !ok || hit || math.Abs(next.Y-step.height) > .01 {
			t.Fatalf("bad hall step %v -> %v", step, next)
		}
	}
	for _, pair := range [][2]simulation.Spawn{{p(0, -42, 265), p(0, -35, 265)}, {p(0, -42, 265), p(0, -49, 265)}, {at, p(14, 24, 90)}, {p(0, 40, 88), p(0, -75, 99)}, {p(0, -43, 140), p(0, -20, 230)}, {p(8, -10, 230), p(-44, -10, 230)}, {p(-52, -19.5, 230), p(-44, -19.5, 230)}, {p(14, -17, 295), p(0, -17, 295)}, {p(-40, 10, 230), p(-40, 26, 230)}} {
		if _, _, stop := innClip(pair[0], pair[1]); !stop {
			t.Fatal("walk through wall", pair)
		}
	}
}

func TestBoatKreskoRiver(t *testing.T) {
	v := NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	p := simulation.Spawn{RegionID: 0x609b, X: 1899.99, Y: -75.764, Z: 448.34}
	h, ok := v.BoatSurface(p)
	if !ok || h != 50 {
		t.Fatalf("waterline %f %v", h, ok)
	}
	p.Y = h
	rt := Runtime{BoatSurface: v.BoatSurface}
	for i := range 16 {
		q := p
		q.X += 300 * math.Cos(float64(i)*math.Pi/8)
		q.Z += 300 * math.Sin(float64(i)*math.Pi/8)
		if end, _, err := rt.sail(p, simulation.NormalizeSpawnFrame(q)); err == nil && end.Y == 50 {
			return
		}
	}
	t.Fatal("no course away from bank")
}
func TestBoatRetime(t *testing.T) {
	p := simulation.Spawn{RegionID: 0x609c, X: 100, Y: 50, Z: 420}
	w := simulation.DefaultWorldState(p)
	w.Spawn.X = 350
	w.MoveSegment = w.TravelSegment(p, w.Spawn, simulation.RunMode, 1000)
	w.MoveSegment.Sailing = true
	w.UpdateMovementSpeeds(60, 140, 1100)
	if !w.MoveSegment.Sailing {
		t.Fatal("speed change lost water plane")
	}
	applyMotionCode(&w, simulation.WalkMode, 1200)
	if !w.MoveSegment.Sailing {
		t.Fatal("walking lost water plane")
	}
}

func TestBoatPierApproach(t *testing.T) {
	v := NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	rt := Runtime{BoatSurface: v.BoatSurface}
	from := simulation.Spawn{RegionID: 0x609b, X: 1899, Y: 50, Z: 448}
	point := func(x, z float64) simulation.Spawn {
		return simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: 50})
	}
	for _, dest := range []simulation.Spawn{point(130, 88), point(220, 88), point(100, 150), point(14, 150)} {
		end, _, err := rt.sail(from, dest)
		if err != nil || simulation.WorldDistance2D(end, dest) > 2 {
			t.Fatalf("pier approach %v to %v stopped %v %v", from, dest, end, err)
		}
		from = end
	}
	if end, _, err := rt.sail(from, point(14, 85)); err == nil && simulation.WorldDistance2D(end, from) > 10 {
		t.Fatal("sailed through pier")
	}
}
