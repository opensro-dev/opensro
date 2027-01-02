/*
===========================================================================
fleet.go - shared ferry rentals (port-only). Only a captain owns world
movement. Passenger deck coordinates are cosmetic and never become a spawn.
===========================================================================
*/
package action

import (
	"encoding/json"
	"math"
	"sort"
	"sync/atomic"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	plankReport     = 0xec
	boardBoat       = 0xfffffffd
	deckReport      = 0xed
	passengerOpcode = 0x3fec
	fleetOpcode     = 0x3fef
	boardingReach   = 320
	launchReach     = 1550
	shipSight       = 1900
)

type boatFleet struct {
	stays        [len(simulation.Berths)]berthStay
	emptySince   map[uint32]int64
	demandUntil  int64
	retryAfter   map[uint32]int64
	traffic      atomic.Pointer[[]harbourShip]
	reservations [len(simulation.Berths)]reservation
	voice        tableVoice
	service      tableLine
	hall         *dartHall
	captains     map[uint32]*enterworld.Character
	steps        map[uint32]deckStep
	missing      map[uint32]int64
	viewers      map[int64]fleetView
	updated      int64
}

type deckStep struct {
	GID     uint32  `json:"gid"`
	X       int     `json:"x"`
	Z       int     `json:"z"`
	Facing  float64 `json:"facing"`
	Walking bool    `json:"walking"`
	voyage  int64
	at      int64
}

type visibleBoat struct {
	GID   uint32           `json:"gid"`
	Name  string           `json:"name"`
	Pose  simulation.Spawn `json:"pose"`
	Board bool             `json:"board,omitempty"`
	Crew  []deckStep       `json:"crew"`
}

/*
================
fleet
================
*/
func (rt *Runtime) fleet(division string) *boatFleet {
	if value, ok := rt.fleets.Load(division); ok {
		return value.(*boatFleet)
	}
	f := &boatFleet{steps: map[uint32]deckStep{}, missing: map[uint32]int64{}}
	rt.fleets.Store(division, f)
	return f
}

/*
================
recordDeck

Gate kind ED carries signed local offsets, facing and walking. The sender
can only update their own slot. Validate the tapered rail and stair gaps.
================
*/
func (rt *Runtime) recordDeck(division string, c *enterworld.Character, data uint32) {
	if c.World == nil || c.World.BoatDock == nil {
		return
	}
	x, z := int(data&255)-64, int(data>>8&511)-200
	if z < -188 || z > 207 {
		return
	}
	edge := [][2]int{{-200, 45}, {-160, 54}, {-90, 59}, {0, 60}, {90, 56}, {145, 48}, {185, 32}, {210, 17}}
	for i := 1; i < len(edge); i++ {
		a, b := edge[i-1], edge[i]
		if z > b[0] {
			continue
		}
		if absDeck(x) > a[1]+(z-a[0])*(b[1]-a[1])/(b[0]-a[0])-4 {
			return
		}
		break
	}
	if z < -93 && z > -125 && (absDeck(x) < 29 || absDeck(x) > 41) {
		return
	}
	if z < -147 && z > -187 && absDeck(x) < 29 {
		return
	}
	f := rt.fleet(division)
	gid := enterworld.ObjectIDForCharacter(c)
	now := rt.Now().UnixMilli()
	if prior, ok := f.steps[gid]; ok && prior.voyage == c.World.BoatVoyage && now-prior.at < 45 {
		return
	}
	f.steps[gid] = deckStep{GID: gid, X: x, Z: z, Facing: float64(data>>17&255) * math.Pi / 128, Walking: data&(1<<25) != 0, voyage: c.World.BoatVoyage, at: now}
}

