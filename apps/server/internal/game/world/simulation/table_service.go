package simulation

import "math"

func InnLocal(p Spawn) (float64, float64) {
	v := RegionLocalToSeedLocal(0x609c, p.RegionID, Vec3{X: p.X, Z: p.Z}, 1920)
	return (v.X - 140 + v.Z - 30) / (5 * math.Sqrt2), (v.Z - 30 - v.X + 140) / (5 * math.Sqrt2)
}

// InnFloor is the walking surface of the raised house and veranda.
// Only the two landings connect the stair run to the rooms.
func InnFloor(x, z, h float64) (float64, bool) {
	if math.Abs(x) < 55 && z > -52 && z < -3 {
		if z < -33 {
			return 230 + 65*math.Max(0, math.Min(1, (x+14)/26)), true
		}
		if h >= 262.5 {
			return 295, true
		}
		a, b := math.Abs(x-39), math.Abs(z+19)
		return 230 + math.Max(0, math.Min(4.3, (7-math.Max(a, b)-.414214*math.Min(a, b))*7)), true
	}
	if x >= -85 && x <= -55 && z >= -24 && z <= -10 {
		return 230 + math.Max(0, (-75-x)*2-(z+17)*.95), true
	}
	if math.Abs(x) <= 55 && z >= -3 && z <= 32 {
		return 230, true
	}
	return h, false
}

// Player bench indices match tavern-dining.ts. Guest benches are excluded.
var serviceTables = [...]struct {
	seat    int
	x, z, y float64
}{
	{2, -20, 18, 230}, {4, 42, 18, 230}, {6, -44, -10, 230}, {10, -15, -10, 230}, {14, -7, -23, 230}, {18, 47, -10, 295}, {20, -37, -22, 295},
	// Each row of the shared veranda table has an independently served pair.
	{22, -5, 9.25, 230}, {24, -5, 12.75, 230}, {26, -5, 16.25, 230}, {28, -5, 19.75, 230},
}

func DiningSeat(p Spawn) int {
	if p.RegionID&0x8000 != 0 {
		return -1
	}
	x, z := InnLocal(p)
	for _, table := range serviceTables {
		edge := 5.82
		if table.y == 295 {
			edge = 7.2
		}
		if math.Abs(p.Y-table.y) <= 5 && math.Hypot(math.Abs(x-table.x)-edge, z-table.z) <= 1 {
			if x > table.x {
				return table.seat + 1
			}
			return table.seat
		}
	}
	return -1
}

// Local X, Z and floor height. The last point faces the table.
type ServicePoint [3]float64

func ServicePath(seat int) []ServicePoint {
	for _, table := range serviceTables {
		if seat != table.seat && seat != table.seat+1 {
			continue
		}
		x := table.x
		path := []ServicePoint{{-29, -19, 230}, {-29, -16, 230}}
		switch {
		case table.x == -5 && table.z > 0:
			// Use the wall-side cross aisle, then turn in toward the diner.
			side := -1.0
			if seat != table.seat {
				side = 1
			}
			aisle := x + side*7.5
			gap := table.z + 1.7 // Reach between seated diners, clear of their heads.
			return append(path, ServicePoint{14, -16, 230}, ServicePoint{14, 4.5, 230}, ServicePoint{aisle, 4.5, 230}, ServicePoint{aisle, gap, 230}, ServicePoint{x + side*6.2, gap, 230})
		case table.z > 0:
			return append(path, ServicePoint{14, -16, 230}, ServicePoint{14, 4.5, 230}, ServicePoint{x, 4.5, 230}, ServicePoint{x, 14.4, 230})
		case table.y == 295:
			path = append(path, []ServicePoint{{-15, -19, 230}, {-15, -30, 230}, {-42, -30, 230}, {-42, -42, 230}, {-14, -42, 230}, {12, -42, 295}, {37, -42, 295}, {37, -29, 295}}...)
			if x < 0 {
				return append(path, ServicePoint{x, -29, 295}, ServicePoint{x, -26.65, 295})
			}
			return append(path, ServicePoint{37, -15.8, 295}, ServicePoint{x, -15.8, 295}, ServicePoint{x, -14.65, 295})
		default:
			z := -13.75
			if table.z == -23 {
				z = -19.25
			}
			return append(path, ServicePoint{x, -16, 230}, ServicePoint{x, z, 230})
		}
	}
	return nil
}
