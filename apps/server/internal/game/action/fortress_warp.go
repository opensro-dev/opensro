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
	mapOffsets   = 14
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
outdoor fortress pages select a different population. An edge that lies
some pixels into a sector (columns 14-17, in the edges' order) covers that
sector too: the Hotan stone stands in such a row.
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
		if edges, ok := siegeMapEdges(row); ok {
			edges.world, edges.fortress = w.ID, w.Strings[0]
			maps = append(maps, edges)
		}
	}
	return maps
}

/*
================
siegeMapEdges

The sectors a page's row covers, wholly or in part. right and top name
the first sector behind the page.
================
*/
func siegeMapEdges(row []string) (siegeMap, bool) {
	var edges siegeMap
	for _, edge := range []struct {
		sector *int
		column int
		// outward is the offset's sign for an edge that reaches into the
		// next sector.
		outward int
	}{{&edges.left, mapLeft, -1}, {&edges.top, mapTop, 1}, {&edges.right, mapRight, 1}, {&edges.bottom, mapBottom, -1}} {
		sector, sectorErr := strconv.Atoi(row[edge.column])
		offset, offsetErr := strconv.Atoi(row[edge.column-mapLeft+mapOffsets])
		if sectorErr != nil || offsetErr != nil {
			return siegeMap{}, false
		}
		*edge.sector = sector
		if offset*edge.outward > 0 {
			*edge.sector += edge.outward
		}
	}
	return edges, edges.left < edges.right && edges.bottom < edges.top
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