func absDeck(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

/*
================
canBoard

A ferry can launch beyond normal interaction distance to clear its pier.
Only extend the reach for someone standing at the original boarding point.
================
*/
func canBoard(from, to simulation.Spawn, captain *enterworld.Character) bool {
	d := simulation.WorldDistance2D(from, to)
	if parked(to) {
		return false
	}
	if d <= boardingReach {
		return true
	}
	dock := missionSpawnFromWorld(captain.World.BoatDock, simulation.Spawn{})
	return d <= launchReach && dock.RegionID != 0 && simulation.WorldDistance2D(from, dock) <= 320
}

/*
================
boardShip
================
*/
func (rt *Runtime) boardShip(division string, c *enterworld.Character, gid uint32) OpResult {
	f := rt.fleet(division)
	owner := f.captains[gid]
	if owner == nil || owner == c || rt.Now().UnixMilli()-f.updated > 600 || owner.World == nil || owner.World.BoatDock == nil || owner.World.BoatCaptain != 0 ||
		c.World == nil || c.World.BoatDock != nil || !simulation.CompleteWorldSpawn(c.World.Spawn) ||
		domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance || domain.CharacterWorldInstance(owner) != domain.DefaultWorldInstance ||
		!enterworld.CharacterAlive(c) || !enterworld.CharacterAlive(owner) {
		return portalFailure(2)
	}
	now := rt.Now().UnixMilli()
	from := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
	to := rt.liveSpawn(simulation.WorldKey(division, owner.Name), owner, now)
	if owner.World.BoatMooring != nil {
		to = missionSpawnFromWorld(owner.World.BoatMooring, simulation.Spawn{})
	}
	h, wet := rt.BoatSurface(to)
	if !wet || math.Abs(h-to.Y) >= 2 || !canBoard(from, to, owner) || from.RegionID&0x8000 != 0 {
		return portalFailure(2)
	}
	if !rt.mayTransfer(division, c) || rt.liveWorld(simulation.WorldKey(division, c.Name), c, now).Sitting {
		return portalFailure(0x14)
	}
	if refusal := rt.boatAdmission(c, owner.World.BoatSource, passengerFare); refusal != 0 {
		return portalFailure(refusal)
	}
	return rt.transferPassenger(division, c, to, worldSpawnFromMission(from), gid, owner.World.BoatVoyage)
}

// Boarding and leaving are same-world moves. Only the rider receives the
// deck change. Observers keep their existing entities and fleet updates.
func (rt *Runtime) transferPassenger(division string, c *enterworld.Character, to simulation.Spawn, dock *enterworld.WorldSpawn, captain uint32, voyage int64) OpResult {
	gid := enterworld.ObjectIDForCharacter(c)
	f := rt.fleet(division)
	var spot *deckStep
	if captain != 0 {
		spot = rt.freeBoardingSpot(division, f, captain, voyage, gid)
		if spot == nil {
			return portalFailure(2)
		}
	}
	body, err := json.Marshal(struct {
		Captain uint32           `json:"captain"`
		Pose    simulation.Spawn `json:"pose"`
		Spot    *deckStep        `json:"spot,omitempty"`
	}{captain, to, spot})
	if err != nil || !rt.moveBetweenDeckAndShore(division, c, to, dock, nil, captain, voyage) {
		return portalFailure(2)
	}
	if spot != nil {
		f.steps[gid] = *spot
	} else {
		delete(f.steps, gid)
	}
	delete(f.missing, gid)
	frames := []wire.Frame{{Opcode: passengerOpcode, Payload: body}}
	if captain != 0 {
		frames = append(frames, goldFrame(c))
	}
	return OpResult{Frames: frames, Broadcast: []wire.Frame{sourceCorrectionFrame(c, to)}}
}

/*
================
AdvanceBoats

Sample only entered sessions on this plane. Refresh rider world placement
before the next interest pass. A disconnected captain has a short grace
period for a scene reload. A new hire cannot inherit the old passengers.
================
*/
func (rt *Runtime) AdvanceBoats(division string, now int64, views []simulation.SessionView) []simulation.DivisionFrames {
	if rt.BoatSurface == nil {
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	f := rt.fleet(division)
	f.updated = now
	if f.hall == nil {
		f.hall = newHall(division)
	}
	diners, visitors := map[uint32]patron{}, map[uint32]int64{}
	rooms, people, ids := map[uint32]int{}, map[uint32]dartPlayer{}, map[uint32]int64{}
	previousCaptains := f.captains
	f.captains = make(map[uint32]*enterworld.Character)
	sessions := make(map[int64]string)
	online := make(map[uint32]*enterworld.Character)
	poses := make(map[uint32]simulation.Spawn)
	var traffic []harbourShip
	ships := make(map[uint32]*visibleBoat)
	var out []simulation.DivisionFrames
	for _, v := range views {
		if v.DivisionID != division || v.WorldInstance != domain.DefaultWorldInstance {
			continue
		}
		c := rt.findCharacterByID(division, v.CharacterID)
		if c == nil || c.World == nil {
			continue
		}
		gid := enterworld.ObjectIDForCharacter(c)
		online[gid] = c
		sessions[c.ID] = v.SessionID
		poses[gid] = v.World.LiveSpawnAt(now)
		if p := poses[gid]; p.RegionID&0x8000 == 0 && enterworld.CharacterAlive(c) && (c.World.BoatDock == nil || c.World.BoatMooring != nil) {
			x, z := simulation.InnLocal(p)
			// Restore a stale terrain-height spawn without cancelling a live walk or moving a ship.
			p, out = rt.restoreInnFloor(division, now, c, v, p, x, z, out)
			poses[gid] = p
			recordInnVisitor(c, gid, p, x, z, v.World.Sitting, visitors, diners, rooms, people, ids)

		}
		if c.World.BoatDock == nil || c.World.BoatCaptain != 0 {
			continue
		}
		p := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
		if c.World.BoatMooring != nil {
			p = missionSpawnFromWorld(c.World.BoatMooring, simulation.Spawn{})
		}
		h, wet := rt.BoatSurface(p)
		if !wet {
			continue
		}
		if math.Abs(h-p.Y) >= 2 && c.World.BoatMooring == nil {
			// Recover a route interrupted by a ground-only action before publishing the crew.
			p.Y = h
			rt.restoreBoatHeight(division, c, p, now)
		}
		slot := simulation.BerthIndex(p)
		f.observeBerth(gid, c.World.BoatVoyage, slot, now, c.World.BoatMooring == nil && v.World.MovingAt(now))
		if slot >= 0 && f.reservations[slot].captain == gid && !v.World.MovingAt(now) {
			f.reservations[slot] = reservation{}
		}
		if slot >= 0 {
			// On arrival the actual hull holds the berth. Do not retain
			// the approach lease after the captain sails away again.
			p.Angle = 8192
		}
		x, z := simulation.InnLocal(p)
		if x >= -600 && x <= 740 && z >= -300 && z <= 700 {
			traffic = append(traffic, harbourShip{gid, simulation.WorldKey(division, c.Name), p, c.World.BoatMooring != nil})
		}
		f.captains[gid] = c
		ships[gid] = &visibleBoat{GID: gid, Name: c.Name, Pose: p, Crew: []deckStep{}}
	}

	for gid := range f.emptySince {
		if online[gid] == nil {
			delete(f.emptySince, gid)
		}
	}
	for gid, until := range f.retryAfter {
		if until <= now {
			delete(f.retryAfter, gid)
		}
	}
	for gid, captain := range previousCaptains {
		if online[gid] == nil && captain.World != nil && captain.World.BoatDock != nil {
			rt.holdSavedBerth(division, captain, now)
		}
	}
	for gid := range f.steps {
		if online[gid] == nil || online[gid].World.BoatDock == nil {
			delete(f.steps, gid)
		}
	}
	for gid := range f.missing {
		if online[gid] == nil || online[gid].World.BoatCaptain == 0 {
			delete(f.missing, gid)
		}
	}
	for gid, c := range online {
		if c.World.BoatDock == nil || c.World.BoatMooring != nil {
			continue
		}
		owner := c.World.BoatCaptain
		if owner == 0 {
			owner = gid
		}
		ship := ships[owner]
		ok := true
		if gid != owner {
			out, ok = rt.followCaptain(division, now, f, c, gid, owner, ship, out)
		}
		if !ok || ship == nil {
			continue
		}
		poses[gid] = ship.Pose
		step, exists := f.steps[gid]
		reset := !exists || step.voyage != c.World.BoatVoyage
		if reset && owner == gid {
			step = deckStep{GID: gid, Z: -141}
		}
		if reset && owner != gid {
			step = deckStep{GID: gid, X: 20, Z: -48}
		}
		if now-step.at > 500 {
			step.Walking = false
		}
		ship.Crew = append(ship.Crew, step)
	}
	out = rt.releaseOverdueBerths(division, now, f, ships, online, poses, out)
	// BoatVoyage is the persisted launch timestamp. Check once all passengers
	// are attached, including those still on board while the owner is ashore.
	for id, ship := range ships {
		c := f.captains[id]
		if len(ship.Crew) != 0 || c.World.BoatMooring == nil {
			delete(f.emptySince, id)
			continue
		}
		if f.emptySince == nil {
			f.emptySince = make(map[uint32]int64)
		}
		if f.emptySince[id] == 0 {
			f.emptySince[id] = now
		}
		if now-c.World.BoatVoyage < voyageHourMs && !(now < f.demandUntil && now-f.emptySince[id] >= 300000) {
			continue
		}
		if rt.endVoyage(c) {
			delete(f.emptySince, id)
			f.demandUntil = 0
			delete(f.captains, id)
			delete(ships, id)
			delete(f.steps, id)
		}
	}
	active := traffic[:0]
	for _, hull := range traffic {
		if ships[hull.gid] != nil {
			active = append(active, hull)
		}
	}
	f.traffic.Store(&active)
	// Tavern updates still run in an empty harbour. Skip all ship interest work.
	out = f.publishFleet(division, ships, online, poses, sessions, out)
	out = append(out, f.voice.flush(division, now, diners)...)
	out = append(out, f.service.publish(division, now, visitors, diners)...)
	out = append(out, f.hall.publish(division, now, rooms, people, ids)...)
	return out
}

var gullBerth = simulation.MarinaPoint(0, false)
var gullPlank = simulation.MarinaPoint(0, true)

func parked(p simulation.Spawn) bool { return simulation.BerthIndex(p) >= 0 }

// Switch coordinate frames at the starboard rail. No gate travel, loading
// screen or new session. The next fleet snapshot confirms the change.
func (rt *Runtime) crossPlank(division string, c *enterworld.Character, target uint32) {
	if c.World == nil || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance || !rt.mayTransfer(division, c) {
		return
	}
	key := simulation.WorldKey(division, c.Name)
	now := rt.Now().UnixMilli()
	live := rt.liveSpawn(key, c, now)
	gid := enterworld.ObjectIDForCharacter(c)
	f := rt.fleet(division)
	dock, mooring, captain, voyage := c.World.BoatDock, c.World.BoatMooring, c.World.BoatCaptain, c.World.BoatVoyage
	var dest simulation.Spawn
	if target == 0 {
		step, ok := f.steps[gid]
		if !ok || step.voyage != voyage || step.X < 49 || absDeck(step.Z) > 3 || !parked(live) || dock == nil || mooring != nil {
			return
		}
		index := simulation.BerthIndex(live)
		if captain == 0 && rt.occupiedBerths(division, f, gid, now)[index] {
			return
		}
		dest = simulation.MarinaPoint(index, true)
		live.Angle = 8192
		if captain == 0 {
			mooring = worldSpawnFromMission(live)
		} else {
			dock = nil
			captain = 0
			voyage = 0
		}
	} else {
		if math.Abs(live.Y-78) > 2 {
			return
		}
		owner := f.captains[target]
		if owner == nil || owner.World == nil || owner.World.BoatDock == nil || now-f.updated > 600 {
			return
		}
		dest = rt.liveSpawn(simulation.WorldKey(division, owner.Name), owner, now)
		if owner.World.BoatMooring != nil {
			dest = missionSpawnFromWorld(owner.World.BoatMooring, simulation.Spawn{})
		}
		if !parked(dest) {
			return
		}
		landing := simulation.MarinaPoint(simulation.BerthIndex(dest), true)
		if simulation.WorldDistance2D(live, landing) > 5 {
			return
		}
		dest.Angle = 8192
		if target == gid && mooring == nil {
			return
		}
		if target != gid && (dock != nil || rt.boatAdmission(c, owner.World.BoatSource, passengerFare) != 0) {
			return
		}
		if target == gid {
			mooring = nil
		} else {
			captain = target
			voyage = owner.World.BoatVoyage
			dock = worldSpawnFromMission(landing)
		}
	}
	if rt.moveBetweenDeckAndShore(division, c, dest, dock, mooring, captain, voyage) {
		if target == 0 {
			delete(f.steps, gid)
		} else {
			f.steps[gid] = deckStep{GID: gid, X: 51, voyage: voyage, at: now}
		}
	}
}

func (rt *Runtime) moveBetweenDeckAndShore(division string, c *enterworld.Character, dest simulation.Spawn, dock, mooring *enterworld.WorldSpawn, captain uint32, voyage int64) bool {
	key := simulation.WorldKey(division, c.Name)
	now := rt.Now().UnixMilli()
	return rt.deps.Update(c, "boat-travel", func() bool {
		charge := captain != 0 && c.World.BoatCaptain == 0
		if charge && (c.Gold == nil || *c.Gold < passengerFare) {
			return false
		}
		if charge {
			balance := *c.Gold - passengerFare
			c.Gold = &balance
		}
		state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			w.SettleLive(now)
			w.Spawn = dest
			w.SpawnSet = true
			w.SetGoalOwner(simulation.NavOwner{})
		})
		writeBackWorld(c, state)
		if dock == nil || captain != 0 {
			c.World.BoatSource = 0
		}
		c.World.BoatDock = dock
		c.World.BoatMooring = mooring
		c.World.BoatCaptain = captain
		c.World.BoatVoyage = voyage
		c.World.MoveSegment = nil
		return true
	})
}

