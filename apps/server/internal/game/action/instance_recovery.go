/*
===========================================================================

instance_recovery.go - admission recovery after an instance lifetime ended

A saved layer is not a lease. Restart and expiry both invalidate it; the
return anchor is the durable way out, with the appointed rebirth fallback.
This generic recovery also works when optional worlds are no longer enabled.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
recoverClosedInstance

Admission calls this only when the saved world has no live allocation.
Do not repair an arbitrary missing permanent world into a silent teleport.
================
*/
func (rt *Runtime) recoverClosedInstance(division string, c *enterworld.Character) bool {
	if c == nil || rt.Monsters == nil {
		return false
	}
	id := instance.ID(domain.CharacterWorldInstance(c))
	definition, known := instance.Lookup(id.Definition())
	if (c.World == nil || c.World.InstanceReturn == nil) && (!known || definition.NativeType != 1) {
		return false
	}
	point := rt.appointedRebirth(division, c)
	if c.World != nil && c.World.InstanceReturn != nil {
		anchor := *c.World.InstanceReturn
		world := instance.ID(anchor.PackedInstance)
		if world == 0 {
			world = instance.ID(domain.DefaultWorldInstance)
		}
		if _, open := rt.Monsters.PopulationLease(division, world); open {
			point = travelPoint{world: world, spawn: simulation.Spawn{RegionID: anchor.RegionID,
				X: float64(anchor.X), Y: float64(anchor.Y), Z: float64(anchor.Z), Angle: anchor.Angle}}
		}
	}
	if _, open := rt.Monsters.PopulationLease(division, point.world); !open {
		point = travelPoint{world: instance.ID(domain.DefaultWorldInstance), spawn: defaultRebirthPoint(c)}
	}
	if !rt.deps.Update(c, "closed-instance-recovery", func() bool {
		state := simulation.SeedWorldState(c)
		state.Spawn, state.SpawnSet, state.MoveSegment = point.spawn, true, nil
		writeBackWorld(c, state)
		rt.setCombatPetWorld(c, point.world)
		c.World.InstanceReturn = nil
		return true
	}) {
		return false
	}
	rt.Worlds.Forget(simulation.WorldKey(division, c.Name))
	return true
}
