package movement

import (
	"math"
	"opensro.online/server/internal/game/world/simulation"
	"testing"
)

func TestServiceRoutes(t *testing.T) {
	spawn := func(p simulation.ServicePoint) simulation.Spawn {
		return simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(p[0]-p[1])/math.Sqrt2, Z: 30 + 5*(p[0]+p[1])/math.Sqrt2, Y: p[2]})
	}
	count := 0
	for i := 0; i < 30; i++ {
		path := simulation.ServicePath(i)
		if len(path) == 0 {
			continue
		}
		count++
		for j := 1; j < len(path); j++ {
			a, b := spawn(path[j-1]), spawn(path[j])
			for k := 0; k < 2; k++ {
				if p, ok, blocked := innClip(a, b); !ok || blocked || math.Abs(p.Y-b.Y) > .01 {
					t.Fatalf("seat %d, blocked %v to %v", i, a, b)
				}
				a, b = b, a
			}
		}
	}
	if count != 22 {
		t.Fatal(count)
	}
}

func TestVerandaDining(t *testing.T) {
	spawn := func(u, v float64) simulation.Spawn {
		return simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(u-v)/math.Sqrt2, Z: 30 + 5*(u+v)/math.Sqrt2, Y: 230})
	}
	for row, v := range []float64{9.25, 12.75, 16.25, 19.75} {
		for side, u := range []float64{-10.82, .82} {
			id := 22 + 2*row + side
			seat := spawn(u, v)
			if got := simulation.DiningSeat(seat); got != id {
				t.Fatalf("seat %d resolved to %d", id, got)
			}
			if _, ok, blocked := innClip(spawn(u, 4.5), seat); !ok || blocked {
				t.Fatalf("seat %d inaccessible from veranda", id)
			}
			if _, _, blocked := innClip(seat, spawn(-10-u, v)); !blocked {
				t.Fatalf("walked through table from seat %d", id)
			}
			path := simulation.ServicePath(id)
			a, b := path[len(path)-2], path[len(path)-1]
			if b[1] != v+1.7 || a[1] != b[1] || b[2] != 230 || (b[0]-a[0])*(u-b[0]) <= 0 || math.Abs(b[0]-u) > .4 {
				t.Fatalf("waitress misses seat %d: %v", id, path)
			}
			seat.Y = 295
			if simulation.DiningSeat(seat) != -1 {
				t.Fatal("veranda service accepted from another floor")
			}
		}
	}
}