func (rt *Runtime) restoreInnFloor(division string, now int64, c *enterworld.Character, v simulation.SessionView, p simulation.Spawn, x, z float64, out []simulation.DivisionFrames) (simulation.Spawn, []simulation.DivisionFrames) {
	if p.Y >= 230 || v.World.MovingAt(now) {
		return p, out
	}
	h, ok := simulation.InnFloor(x, z, p.Y)
	if !ok {
		return p, out
	}
	fixed := false
	rt.Worlds.Update(simulation.WorldKey(division, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		if w.Spawn == p && !w.MovingAt(now) {
			w.Spawn.Y = h
			w.SpawnSet = true
			fixed = true
		}
	})
	if fixed {
		p.Y = h
		gid := enterworld.ObjectIDForCharacter(c)
		correction := sourceCorrectionFrame(c, p)
		frames := []simulation.Frame{{Opcode: correction.Opcode, Payload: correction.Payload}}
		out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: c.ID, Frames: frames}, simulation.DivisionFrames{DivisionID: division, SourceGID: gid, ExceptCharacterID: c.ID, Frames: frames})
	}
	return p, out
}

func recordInnVisitor(c *enterworld.Character, gid uint32, p simulation.Spawn, x, z float64, sitting bool, visitors map[uint32]int64, diners map[uint32]patron, rooms map[uint32]int, people map[uint32]dartPlayer, ids map[uint32]int64) {
	if p.Y < 225 || p.Y > 300 {
		return
	}
	if math.Abs(x) < 80 && math.Abs(z) < 65 {
		visitors[gid] = c.ID
		if seat := simulation.DiningSeat(p); seat >= 0 && sitting {
			diners[gid] = patron{gid, c.ID, seat}
		}
	}
	if math.Abs(p.Y-230) < 3 && math.Abs(x) <= 55 && z >= -52 && z <= 32 {
		rooms[gid] = 0
		if z < -3 {
			rooms[gid] = 1
		}
		people[gid] = dartPlayer{GID: gid, Name: c.Name, Seated: sitting}
		ids[gid] = c.ID
	}
}

