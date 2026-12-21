/*
===========================================================================

zone.go - the Enraged uniques' loose circles on the world map

Port-only, custom (SRO_SERVER_MISSIONS; owner, 2026-12-21). Each living
unique gets one circle (servermission.MapZone) on the client's world
map, so players know where to hunt without being handed the point. The
centre is drawn once, at the search, within RadiusMetres less the leash
radius of the point: the leash keeps the unique within its radius of
the point, so the circle always holds it. The centre is kept in the
event's state (uniqueState.ZoneAt), so a restart redraws the same
circle, and the view only ever carries the centre and the radius.

===========================================================================
*/
package enragedhunt

import (
	"math"

	"opensro.online/server/internal/game/servermission"
)

const (
	// regionUnits is an outdoor region's width in world units (192 m).
	regionUnits = 1920
	// regionAxis is the region id's byte for one axis: x is the low
	// byte, z the high one.
	regionAxis = 256
	// degreesPerTurn draws the centre's bearing in whole degrees.
	degreesPerTurn = 360
)

/*
================
Handler.zoneCentre

The centre of the unique's map zone, a random bearing and distance from
the point (at most the zone's radius less the leash's), carried into
the region it falls in; nil when the event draws no zone.
================
*/
func (h Handler) zoneCentre(params Params, at Placement) *Placement {
	if params.MapZone == nil {
		return nil
	}
	reach := (params.MapZone.RadiusMetres - params.Leash.RadiusMetres) * worldUnitsPerMetre
	distance := float64(h.Random(reach + 1))
	bearing := float64(h.Random(degreesPerTurn)) * math.Pi / (degreesPerTurn / 2)
	x := float64(int(at.RegionID)%regionAxis)*regionUnits + at.X + distance*math.Cos(bearing)
	z := float64(int(at.RegionID)/regionAxis)*regionUnits + at.Z + distance*math.Sin(bearing)
	rx, rz := math.Floor(x/regionUnits), math.Floor(z/regionUnits)
	if rx < 0 || rz < 0 || rx >= regionAxis || rz >= regionAxis/2 {
		// Off the world's edge: the point itself still lies in the circle.
		return &Placement{RegionID: at.RegionID, X: at.X, Z: at.Z}
	}
	return &Placement{RegionID: uint16(rz)*regionAxis + uint16(rx), X: x - rx*regionUnits, Z: z - rz*regionUnits}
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
		zones = append(zones, servermission.MapZone{RegionID: u.ZoneAt.RegionID, X: u.ZoneAt.X, Z: u.ZoneAt.Z, Radius: radius,
			Guide: u.At.Ground, Tone: badgeTones[u.Build], Marker: servermission.MarkerUnique})
	}
	return zones
}
