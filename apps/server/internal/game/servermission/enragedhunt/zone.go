/*
===========================================================================

zone.go - the Enraged uniques' search areas on the world map

Port-only, custom (SRO_ENRAGED_MAP_ZONES, off by default; owner,
2026-12-22). Off, no zone and no coordinate leaves the server: a hunt
shows its uniques' region names alone. On, a living unique marks a
search area (servermission.MapZone). A shard can request a circle
instead of the hunting ground. The circle is the map
block's, never the unique's: the world is cut into fixed blocks and
every unique in a block marks the block's middle, so the centre a
client receives tells the block and nothing about the spawn point
inside it. The zone's radius sets the precision: the blocks are the
largest whose corners, plus the leash, the circle still covers, so it
always holds the unique. The centre is kept in the event's state
(uniqueState.ZoneAt), so a restart redraws the same circle.

===========================================================================
*/
package enragedhunt

import (
	"math"

	"opensro.online/server/internal/game/servermission"
)

// EnvMapZones turns the uniques' map zones on ("on", "1", "true").
const EnvMapZones = "SRO_ENRAGED_MAP_ZONES"

// EnvMapCircles selects circle hints on shards that send map zones.
const EnvMapCircles = "SRO_ENRAGED_MAP_CIRCLES"

const (
	// regionUnits is an outdoor region's width in world units (192 m).
	regionUnits = 1920
	// regionAxis is the region id's byte for one axis: x is the low
	// byte, z the high one; regionRows is the outdoor half of z.
	regionAxis = 256
	regionRows = regionAxis / 2
	// tileUnits is the widest block, a field tile of the world map guide
	// (4 x 4 regions, 768 m), and tileOrigin where the tiles start on
	// both axes (the guide's origin 46, 113). Narrower blocks divide a
	// tile evenly, so a block never crosses into the next ground.
	tileUnits  = 4 * regionUnits
	tileOrigin = 2 * regionUnits
	// minBlockReachMetres is the least a radius leaves over the leash: the
	// tightest hint (128 m blocks) still hides the point.
	minBlockReachMetres = 100
)

/*
================
blockUnits

A map block's width: the guide tile over the fewest equal parts whose
half diagonal fits in what the radius leaves over the leash.
================
*/
func blockUnits(params Params) float64 {
	reach := float64((params.MapZone.RadiusMetres - params.Leash.RadiusMetres) * worldUnitsPerMetre)
	return tileUnits / math.Ceil(tileUnits/(reach*math.Sqrt2))
}

/*
================
blockMiddle

The middle of the block a point of one axis falls in, as its region and
the offset in it, held on the axis (regions regions long) at the
world's edges.
================
*/
func blockMiddle(region int, offset, block float64, regions int) (int, float64) {
	index := math.Floor((float64(region)*regionUnits + offset - tileOrigin) / block)
	middle := min(max(tileOrigin+(index+0.5)*block, 0), float64(regions*regionUnits-1))
	at := int(middle / regionUnits)
	return at, middle - float64(at*regionUnits)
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
	block := blockUnits(params)
	rx, x := blockMiddle(int(at.RegionID)%regionAxis, at.X, block, regionAxis)
	rz, z := blockMiddle(int(at.RegionID)/regionAxis, at.Z, block, regionRows)
	return &Placement{RegionID: uint16(rz*regionAxis + rx), X: x, Z: z}
}

/*
================
Handler.mapZones

One search area per living unique that drew a centre, in slot order.
================
*/
func (h Handler) mapZones(def servermission.EventDef, state eventState) []servermission.MapZone {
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
		guide := u.At.Ground
		if h.MapCircles {
			guide = ""
		}
		zones = append(zones, servermission.MapZone{RegionID: u.ZoneAt.RegionID, X: u.ZoneAt.X, Z: u.ZoneAt.Z, Radius: radius,
			Guide: guide, Tone: badgeTones[u.Build], Marker: servermission.MarkerUnique})
	}
	return zones
}
