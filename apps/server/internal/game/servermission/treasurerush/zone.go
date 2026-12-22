/*
===========================================================================

zone.go - the Treasure Rush's hunting grounds on the panel and the map

Port-only, custom (SRO_SERVER_MISSIONS). In hunting grounds the panel
shows the newest grounds first, keeping active ones in view, and, with
mapZone, each ground that still holds a chest marks a gold zone on the
world map naming its monster (a client with the world map guide tints
the ground; an older one draws the circle around its centre), linked
from its row. A ground whose chests are all gone leaves the map and its
row stands muted. No chest's point is ever sent, directly or by
difference: the centre is the middle of the ground's guide tile
(Ground.Centre), fixed and public (review of #6635: a mean of the
standing chests named the last one).

===========================================================================
*/
package treasurerush

import (
	"opensro.online/server/internal/game/servermission"
)

const (
	// maxGroundRows keeps the ground rows within DetailRowsMax beside
	// the wave and next-wave rows.
	maxGroundRows = servermission.DetailRowsMax - 2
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

A ground's standing chests, counted by rarity.
================
*/
type groundStanding struct {
	counts [4]int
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
	for _, key := range panelGrounds(announcedGrounds(state), standing) {
		ground, at := standing[key], state.Waves[key.wave].Grounds[key.ground]
		var counts *[4]int
		if ground != nil {
			counts = &ground.counts
		}
		row := countsRow(params.Regions[at.Region].Name, counts)
		if params.MapZone != nil && ground != nil && at.Centre != 0 && len(zones) < servermission.MapZonesMax {
			zones = append(zones, groundZone(at.Ground, params.MapZone.RadiusMetres))
			row.Zone = len(zones)
		}
		rows = append(rows, row)
	}
	return rows, zones
}

/*
================
panelGrounds

Keep the wave order while everything fits. On overflow, reserve the
limited rows for searchable grounds before showing cleared ones.
================
*/
func panelGrounds(keys []groundKey, standing map[groundKey]*groundStanding) []groundKey {
	if len(keys) <= maxGroundRows {
		return keys
	}
	live := make([]groundKey, 0, maxGroundRows)
	var cleared []groundKey
	for _, key := range keys {
		if standing[key] == nil {
			cleared = append(cleared, key)
			continue
		}
		live = append(live, key)
		if len(live) == maxGroundRows {
			return live
		}
	}
	return append(live, cleared[:maxGroundRows-len(live)]...)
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
		standing[key].counts[rarityOf(c.Rarity)]++
	}
	return standing
}

/*
================
groundZone

The gold zone at the ground's guide tile middle. A ground without a
centre (a state an older build saved) marks none: the caller skips it.
================
*/
func groundZone(ground Ground, radiusMetres int) servermission.MapZone {
	return servermission.MapZone{RegionID: ground.Centre, Radius: float64(radiusMetres * worldUnitsPerMetre),
		Guide: ground.Codename, Tone: servermission.ToneGold, Marker: servermission.MarkerTreasure}
}
