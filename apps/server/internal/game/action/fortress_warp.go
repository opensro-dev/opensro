/*
===========================================================================

fortress_warp.go - map coordinate warps to the authored siege world

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"path/filepath"
	"strconv"
)

const (
	siegeMapFile = "worldmap_mapinfo.txt"
	mapLeft      = 10
	mapTop       = 11
	mapRight     = 12
	mapBottom    = 13
	mapWorld     = 18
)

type siegeMap struct {
	left, top, right, bottom int
	world                    instance.DefinitionID
	fortress                 string
}

/*
================
readSiegeMaps

Map pages may cover the same region as their parent. Only the dedicated
outdoor fortress pages select a different population.
================
*/
func readSiegeMaps(dir string) []siegeMap {
	worlds := make(map[string]instance.Definition)
	for _, world := range instance.Shipped() {
		if world.Siege() {
			worlds[world.CodeName] = world
		}
	}
	var maps []siegeMap
	for _, row := range enterworld.ReadTextdataFile(filepath.Join(dir, siegeMapFile)) {
		if len(row) <= mapWorld {
			continue
		}
		w, ok := worlds[row[mapWorld]]
		if !ok {
			continue
		}
		l, e1 := strconv.Atoi(row[mapLeft])
		t, e2 := strconv.Atoi(row[mapTop])
		r, e3 := strconv.Atoi(row[mapRight])
		b, e4 := strconv.Atoi(row[mapBottom])
		if e1 != nil || e2 != nil || e3 != nil || e4 != nil || l >= r || b >= t {
			continue
		}
		maps = append(maps, siegeMap{l, t, r, b, w.ID, w.Strings[0]})
	}
	return maps
}

/*
================
warpWorld
================
*/
func (c *portalCatalog) warpWorld(region uint16) instance.ID {
	if c == nil {
		return instance.ID(domain.DefaultWorldInstance)
	}
	x, y := simulation.SectorX(region), simulation.SectorY(region)
	for _, m := range c.siegeMaps {
		if x >= m.left && x < m.right && y >= m.bottom && y < m.top && monster.FortressEnabled(m.fortress) {
			return instance.Pack(m.world, portalWorldLayer)
		}
	}
	return instance.ID(domain.DefaultWorldInstance)
}

/*
================
recoverFieldWarp

Old GM warps saved siege coordinates in the field. Only repair that
combination on fresh logins. Ordinary players still need portal admission.
================
*/
func (rt *Runtime) recoverFieldWarp(c *enterworld.Character) (travelPoint, bool) {
	if !c.GMPrivilege || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		return travelPoint{}, false
	}
	pos := simulation.SeedWorldState(c).Spawn
	world := rt.portals.warpWorld(pos.RegionID)
	if world == instance.ID(domain.DefaultWorldInstance) {
		return travelPoint{}, false
	}
	return travelPoint{spawn: pos, world: world}, true
}
