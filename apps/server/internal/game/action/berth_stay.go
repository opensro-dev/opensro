/*
===========================================================================
berth_stay.go - time spent occupying an actual slip, independent of hire age.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

type berthStay struct {
	captain       uint32
	voyage, until int64
}

// A walk ashore, a passenger change or a brief reconnect does not renew
// the berth. Sail out of the slip to end the stay.
func (f *boatFleet) observeBerth(gid uint32, voyage int64, slot int, now int64, moving bool) {
	for i, stay := range f.stays {
		if stay.captain == gid && i != slot {
			f.stays[i] = berthStay{}
		}
	}
	if slot < 0 {
		return
	}
	old := f.stays[slot]
	if moving || old.captain == gid && old.voyage == voyage {
		return
	}
	f.stays[slot] = berthStay{gid, voyage, now + voyageHourMs}
}

// Return riders before the captain so a failed placement can be retried
// without deleting the vessel under anyone. A captain ashore stays there.
func (rt *Runtime) releaseOverdueBerths(division string, now int64, f *boatFleet, ships map[uint32]*visibleBoat, online map[uint32]*enterworld.Character, poses map[uint32]simulation.Spawn, out []simulation.DivisionFrames) []simulation.DivisionFrames {
	for slot, stay := range f.stays {
		ship := ships[stay.captain]
		if ship == nil || now < stay.until || simulation.BerthIndex(ship.Pose) != slot {
			continue
		}
		owner := f.captains[stay.captain]
		if owner.World.BoatVoyage != stay.voyage {
			continue
		}
		if owner.World.BoatMooring == nil && rt.liveWorld(simulation.WorldKey(division, owner.Name), owner, now).MovingAt(now) {
			continue
		}

		var ok bool
		out, ok = rt.landCrew(division, ship, online, slot, poses, out)
		if !ok {
			continue
		}
		if owner.World.BoatMooring != nil {
			ok = rt.deps.Update(owner, "boat-travel", func() bool { clearVoyage(owner); return true })
		} else {
			out, ok = rt.landOccupant(division, owner, slot, poses, out)
		}
		if !ok {
			continue
		}
		f.stays[slot] = berthStay{}
		delete(f.captains, stay.captain)
		delete(f.emptySince, stay.captain)
		delete(f.steps, stay.captain)
		delete(ships, stay.captain)
	}
	return out
}

func (rt *Runtime) landCrew(division string, ship *visibleBoat, online map[uint32]*enterworld.Character, slot int, poses map[uint32]simulation.Spawn, out []simulation.DivisionFrames) ([]simulation.DivisionFrames, bool) {
	remaining := ship.Crew[:0]
	for _, step := range ship.Crew {
		if step.GID == ship.GID {
			remaining = append(remaining, step)
			continue
		}
		var ok bool
		out, ok = rt.landOccupant(division, online[step.GID], slot, poses, out)
		if !ok {
			remaining = append(remaining, step)
		}
	}
	ship.Crew = remaining
	return out, len(remaining) == 0 || len(remaining) == 1 && remaining[0].GID == ship.GID
}

func (rt *Runtime) landOccupant(division string, c *enterworld.Character, slot int, poses map[uint32]simulation.Spawn, out []simulation.DivisionFrames) ([]simulation.DivisionFrames, bool) {
	landing, ok := simulation.FreeQuaySpot(slot, poses)
	if !ok {
		return out, false
	}
	result := rt.transferPassenger(division, c, landing, nil, 0, 0)
	if aboardShip(c) {
		return out, false
	}
	poses[enterworld.ObjectIDForCharacter(c)] = landing
	return append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: c.ID, Frames: simFrames(result.Frames)}, simulation.DivisionFrames{DivisionID: division, SourceGID: enterworld.ObjectIDForCharacter(c), ExceptCharacterID: c.ID, Frames: simFrames(result.Broadcast)}), true
}
