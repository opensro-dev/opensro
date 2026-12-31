// Town waiting positions are built once from the same outdoor navigation as the agents.
package main

import (
	"math"

	"opensro.online/server/internal/game/caravanai"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	standCount      = caravanai.RosterHunters + caravanai.RosterTraders
	standClearance  = 2 * caravanai.UnitsPerMeter
	standSeparation = 2 * standClearance
	standInner      = 7 * caravanai.UnitsPerMeter
	standOuter      = 28 * caravanai.UnitsPerMeter
	standBearings   = 32
	standRings      = (standOuter-standInner)/standSeparation + 1
	standSpokes     = 8
	standTolerance  = 0.5
)

// Keep a clear approach to the counter and leave space around other shopkeepers.
func (game *gameplayPlane) caravanStands(home caravanai.Waypoint) []caravanai.Waypoint {
	if game.water == nil || game.movement == nil {
		return nil
	}
	center := monster.Pose{RegionID: home.RegionID, X: float64(home.X), Y: float64(home.Y), Z: float64(home.Z)}
	var avoid []caravanai.Waypoint
	for _, npc := range game.items.NpcRoster {
		p := npc.Spawn
		at := caravanai.Waypoint{RegionID: p.RegionID, X: float32(p.X), Z: float32(p.Z)}
		if caravanai.WaypointDistance(home, at) < standOuter+standSeparation {
			avoid = append(avoid, at)
		}
	}
	spots := make([]caravanai.Waypoint, 0, standCount)
	for i := 0; i < standBearings*standRings && len(spots) < standCount; i++ {
		radius := standInner + (i/standBearings)*standSeparation
		goal := standOffset(center, float64(radius), i%standBearings, standBearings)
		at, ok := game.caravanStand(center, goal, avoid)
		if !ok {
			continue
		}
		spots = append(spots, at)
		avoid = append(avoid, at)
	}
	return spots
}

func standOffset(p monster.Pose, radius float64, index, count int) monster.Pose {
	angle := 2 * math.Pi * float64(index) / float64(count)
	point := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: p.RegionID, X: p.X + radius*math.Cos(angle), Z: p.Z + radius*math.Sin(angle)})
	return monster.Pose{RegionID: point.RegionID, X: point.X, Y: p.Y, Z: point.Z}
}

// Reject clipped paths, including a free center with a wall across the cart footprint.
func (game *gameplayPlane) caravanStand(center, goal monster.Pose, avoid []caravanai.Waypoint) (caravanai.Waypoint, bool) {
	at := caravanai.Waypoint{RegionID: goal.RegionID, X: float32(goal.X), Z: float32(goal.Z)}
	for _, p := range avoid {
		if caravanai.WaypointDistance(p, at) < standSeparation-standTolerance {
			return at, false
		}
	}
	rest, ok := game.clearStandLeg(center, goal)
	if !ok {
		return at, false
	}
	if _, ok = game.clearStandLeg(rest, center); !ok {
		return at, false
	}
	for i := 0; i < standSpokes; i++ {
		if _, ok = game.clearStandLeg(rest, standOffset(rest, standClearance, i, standSpokes)); !ok {
			return at, false
		}
	}
	at.Y = float32(rest.Y)
	return at, true
}

func (game *gameplayPlane) clearStandLeg(from, to monster.Pose) (monster.Pose, bool) {
	path := game.water.PlanMonsterPathFrom(from, simulation.NavOwner{}, to)
	if path == nil || path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
		return monster.Pose{}, false
	}
	p := path.Rest()
	return p, p.RegionID == to.RegionID && math.Hypot(p.X-to.X, p.Z-to.Z) < standTolerance
}
