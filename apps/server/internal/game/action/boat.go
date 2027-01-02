/*
===========================================================================
boat.go - ferry boat hire and return (port-only, not native)
===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"strings"
)

// Reserved targets never enter the ordinary teleport link table.
const (
	hireBoat      = 0xfffffffe
	returnBoat    = 0xffffffff
	boatFare      = 500
	harbourmaster = 289603
	ownerFare     = 250
	passengerFare = 100
	voyageHourMs  = 60 * 60 * 1000
)

/*
================
PrepareBoatLaunches

Run after portals and collision load, before any division starts serving.
An absent launch is a negative result, never a request to rescan the river.
================
*/
func (rt *Runtime) PrepareBoatLaunches() {
	rt.boatLaunches = make(map[uint32]simulation.Spawn)
	if rt.portals == nil || rt.BoatSurface == nil {
		return
	}
	for _, npc := range rt.NpcRoster {
		if !npc.AuthoredSpawn || npc.ObjectID == harbourmaster {
			continue
		}
		source := rt.portals.destinations[rt.portals.sources[npc.RefObjID]]
		if source.building || !strings.Contains(source.code, "_FERRY") {
			continue
		}
		if p, ok := rt.boatLaunch(npc.Spawn); ok {
			rt.boatLaunches[npc.ObjectID] = p
		}
	}
}

// Aboard is a live voyage, excluding an owner dining ashore.
func aboardShip(c *enterworld.Character) bool {
	return c != nil && c.World != nil && c.World.BoatDock != nil && c.World.BoatMooring == nil
}

func (rt *Runtime) mayTransfer(division string, c *enterworld.Character) bool {
	return enterworld.CharacterAlive(c) && !c.DeletePending && c.NativeTeleportMode == 0 &&
		!inBattleState(c, rt.Now().UnixMilli()) && !rt.hasOpenSkillCast(division, c.Name) &&
		!rt.characterRiding(division, c) && !rt.hasSummonedTransportCOS(c)
}

/*
================
boatLaunch

Search outward from the pier, keeping the launch within sight of the ferry.
================
*/
func (rt *Runtime) boatLaunch(pier simulation.Spawn) (simulation.Spawn, bool) {
	for radius := 200.0; radius <= 1240; radius += 40 {
		if p, ok := rt.launchOnRing(pier, radius); ok {
			return p, true
		}
	}
	return simulation.Spawn{}, false
}

func (rt *Runtime) launchOnRing(pier simulation.Spawn, radius float64) (simulation.Spawn, bool) {
	for a := 0.0; a < 2*math.Pi; a += 40 / radius {
		p := pier
		p.X += radius * math.Cos(a)
		p.Z += radius * math.Sin(a)
		p = simulation.NormalizeSpawnFrame(p)
		if height, ok := rt.BoatSurface(p); ok && math.Abs(height-pier.Y) < 150 && rt.launchClear(p, height) {
			p.Y = height
			p.Angle, _ = simulation.HeadingFromMovement(pier, p)
			return p, true
		}
	}
	return simulation.Spawn{}, false
}

/*
================
launchClear

Leave room to turn in either direction at the dock.
================
*/
func (rt *Runtime) launchClear(p simulation.Spawn, height float64) bool {
	for i := range 24 {
		angle := float64(i) * math.Pi / 12
		q := p
		q.X += 242 * math.Cos(angle)
		q.Z += 242 * math.Sin(angle)
		h, ok := rt.BoatSurface(simulation.NormalizeSpawnFrame(q))
		if !ok || math.Abs(h-height) > 1 {
			return false
		}
	}
	return true
}

