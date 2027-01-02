/*
===========================================================================
voyage.go - admission and disconnect share the harbour's division lock.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

// Keep a loading or freshly disconnected hull's actual slip for 45 seconds.
// The next admission must check the slip again even after a process restart.
func (rt *Runtime) holdSavedBerth(division string, c *enterworld.Character, now int64) {
	p := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
	if c.World.BoatMooring != nil {
		p = missionSpawnFromWorld(c.World.BoatMooring, simulation.Spawn{})
	}
	slot := simulation.BerthIndex(p)
	if slot < 0 {
		return
	}
	f := rt.fleet(division)
	gid := enterworld.ObjectIDForCharacter(c)
	if !rt.occupiedBerths(division, f, gid, now)[slot] {
		f.reservations[slot] = reservation{captain: gid, voyage: c.World.BoatVoyage, until: now + 45000, launch: true}
	}
}

// A stale voyage may survive a period with ferries disabled. Preserve the
// actual land position and ownership. If another captain now holds the
// saved berth, place a returning helmsman on the adjoining plank.
func (rt *Runtime) resumeVoyage(division string, c *enterworld.Character) {
	if c.World == nil || c.World.BoatDock == nil {
		return
	}
	if rt.BoatSurface == nil {
		// Entry already selected the land spawn. Only remove the voyage flags.
		rt.endVoyage(c)
		return
	}
	now := rt.Now().UnixMilli()
	f := rt.fleet(division)
	delete(f.viewers, c.ID)
	gid := enterworld.ObjectIDForCharacter(c)
	live := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
	hull := live
	moored := c.World.BoatMooring != nil
	if moored {
		hull = missionSpawnFromWorld(c.World.BoatMooring, simulation.Spawn{})
	}
	slot := simulation.BerthIndex(hull)
	_, wet := rt.BoatSurface(hull)
	// AdvanceBoats checks voyage age after the crew is known. A returning
	// captain can have an old voyage, a new berth and riders still aboard.
	if wet && (!moored || slot >= 0) {
		if c.World.BoatCaptain != 0 || slot < 0 {
			return
		}
		if !rt.occupiedBerths(division, f, gid, now)[slot] {
			rt.holdSavedBerth(division, c, now)
			return
		}
		if !moored {
			live = simulation.MarinaPoint(slot, true)
		}
	}
	rt.moveBetweenDeckAndShore(division, c, live, nil, nil, 0, 0)
}

/*
================
endVoyage
================
*/
func (rt *Runtime) endVoyage(c *enterworld.Character) bool {
	return rt.deps.Update(c, "boat-travel", func() bool {
		clearVoyage(c)
		return true
	})
}
