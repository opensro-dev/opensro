/*
===========================================================================

zone.go - the Enraged uniques' search areas on the world map

Port-only, custom (SRO_ENRAGED_MAP_ZONES, off by default; owner,
2026-12-22). Off, no zone and no coordinate leaves the server: a hunt
shows its uniques' region names alone. On, each living unique marks one circle (servermission.MapZone) on the client's world
map, so players know which area to search. The circle is the map
block's, never the unique's: the world is cut into fixed blocks of
blockRegions x blockRegions regions and every unique in a block marks
the block's middle, so the centre a client receives tells the block and
nothing about the spawn point inside it. The radius covers the whole
block plus the leash (Params.validate), so the circle always holds the
unique. The centre is kept in the event's state (uniqueState.ZoneAt),
so a restart redraws the same circle.

===========================================================================
*/
package enragedhunt

import (
	"math"

	"opensro.online/server/internal/game/servermission"
)

// EnvMapZones turns the uniques' map zones on ("on", "1", "true").
const EnvMapZones = "SRO_ENRAGED_MAP_ZONES"

const (
	// regionUnits is an outdoor region's width in world units (192 m).
	regionUnits = 1920
	// regionAxis is the region id's byte for one axis: x is the low
	// byte, z the high one; regionRows is the outdoor half of z.
	regionAxis = 256
	regionRows = regionAxis / 2
	// blockRegions is a map block's width in regions (768 m), and
	// blockOffset where the blocks start on both axes: the world map
	// guide's field tiles (origin 46, 113; 4 x 4 regions), so a block is
	// one guide tile.
	blockRegions = 4
	blockOffset  = 2
)

// blockReachMetres is the farthest a point of a block lies from its
// middle, rounded up: half the block's diagonal (544 m).
var blockReachMetres = int(math.Ceil(blockRegions * regionUnits * math.Sqrt2 / 2 / worldUnitsPerMetre))

/*
================
blockMiddle

The middle region of the map block a region axis falls in, held on the
axis at the world's far edge.
================
*/
func blockMiddle(region, limit int) int {
	first := (region+blockRegions-blockOffset)/blockRegions*blockRegions - (blockRegions - blockOffset)
	return min(first+blockRegions/2, limit-1)
}

/*
================
zoneCentre

The middle of the map block the unique's point lies in, the same for
every point of the block; nil when the event draws no zone.
================
*/
func zoneCentre(params Params, at Placement) *Placement {
	if params.MapZone == nil {
		return nil
	}
	x := blockMiddle(int(at.RegionID)%regionAxis, regionAxis)
	z := blockMiddle(int(at.RegionID)/regionAxis, regionRows)
	return &Placement{RegionID: uint16(z*regionAxis + x)}
}

/*
================
mapZones

One circle per living unique that drew a centre, in slot order.
================
*/
func mapZones(def servermission.EventDef, state eventState) []servermission.MapZone {
	params, err := paramsOf(def)
	if err != nil || params.MapZone == nil {
		return nil
	}
	radius := float64(params.MapZone.RadiusMetres * worldUnitsPerMetre)
	var zones []servermission.MapZone
	for _, u := range state.Uniques {
		if u.ZoneAt == nil || (u.Status != stateActive && u.Status != stateExpiring) {
			continue
		}
		zones = append(zones, servermission.MapZone{RegionID: u.ZoneAt.RegionID, X: u.ZoneAt.X, Z: u.ZoneAt.Z, Radius: radius})
	}
	return zones
}