/*
================
boatTravel

Only the server chooses both endpoints. Keep the saved shore position in
the same rollback boundary as the fare and the re-entry placement.
================
*/
func (rt *Runtime) boatTravel(division string, c *enterworld.Character, gid uint32, npc *simulation.NpcDef) OpResult {
	if c.World == nil || !rt.mayTransfer(division, c) || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		return portalFailure(2)
	}
	travel := gateTravel{division: division, character: c, world: instance.ID(domain.DefaultWorldInstance), reason: "boat-travel"}
	fee := int64(0)
	live := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, rt.Now().UnixMilli())
	height, wet := rt.BoatSurface(live)
	aboard := c.World.BoatDock != nil && wet && math.Abs(live.Y-height) < 2
	if npc == nil {
		if !aboard || !aboardShip(c) || gid != enterworld.ObjectIDForCharacter(c) || !simulation.CompleteWorldSpawn(c.World.BoatDock) {
			return portalFailure(2)
		}
		travel.destination = missionSpawnFromWorld(c.World.BoatDock, simulation.Spawn{})
		if simulation.WorldDistance2D(live, travel.destination) > launchReach {
			return portalFailure(4)
		}
		if c.World.BoatCaptain != 0 {
			return rt.transferPassenger(division, c, travel.destination, nil, 0, 0)
		}
	} else {
		if c.World.BoatDock != nil || aboard || !npc.AuthoredSpawn || !simulation.CompleteWorldSpawn(c.World.Spawn) {
			return portalFailure(2)
		}
		if npc.ObjectID == harbourmaster {
			return rt.hireAtInn(travel, live, npc)
		}
		destination, ok := rt.boatLaunches[npc.ObjectID]
		if !ok {
			return portalFailure(4)
		}
		travel.destination = destination
		travel.boatDock = worldSpawnFromMission(live)
		travel.boatVoyage = rt.Now().UnixMilli()
		fee = boatFare
		sale := sellsBoat(npc.RefObjID)
		travel.buyBoat = sale && !c.World.BoatOwned
		if sale && c.World.BoatOwned {
			fee = ownerFare
		}
	}
	sourceID := uint32(0)
	if npc != nil {
		sourceID = rt.portals.sources[npc.RefObjID]
	}
	return rt.commitBoat(travel, fee, sourceID)
}

// Lin rents at an available slip and never sells permanent ownership.
func (rt *Runtime) hireAtInn(travel gateTravel, live simulation.Spawn, npc *simulation.NpcDef) OpResult {
	division, c := travel.division, travel.character
	if npc.Codename != "NPC_TAVERN_LIN" || c.World.BoatDock != nil || !enterworld.CharacterAlive(c) ||
		simulation.WorldDistance2D(live, npc.Spawn) > 75 || math.Abs(live.Y-npc.Spawn.Y) > 5 {
		return portalFailure(4)
	}
	f := rt.fleet(division)
	id := enterworld.ObjectIDForCharacter(c)
	now := rt.Now().UnixMilli()
	taken := rt.occupiedBerths(division, f, id, now)
	for index := range simulation.Berths {
		if taken[index] {
			continue
		}
		p := simulation.MarinaPoint(index, false)
		h, ok := rt.BoatSurface(p)
		if !ok || math.Abs(h-p.Y) >= 2 || !rt.ClearBerthLane(division, id, p, p) {
			continue
		}
		travel.destination = p
		travel.boatDock = worldSpawnFromMission(live)
		travel.boatVoyage = now
		if f.captains == nil {
			f.captains = make(map[uint32]*enterworld.Character)
		}
		travel.settled = func() {
			// Protect same-tick hires and the short scene re-entry gap.
			f.captains[id] = c
			f.reservations[index] = reservation{captain: id, voyage: now, until: now + 30000, launch: true}
		}
		return rt.commitBoat(travel, boatFare, 0)
	}
	if len(f.emptySince) > 0 && goldOf(c) >= boatFare {
		f.demandUntil = now + 1000
	}
	return portalFailure(4)

}

// A steerable ship has no fixed destination. Apply every outbound
// restriction at the original gate to the captain and each new passenger.
func (rt *Runtime) boatAdmission(c *enterworld.Character, sourceID uint32, fee int64) byte {
	if sourceID == 0 {
		return portalAdmission(c, portalDestination{}, portalLink{fee: fee}, portalTraveller{})
	}
	if rt.portals == nil {
		return 2
	}
	source, ok := rt.portals.destinations[sourceID]
	if !ok {
		return 2
	}
	found := false
	for key, link := range rt.portals.links {
		if key[0] != sourceID {
			continue
		}
		found = true
		link.fee = fee
		if failure := portalAdmission(c, source, link, portalTraveller{}); failure != 0 {
			return failure
		}
	}
	if !found {
		return 2
	}
	return 0
}

func (rt *Runtime) commitBoat(travel gateTravel, fee int64, sourceID uint32) OpResult {
	division, c := travel.division, travel.character
	travel.boatSource = sourceID
	return rt.commitGateTravel(travel, func() (int64, OpResult, bool) {
		if !rt.mayTransfer(division, c) {
			return 0, portalFailure(0x14), false
		}
		if refusal := rt.boatAdmission(c, sourceID, fee); refusal != 0 {
			return 0, portalFailure(refusal), false
		}
		return fee, OpResult{}, true
	})
}

// Both banks of the two Yellow River crossings sell the same ship.
func sellsBoat(ref uint32) bool { return ref == 2011 || ref == 2119 || ref == 2056 || ref == 2120 }
