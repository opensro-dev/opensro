// Port-only Black Gull. Local X runs along the facade and Z points downhill.
// The cutaway floors clear the hillside. River and street entrances share a level threshold.
package movement

import (
	"math"
	"opensro.online/server/internal/game/world/simulation"
)

func innLocal(p simulation.Spawn) (float64, float64) { return simulation.InnLocal(p) }
func onPier(x, z float64) bool {
	if z < -3 {
		return x >= -85 && x <= -55 && z >= -24 && z <= -10
	}
	switch {
	case z <= 32:
		return math.Abs(x) <= 55
	case z < 112:
		return math.Abs(x-14) <= 7
	default:
		return simulation.Quay(x, z) || simulation.Gangplank(x, z)
	}
}
func pierY(z float64) float64     { return 230 - 152*math.Max(0, math.Min(1, (z-32)/80)) }
func innInside(x, z float64) bool { return math.Abs(x) < 55 && z > -52 && z < -3 }

// Keep the stair run isolated from both rooms except at its two landings.
func innStep(x, z, h, u, v float64) (float64, bool) {
	before, after := innInside(x, z), innInside(u, v)
	if before != after {
		side := math.Min(x, u) <= -55 && v >= -20.5 && v <= -13.5
		if (!side && (math.Max(z, v) < -3 || u < 7.6 || u > 20.4)) || before && h > 231 {
			return h, false
		}
		return 230, true
	}
	if !after {
		if math.Abs(u+5) < 5 && math.Abs(v-14.5) < 7.5 {
			return h, false
		}
		if onPier(x, z) && !onPier(u, v) && !(z < -3 && u < -85) {
			return h, false
		}
		if math.Abs(v-25) < 1.55 {
			for _, post := range []float64{-54, -36, -18, 0, 25, 36, 54} {
				if math.Abs(u-post) < 1.55 {
					return h, false
				}
			}
		}
		if math.Abs(v-18) < 3.3 && (math.Abs(u+40) < 5 || math.Abs(u+20) < 5 || math.Abs(u-42) < 5) || math.Abs(u+76) < 1.2 && math.Abs(math.Abs(v+17)-7) < 1.3 {
			return h, false
		}
		if onPier(u, v) && !onPier(x, z) && v > 32 {
			return h, false
		}
		if onPier(u, v) {
			if v < -3 {
				return simulation.InnFloor(u, v, h)
			}
			return pierY(v), true
		}
		if onPier(x, z) && z > 31 {
			return h, false
		}
		return h, true
	}
	// Only the incline has rails. Allow old saves on the apron to step inward.
	if (z < -33) != (v < -33) && ((h > 262.5 && u < 13) || (h <= 262.5 && u > -15)) {
		return h, false
	}
	if v < -33 && u > -14.8 && u < 12.8 && math.Abs(v+42) > 5.25 && (x <= -14.8 || x >= 12.8 || math.Abs(v+42) >= math.Abs(z+42)) {
		return h, false
	}
	if v >= -33 && innOccupied(u, v, h) {
		return h, false
	}
	return simulation.InnFloor(u, v, h)
}

/*
================
innOccupied

Port-only, custom. Match tavern-walk.ts, including both doorway gaps.
================
*/
func innOccupied(x, z, h float64) bool {
	if h >= 262.5 {
		return (x >= -24.5 && x <= 9.5 && z >= -24.5) ||
			(x >= 40.7 && x <= 53.4 && ((z >= -25.3 && z <= -17.2) || (z >= -14.4 && z <= -5.8))) ||
			(x >= -43.4 && x <= -30.6 && z >= -26.4 && z <= -18) ||
			(x >= -51 && x <= -32 && z >= -13.6 && z <= -5)
	}
	for _, a := range []float64{-44, -30, -15, -1} {
		if math.Abs(z+10) <= 3.4 && math.Abs(x-a) <= 5 {
			return true
		}
	}
	return (x >= -48 && x <= -45.5 && z >= -21 && z <= -18.7) ||
		(x >= -52 && x <= -18 && z >= -23.9 && z <= -20.6) ||
		(x >= -21.2 && x <= -18 && z >= -28 && z <= -23) ||
		(x >= -51.6 && x <= -21.4 && z >= -29.35 && z <= -25.5) ||
		(math.Abs(z+23) <= 3.5 && math.Abs(x+7) <= 5) ||
		((math.Abs(x+24) < 1.25 || math.Abs(x-9) < 1.25) && (math.Abs(z+24) < 1.25 || z > -5.25)) ||
		(x >= 34.4 && z <= -25 && (x <= 35.6 || z <= -28.6 || x >= 49.4 || z >= -26.2 && x <= 45.4)) ||
		(x >= 32.7 && x <= 45.3 && math.Abs(z+24.2) < .65) ||
		(math.Abs(math.Abs(x-39)-5.7) < 1 && math.Abs(z+16) < 1) ||
		(math.Abs(math.Abs(x-39)-4.8) < 1.25 && math.Abs(z+12.5) < 1.25)
}

// Sample the whole chord so a long click or a delayed tick cannot tunnel.
func innClip(from, to simulation.Spawn) (simulation.Spawn, bool, bool) {
	if (from.RegionID|to.RegionID)&0x8000 != 0 {
		return to, false, false
	}
	x, z := innLocal(from)
	u, v := innLocal(to)
	if math.Min(x, u) > 246 || math.Max(x, u) < -126 || math.Min(z, v) > 281 || math.Max(z, v) < -53 {
		return to, false, false
	}
	n := int(math.Ceil(math.Hypot(u-x, v-z)))
	if n > 3000 {
		return from, true, true
	}
	a, b := x, z
	h, _ := simulation.InnFloor(x, z, from.Y)
	for i := 1; i <= n; i++ {
		f := float64(i) / float64(n)
		c, d := x+(u-x)*f, z+(v-z)*f
		next, ok := innStep(a, b, h, c, d)
		if !ok {
			p := simulation.Spawn{RegionID: 0x609c, X: 140 + 5*(a-b)/math.Sqrt2, Z: 30 + 5*(a+b)/math.Sqrt2, Y: h, Angle: to.Angle}
			return simulation.NormalizeSpawnFrame(p), true, true
		}
		a, b, h = c, d, next
	}
	if innInside(u, v) || onPier(u, v) {
		to.Y = h
		return to, true, false
	}
	return to, false, false
}