func (rt *Runtime) followCaptain(division string, now int64, f *boatFleet, c *enterworld.Character, gid, owner uint32, ship *visibleBoat, out []simulation.DivisionFrames) ([]simulation.DivisionFrames, bool) {

	if ship == nil || f.captains[owner].World.BoatVoyage != c.World.BoatVoyage {
		if _, ok := f.missing[gid]; !ok {
			f.missing[gid] = now
		}
		if now-f.missing[gid] >= 5000 {
			// Recovery is server initiated and cannot strand a passenger far from home.
			result := rt.transferPassenger(division, c, missionSpawnFromWorld(c.World.BoatDock, simulation.Spawn{}), nil, 0, 0)
			out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: c.ID, Frames: simFrames(result.Frames)}, simulation.DivisionFrames{DivisionID: division, SourceGID: gid, ExceptCharacterID: c.ID, Frames: simFrames(result.Broadcast)})
			delete(f.missing, gid)
		}
		return out, false
	}
	delete(f.missing, gid)
	rt.Worlds.Update(simulation.WorldKey(division, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn = ship.Pose
		w.SpawnSet = true
		w.MoveSegment = nil
	})
	return out, true
}

func (f *boatFleet) publishFleet(division string, ships map[uint32]*visibleBoat, online map[uint32]*enterworld.Character, poses map[uint32]simulation.Spawn, sessions map[int64]string, out []simulation.DivisionFrames) []simulation.DivisionFrames {
	if len(ships) == 0 && len(f.viewers) == 0 {
		return out
	}
	owners := make([]uint32, 0, len(ships))
	for id, s := range ships {
		owners = append(owners, id)
		sort.Slice(s.Crew, func(i, j int) bool { return s.Crew[i].GID < s.Crew[j].GID })
	}
	sort.Slice(owners, func(i, j int) bool { return owners[i] < owners[j] })
	viewers := make(map[int64]fleetView)
	for gid, c := range online {
		nearby := f.nearbyShips(gid, c, poses[gid], owners, ships)
		prev, seen := f.viewers[c.ID]
		if len(nearby) == 0 && !seen {
			continue
		}
		cur := fleetView{session: sessions[c.ID], ships: nearby}
		if len(nearby) > 0 {
			viewers[c.ID] = cur
		}
		if seen && prev.same(cur) {
			continue
		}
		out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: c.ID, Frames: []simulation.Frame{{Opcode: fleetOpcode, Payload: fleetPacket(nearby)}}})
	}
	f.viewers = viewers
	return out
}

func (f *boatFleet) nearbyShips(gid uint32, c *enterworld.Character, pose simulation.Spawn, owners []uint32, ships map[uint32]*visibleBoat) []visibleBoat {
	nearby := []visibleBoat{}
	for _, owner := range owners {
		ship := ships[owner]
		if simulation.WorldDistance2D(pose, ship.Pose) > shipSight {
			continue
		}
		row := *ship
		row.Board = c.World.BoatDock == nil && canBoard(pose, ship.Pose, f.captains[owner])
		if parked(ship.Pose) && c.World.BoatDock == nil {
			row.Board = true
		}
		if owner == gid && c.World.BoatMooring != nil {
			row.Board = parked(ship.Pose)
		}
		nearby = append(nearby, row)
	}
	return nearby
}

/*
================
restoreBoatHeight
================
*/
func (rt *Runtime) restoreBoatHeight(division string, c *enterworld.Character, p simulation.Spawn, now int64) {
	rt.Worlds.Update(simulation.WorldKey(division, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.SettleLive(now)
		w.Spawn = p
		w.SpawnSet = true
	})
}
