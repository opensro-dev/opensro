package movement

import (
	"math"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

func TestMarina(t *testing.T) {
	v := NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	rt := Runtime{BoatSurface: v.BoatSurface}
	point := func(x, z float64) simulation.Spawn {
		return simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: 50})
	}
	for i, b := range simulation.Berths {
		p := point(36, 82)
		leg := func(x, z float64) {
			q := point(x, z)
			n := int(math.Ceil(simulation.WorldDistance2D(p, q) / 800))
			a, c := innLocal(p)
			for k := 1; k <= n; k++ {
				goal := point(a+(x-a)*float64(k)/float64(n), c+(z-c)*float64(k)/float64(n))
				end, _, err := rt.sail(p, goal)
				if err != nil || simulation.WorldDistance2D(end, goal) > 2 {
					ex, ez := innLocal(end)
					t.Errorf("berth %d blocked %.2f %.2f to %.2f %.2f at %.2f %.2f", i+1, a, c, x, z, ex, ez)
				}
				p = goal
			}
		}
		if i == 0 {
			leg(220, 88)
			leg(100, 150)
		} else {
			leg(335, 88)
			if b.X < 0 {
				leg(335, 290)
				leg(-178, 290)
				if b.Z != 290 {
					leg(-178, math.Max(170, b.Z))
				}
			} else {
				leg(335, b.Z)
			}
		}
		leg(b.X, b.Z)
		if b.X < 0 {
			leg(-178, b.Z)
		} else if i == 0 {
			leg(100, 150)
		} else {
			leg(335, b.Z)
		}
	}
}
func TestMarinaLandings(t *testing.T) {
	for i, b := range simulation.Berths {
		p := simulation.MarinaPoint(i, true)
		walk := func(x, z float64) {
			q := simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: 78})
			a, c := innLocal(p)
			n := int(math.Ceil(simulation.WorldDistance2D(p, q) / 800))
			for k := 1; k <= n; k++ {
				u, v := a+(x-a)*float64(k)/float64(n), c+(z-c)*float64(k)/float64(n)
				dest := simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(u-v)/math.Sqrt2, Z: 30 + 5*(u+v)/math.Sqrt2, Y: 78})
				end, ok, hit := innClip(p, dest)
				if !ok || hit || math.Abs(end.Y-78) > .01 {
					t.Fatalf("berth %d no safe walk %v -> %v", i, p, dest)
				}
				p = end
			}
		}
		walk(b.X, b.Z-30)
		if b.Z > 150 {
			walk(-38, b.Z-30)
			walk(-38, 120)
		}
		walk(14, 120)
		walk(14, 112)
	}
}
