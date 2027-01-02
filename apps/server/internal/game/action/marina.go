package action

import (
	"math"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const berthRequest = 0xe2
const berthAnswer = 0x3feb

type reservation struct {
	captain       uint32
	voyage, until int64
	launch        bool
}

// Called under the division lock. A slot in use is held by the captain's
// live or moored hull. A slot on approach is held by a short voyage lease.
func (rt *Runtime) occupiedBerths(division string, f *boatFleet, gid uint32, now int64) [len(simulation.Berths)]bool {
	var taken [len(simulation.Berths)]bool
	for i, r := range f.reservations {
		owner := f.captains[r.captain]
		// A new rental may still be loading and absent from the live roster.
		if owner == nil && r.until > now && r.launch {
			taken[i] = r.captain != gid
			continue
		}
		if now >= r.until || owner == nil || owner.World == nil || owner.World.BoatDock == nil || owner.World.BoatVoyage != r.voyage || owner.World.BoatMooring != nil {
			f.reservations[i] = reservation{}
		} else if r.captain != gid {
			taken[i] = true
		}
	}
	for other, c := range f.captains {
		if other == gid || c.World == nil || c.World.BoatDock == nil {
			continue
		}
		p := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
		if c.World.BoatMooring != nil {
			p = missionSpawnFromWorld(c.World.BoatMooring, simulation.Spawn{})
		}
		if i := simulation.BerthIndex(p); i >= 0 {
			taken[i] = true
		}
	}
	return taken
}

func (rt *Runtime) requestBerth(division string, c *enterworld.Character, serial uint32) OpResult {
	f := rt.fleet(division)
	gid := enterworld.ObjectIDForCharacter(c)
	now := rt.Now().UnixMilli()
	if f.captains[gid] != c || now-f.updated > 600 || c.World == nil || c.World.BoatDock == nil || c.World.BoatCaptain != 0 || c.World.BoatMooring != nil || !enterworld.CharacterAlive(c) {
		return OpResult{}
	}
	for i, r := range f.reservations {
		if r.captain != gid {
			continue
		}
		if serial != 0 && r.voyage == c.World.BoatVoyage && now < r.until {
			return berthReply(serial, i)
		}
		f.reservations[i] = reservation{}
	}
	if serial == 0 {
		return OpResult{}
	}
	if now < f.retryAfter[gid] {
		return berthReply(serial, -1)
	}
	p := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
	x, z := simulation.InnLocal(p)
	if x < -210 || x > 340 || z < 55 || z > 325 {
		return OpResult{}
	}
	taken := rt.occupiedBerths(division, f, gid, now)
	best := -1
	// Fill each blind fairway from the inside out. The outer row is
	// also the only deep-water crossing between the two banks.
	order := []int{0, 2, 4, 5, 1, 3, 7, 6, 8, 9}
	if x < -38 {
		order = []int{1, 3, 7, 0, 2, 4, 5, 6, 8, 9}
	}
	for _, i := range order {
		if taken[i] {
			continue
		}
		b := simulation.Berths[i]
		if (x < -38) != (b.X < -38) && (taken[6] || taken[7] || taken[8] || taken[9]) {
			continue
		}
		if outerBlocked(taken, i) {
			continue
		}
		best = i
		break
	}
	if best >= 0 {
		f.reservations[best] = reservation{captain: gid, voyage: c.World.BoatVoyage, until: now + 90000}
		if f.retryAfter == nil {
			f.retryAfter = make(map[uint32]int64)
		}
		f.retryAfter[gid] = now + 120000
	} else if len(f.emptySince) > 0 {
		f.demandUntil = now + 1000
	}
	return berthReply(serial, best)
}

func berthReply(serial uint32, best int) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: berthAnswer, Payload: wire.NewWriter(5).U32(serial).U8(byte(best + 1)).Payload()}}}
}

// Published by AdvanceBoats. Never read a mutable character from the movement lane.
type harbourShip struct {
	gid    uint32
	key    string
	pose   simulation.Spawn
	moored bool
}

// ClearBerthLane checks committed legs as well as parked hulls. Read the
// current world here: a captain can start moving between two fleet ticks.
func (rt *Runtime) ClearBerthLane(division string, gid uint32, from, to simulation.Spawn) bool {
	value, ok := rt.fleets.Load(division)
	if !ok {
		return true
	}
	ships := value.(*boatFleet).traffic.Load()
	if ships == nil {
		return true
	}
	x, z := simulation.InnLocal(from)
	if x < -420 || x > 560 || z < -150 || z > 520 {
		return true
	}
	lane := sweptHull(from, to)
	now := rt.Now().UnixMilli()
	for _, other := range *ships {
		if other.gid == gid {
			continue
		}
		if lane.overlaps(rt.occupiedLane(other, now)) {
			return false
		}
	}
	return true
}

type shippingLane struct{ x, z, c, s, halfLength float64 }

// Sweep the oriented hull from its current centre to the committed
// destination. Dimensions include the bow, wind and roll in inn units.
func sweptHull(from, to simulation.Spawn) shippingLane {
	x, z := simulation.InnLocal(from)
	u, v := simulation.InnLocal(to)
	dx, dz := u-x, v-z
	d := math.Hypot(dx, dz)
	angle := math.Atan2(dz, dx)
	if d < .01 {
		angle = float64(from.Angle)*2*math.Pi/65536 - math.Pi/4
	}
	return shippingLane{(x + u) / 2, (z + v) / 2, math.Cos(angle), math.Sin(angle), 48 + d/2}
}

// Separating axes of the two swept rectangles. A ship can still pass
// along the adjacent quay while the crossing itself is occupied.
func (a shippingLane) overlaps(b shippingLane) bool {
	const beam = 16.
	c := math.Abs(a.c*b.c + a.s*b.s)
	s := math.Abs(a.c*b.s - a.s*b.c)
	// A turning hull follows the helm at 1.1 radians/sec. Leave
	// extra room at crossings without widening parallel lanes.
	turn := 10 * s
	x, z := b.x-a.x, b.z-a.z
	return math.Abs(x*a.c+z*a.s) < a.halfLength+c*b.halfLength+s*beam+turn &&
		math.Abs(z*a.c-x*a.s) < beam*(1+c)+s*b.halfLength+turn &&
		math.Abs(x*b.c+z*b.s) < b.halfLength+c*a.halfLength+s*beam+turn &&
		math.Abs(z*b.c-x*b.s) < beam*(1+c)+s*a.halfLength+turn
}

func outerBlocked(taken [len(simulation.Berths)]bool, i int) bool {
	b := simulation.Berths[i]
	for j, outer := range simulation.Berths {
		if taken[j] && b.X >= 0 && outer.Z == b.Z && outer.X > b.X {
			return true
		}
	}
	return false
}

func (rt *Runtime) occupiedLane(other harbourShip, now int64) shippingLane {
	if other.moored {
		return sweptHull(other.pose, other.pose)
	}
	state, ok := rt.Worlds.SnapshotExisting(other.key)
	if !ok {
		return sweptHull(other.pose, other.pose)
	}
	p := state.LiveSpawnAt(now)
	if state.MovingAt(now) {
		return sweptHull(p, state.Spawn)
	}
	end := p
	if parked(p) {
		p.Angle = 8192
	}
	return sweptHull(p, end)
}
