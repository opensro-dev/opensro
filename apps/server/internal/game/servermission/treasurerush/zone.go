/*
===========================================================================

zone.go - the Treasure Rush's hunting grounds on the panel and the map

Port-only, custom (SRO_SERVER_MISSIONS). In hunting grounds the panel
shows one row per announced ground, the newest wave first, and, with
mapZone, each ground that still holds a chest marks a gold zone on the
world map naming its monster (a client with the world map guide tints
the ground; an older one draws the circle around the chests' centre),
linked from its row. A ground whose chests are all gone leaves the map
and its row stands muted. No chest's point is ever sent: the centre is
the mean of the ground's ten.

===========================================================================
*/
package treasurerush

import (
	"math"

	"opensro.online/server/internal/game/servermission"
)

const (
	// maxGroundRows keeps the ground rows within DetailRowsMax beside
	// the wave and next-wave rows.
	maxGroundRows = servermission.DetailRowsMax - 2
	// regionUnits is an outdoor region's width in world units (192 m);
	// regionAxis splits a region id into its x (low byte) and z.
	regionUnits = 1920
	regionAxis  = 256
)

/*
================
groundKey

A wave's ground: the wave and the ground's index in it.
================
*/
type groundKey struct {
	wave, ground int
}

/*
================
groundStanding

A ground's standing chests: their counts by rarity and the sum of their
points in absolute world units.
================
*/
type groundStanding struct {
	counts [4]int
	sumX   float64
	sumZ   float64
	n      int
}

/*
================
groundView

The ground rows and, with mapZone, their zones.
================
*/
func groundView(params Params, state eventState) ([]servermission.DetailRow, []servermission.MapZone) {
	standing := groundsStanding(state)
	var rows []servermission.DetailRow
	var zones []servermission.MapZone
	for _, key := range announcedGrounds(state) {
		if len(rows) == maxGroundRows {
			break
		}
		ground, at := standing[key], state.Waves[key.wave].Grounds[key.ground]
		var counts *[4]int
		if ground != nil {
			counts = &ground.counts
		}
		row := countsRow(params.Regions[at.Region].Name, counts)
		if params.MapZone != nil && ground != nil && len(zones) < servermission.MapZonesMax {
			zones = append(zones, ground.zone(at.Codename, params.MapZone.RadiusMetres))
			row.Zone = len(zones)
		}
		rows = append(rows, row)
	}
	return rows, zones
}

/*
================
announcedGrounds

Every announced wave's grounds, the newest wave first.
================
*/
func announcedGrounds(state eventState) []groundKey {
	var keys []groundKey
	for wave := len(state.Waves) - 1; wave >= 0; wave-- {
		if state.Waves[wave].Status != waveAnnounced {
			continue
		}
		for ground := range state.Waves[wave].Grounds {
			keys = append(keys, groundKey{wave: wave, ground: ground})
		}
	}
	return keys
}

/*
================
groundsStanding

The standing chests of every ground (none: no entry).
================
*/
func groundsStanding(state eventState) map[groundKey]*groundStanding {
	standing := map[groundKey]*groundStanding{}
	for _, c := range state.Chests {
		if c.Status != stateStanding && c.Status != stateRemoving {
			continue
		}
		key := groundKey{wave: c.Wave, ground: c.Ground}
		if standing[key] == nil {
			standing[key] = &groundStanding{}
		}
		ground := standing[key]
		ground.counts[rarityOf(c.Rarity)]++
		ground.sumX += float64(int(c.At.RegionID)%regionAxis)*regionUnits + c.At.X
		ground.sumZ += float64(int(c.At.RegionID)/regionAxis)*regionUnits + c.At.Z
		ground.n++
	}
	return standing
}

/*
================
groundStanding.zone

The gold zone around the chests' centre, carried into its region.
================
*/
func (g groundStanding) zone(codename string, radiusMetres int) servermission.MapZone {
	x, z := g.sumX/float64(g.n), g.sumZ/float64(g.n)
	rx, rz := math.Floor(x/regionUnits), math.Floor(z/regionUnits)
	return servermission.MapZone{RegionID: uint16(rz)*regionAxis + uint16(rx), X: x - rx*regionUnits, Z: z - rz*regionUnits,
		Radius: float64(radiusMetres * worldUnitsPerMetre), Guide: codename, Tone: servermission.ToneGold,
		Marker: servermission.MarkerTreasure}
}
