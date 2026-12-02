/*
===========================================================================

fortress_structures.go - the structures a fortress world starts with

A fortress structure stands on an event zone: eventzonedata.txt names each
zone (STRUCTURE_POS_JA_GATE_01), its kind, its default structure codename
and its world; navmesh\objectstring.ifo places it (the server bundle's
world-authority/structure-zones.json). The retail shard keeps installed
structures in _SiegeFortressStruct and installs new ones through
_SiegeFortressStructInsert; nothing in the server creates a fortress's
first structures, which a new shard's database holds.

The Forgotten World's gate zones use the same table and spawn path
(forgotten-world-triggers-v1188.md claim 5): their Param1 is the OBJECT
kind 4 and their world is INS_GOD_*. Only with SRO_FORGOTTEN_WORLD_ENTRY
on do they join; each new layer then stands its gates closed until a
trigger switches one on.

INFERENCE: a fresh shard's fortress holds, on every placed zone of kinds 1
(fort stone, guard towers) and 3 (gates), that zone's default structure.
Kind 2 zones (barricades) are nests that start vacant: a barricade stands
there only once construction (0x71E1 action 0x0A) or the barricade manual
places it. A default whose record has no hit points (the _00 defensive
sites) is an unbuilt site, not a live object. The headquarters sites
(STRUCTURE_HEADQUARTERS_00, TID4 5, no hit points) are nests that start
vacant too: a camp stands there only once an attacking guild's camp manual
raises it (action/siege_manual.go). The template keeps no hit-point-less
reference, so a site's nest names the camp the site becomes, its first
target in siegestructupgradedata.txt (_00 becomes _01), as the server's
camp manual looks it up. Each structure is one ordinary
population nest of its fortress world: one instance, no respawn, never
roaming.

===========================================================================
*/
package enterworld

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
)

const (
	// eventzonedata kinds that start built (1), barricade sites (2) and
	// gates (3).
	eventZoneBuilt     = "1"
	eventZoneBarricade = "2"
	eventZoneGate      = "3"
	// eventZoneGodObject is the Forgotten World gates' OBJECT kind (the
	// zone's _RefEventZone Param1; forgotten-world-triggers-v1188.md claim 5).
	eventZoneGodObject = "4"
	// structureKindHeadquarters is a structure's TypeID4 for a camp and its
	// site (the server's headquarters type test: 1/2/5/5).
	structureKindHeadquarters = 5
)

/*
================
structureZone

One placed event zone of world-authority/structure-zones.json.
================
*/
type structureZone struct {
	Name     string  `json:"name"`
	RegionID uint16  `json:"regionId"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Z        float64 `json:"z"`
}

/*
================
appendFortressStructures

Adds each fortress world's starting structures to the population template.
An empty zones path leaves the template alone (fixtures); a named file that
is missing is a data-contract error.
================
*/
func appendFortressStructures(template monster.Template, textdataDir, zonesPath string) (monster.Template, error) {
	if zonesPath == "" {
		return template, nil
	}
	data, err := os.ReadFile(zonesPath)
	if err != nil {
		return monster.Template{}, fmt.Errorf("fortress structures: %w (rebuild the server game data)", err)
	}
	var file struct {
		Format string          `json:"format"`
		Zones  []structureZone `json:"zones"`
	}
	if err := json.Unmarshal(data, &file); err != nil || file.Format != "sro-server-structure-zones" {
		return monster.Template{}, fmt.Errorf("fortress structures: %s is not a structure-zone projection", zonesPath)
	}
	placed := make(map[string]structureZone, len(file.Zones))
	for _, zone := range file.Zones {
		placed[zone.Name] = zone
	}
	refs := make(map[string]monster.MonsterRef)
	for _, ref := range template.Refs {
		if ref.Structure {
			refs[ref.Codename] = ref
		}
	}
	camps := headquartersCamps(textdataDir, refs)
	templeGateZones := template.TempleTriggers != nil
	var nests []monster.NestRow
	for _, row := range ReadTextdataFile(filepath.Join(textdataDir, "eventzonedata.txt")) {
		if len(row) < 11 || row[0] != "1" {
			continue
		}
		world := strings.TrimSpace(row[10])
		zoneName := strings.TrimSpace(row[2])
		godZone := templeGateZones && row[4] == eventZoneGodObject && strings.HasPrefix(zoneName, "POS_STRUCTURE_GOD_")
		if !godZone && (row[4] != eventZoneBuilt && row[4] != eventZoneBarricade && row[4] != eventZoneGate) {
			continue
		}
		if !godZone && !strings.HasPrefix(world, "INS_FORT_") {
			continue
		}
		zone, ok := placed[zoneName]
		if !ok {
			if godZone {
				return monster.Template{}, fmt.Errorf("temple gate zone %q has no objectstring placement (rebuild the server game data)", zoneName)
			}
			continue
		}
		ref, ok := refs[strings.TrimSpace(row[9])]
		camp, campSite := camps[strings.TrimSpace(row[9])]
		campSite = campSite && !ok && !godZone
		if campSite {
			ref, ok = camp, true
		}
		if !ok || ref.MaxHP == 0 {
			if godZone {
				return monster.Template{}, fmt.Errorf("temple gate zone %q names missing structure %q", zoneName, row[9])
			}
			continue
		}
		id, err := strconv.ParseUint(row[1], 10, 32)
		if err != nil || id == 0 {
			return monster.Template{}, fmt.Errorf("fortress structures: event zone %q has no id", zoneName)
		}
		nest := func(worldCode string) monster.NestRow {
			return monster.NestRow{
				WorldCode:     worldCode,
				SpawnPoint:    monster.SpawnPoint{RefObjID: ref.RefObjID, RegionID: zone.RegionID, X: zone.X, Y: zone.Y, Z: zone.Z},
				PolicyPinned:  true,
				MaxCount:      1,
				EventStructID: uint32(id),
				StartVacant:   !godZone && (row[4] == eventZoneBarricade || campSite),
			}
		}
		if godZone {
			// The gate rows' world column is "xxx": the worlds come from the
			// triggers that switch the zone, not from eventzonedata
			// (forgotten-world-triggers-v1188.md claim 5). Tier worlds share
			// geography, so one zone can stand in several worlds.
			worlds := template.TempleTriggers.WorldsForZone(zoneName)
			if len(worlds) == 0 {
				return monster.Template{}, fmt.Errorf("temple gate zone %q is switched by no world trigger", zoneName)
			}
			for _, worldID := range worlds {
				code, known := temple.CodeName(worldID)
				if !known {
					return monster.Template{}, fmt.Errorf("temple gate zone %q names unknown world %d", zoneName, worldID)
				}
				nests = append(nests, nest(code))
			}
			continue
		}
		nests = append(nests, nest(world))
	}
	return template.WithAdditionalNests(nests), nil
}

/*
================
headquartersCamps

Each headquarters site's camp: the first target its siegestructupgradedata
row names, when that is a headquarters structure.
================
*/
func headquartersCamps(textdataDir string, refs map[string]monster.MonsterRef) map[string]monster.MonsterRef {
	camps := map[string]monster.MonsterRef{}
	for _, row := range ReadTextdataFile(filepath.Join(textdataDir, structureUpgradeFile)) {
		if len(row) <= structureUpgradeTargetColumn || row[0] != "1" {
			continue
		}
		camp, ok := refs[strings.TrimSpace(row[structureUpgradeTargetColumn])]
		if ok && camp.TypeID4 == structureKindHeadquarters {
			camps[strings.TrimSpace(row[1])] = camp
		}
	}
	return camps
}
