package simulation

import "math"

// Stable numbering shared by quay plaques, ferry movement and the server's
// reservations. Coordinates are local to the Black Gull, 5 units per metre.
var Berths = [...]struct{ X, Z float64 }{
	{14, 150}, {-90, 150},
	{14, 220}, {-90, 220}, {134, 220}, {238, 220},
	{14, 290}, {-90, 290}, {134, 290}, {238, 290},
}

func BerthIndex(p Spawn) int {
	if p.RegionID&0x8000 != 0 || math.Abs(p.Y-50) >= 2 {
		return -1
	}
	x, z := InnLocal(p)
	for i, b := range Berths {
		if math.Hypot(b.X-x, b.Z-z) < .6 {
			return i
		}
	}
	return -1
}

func MarinaPoint(i int, plank bool) Spawn {
	b := Berths[i]
	h, angle := 50., uint16(8192)
	if plank {
		b.Z -= 10.2
		h = 78
		angle = 57344
	}
	return NormalizeSpawnFrame(Spawn{RegionID: 0x609c, X: 140 + 5*(b.X-b.Z)/math.Sqrt2, Z: 30 + 5*(b.X+b.Z)/math.Sqrt2, Y: h, Angle: angle})
}

func Quay(x, z float64) bool {
	return math.Abs(x+38) <= 3 && z >= 120 && z <= 260 ||
		x >= -125 && (x <= 49 && math.Abs(z-120) <= 8 || x <= 245 && (math.Abs(z-190) <= 8 || math.Abs(z-260) <= 8))
}

func Gangplank(x, z float64) bool {
	for _, b := range Berths {
		if z >= b.Z-22 && z <= b.Z-9.5 && math.Abs(x-b.X) <= math.Min(2.65, 1.4+math.Max(0, b.Z-14-z)*1.25/3) {
			return true
		}
	}
	return false
}
