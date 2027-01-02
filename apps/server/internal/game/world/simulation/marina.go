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
	return marinaSpawn(b.X, b.Z, h, angle)
}

func marinaSpawn(x, z, h float64, angle uint16) Spawn {
	return NormalizeSpawnFrame(Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: h, Angle: angle})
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

// FreeQuaySpot searches from the foot of the gangplank outwards, keeping
// clear of the rails and players already ashore. Inn coordinates are metres.
func FreeQuaySpot(slot int, poses map[uint32]Spawn) (Spawn, bool) {
	b := Berths[slot]
	// Visit alternating sides, with the centre column visited just once.
	for column := 0; ; column++ {
		offset := 5 * float64((column+1)/2)
		if column%2 == 0 {
			offset = -offset
		}
		x := b.X + offset
		if !quayColumn(x, b.Z) && !quayColumn(b.X-offset, b.Z) {
			return Spawn{}, false
		}
		if !quayColumn(x, b.Z) {
			continue
		}
		if p, ok := freeColumnSpot(x, b.Z, poses); ok {
			return p, true
		}
	}
}

func quayColumn(x, z float64) bool {
	return Quay(x-3, z-30) && Quay(x+3, z-30)
}

func freeColumnSpot(x, z float64, poses map[uint32]Spawn) (Spawn, bool) {
	for _, row := range [...]float64{z - 28, z - 33} {
		p := marinaSpawn(x, row, 78, 57344)
		if clearQuaySpot(p, poses) {
			return p, true
		}
	}
	return Spawn{}, false
}

func clearQuaySpot(p Spawn, poses map[uint32]Spawn) bool {
	for _, other := range poses {
		// Leave four metres around bystanders, including positions assigned this tick.
		if math.Abs(other.Y-p.Y) < 10 && WorldDistance2D(p, other) < 20 {
			return false
		}
	}
	return true
}
