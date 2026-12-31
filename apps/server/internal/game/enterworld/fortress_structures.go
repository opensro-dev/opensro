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
places it. The defensive positions and headquarters sites stand from the
start as their level-0 bases (the _00 records, no hit points): the v1.188
shard registers each with HP 0 and its spawn pass tests no hit points. An
upgrade or a camp manual replaces the base (action/fortress_upgrade.go,
action/siege_manual.go). Jangan's six wall sites, DEFENSIVE_01..06, are
named by the wall meshes' own event cells: objectstring lists them as *_R0
rows without an object id. The v1.188 server reads the name without its
suffix (98D2C0) and takes the site's place from the cells' centre, which is
where the row stands, so the sites hold their bases like the others. A zone
objectstring does not place at all (DEFENSIVE_17) spawns nothing: the spawn
pass drops it on its position check. A nest whose
default is a camp rather than a base (no shipped data) still starts
vacant. Each structure is one ordinary
population nest of its fortress world: one instance, no respawn, never
roaming.

===========================================================================
*/
package enterworld

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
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
	// structureYawToHeading turns a zone's objectstring yaw (the map
	// editor's yaw: o2 places the same BSR, big_gate_ja.bsr, at
	// STRUCTURE_POS_JA_GATE_01 with yaw 0) into the wire bearing. The
	// client adds a quarter turn to every spawn heading
	// (spawn pose parse, client 853012 -> 8535A0), so the
	// bearing is the yaw less a quarter turn, as the server's own facing
	// codec writes it (simulation.HeadingFromMovement).
	structureYawToHeading = -math.Pi / 2
	// dungeonObjectStringYawLag is what a dungeon region's objectstring yaw
	// lacks to match the map editor's yaw (#6108). Every Flame Mountain gate
	// (region 0x8012, 20 of 20) names its doorway cells with the editor's
	// yaw ("pos_structure_god_big_gate_flame_1_r90"; plus its room block's
	// yaw) and its objectstring row is a quarter turn less; the room's
	// static flame_lroom_door doors agree with the editor. Field rows
	// (Jangan's gates, the Wreck gates' "_r30" = 30) carry the editor's yaw
	// as is. INFERENCE: the native server's dungeon yaw step was not traced.
	dungeonObjectStringYawLag = math.Pi / 2
	// headingWordsPerTurn is the full circle of Tab_RefNest.wInitialDir
	// (monster.InitialDirRadians divides by it).
	headingWordsPerTurn = 65535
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
	// Yaw is the objectstring yaw in radians, the native server's spawn
	// angle for the structure.
	Yaw float64 `json:"yaw"`
}

/*
================
zoneEditorYaw

The yaw the map editor placed the zone's structure at: the objectstring
yaw, plus the quarter turn a dungeon region's row lacks.
================
*/
func zoneEditorYaw(zone structureZone) float64 {
	if simulation.PlaneKindOf(zone.RegionID) == simulation.PlaneCave {
		return zone.Yaw + dungeonObjectStringYawLag
	}
	return zone.Yaw
}

/*
================
structureInitialDir

The nest heading word that makes the client draw the structure at its
zone's yaw, the way the map editor placed it. INFERENCE: the native
server's own yaw-to-word step was not traced; the result is what the
client's quarter turn needs to land on the editor's placement.
================
*/
func structureInitialDir(yaw float64) uint16 {
	turn := math.Mod(yaw+structureYawToHeading, 2*math.Pi)
	if turn < 0 {
		turn += 2 * math.Pi
	}
	return uint16(int64(math.Round(turn/(2*math.Pi)*headingWordsPerTurn)) % headingWordsPerTurn)
}

/*
================
switchedOffFortressWorlds

The siege worlds (gameworlddata codenames) whose fortress switch is off
(#5322, port-only): their structures do not stand. A siege world names
its fortress in its first string column, as Authority.ForWorld reads it.
================
*/
func switchedOffFortressWorlds() map[string]bool {
	off := map[string]bool{}
	for _, definition := range instance.Shipped() {
		if definition.Siege() && !monster.FortressEnabled(definition.Strings[0]) {
			off[definition.CodeName] = true
		}
	}
	return off
}

/*
================
placedStructureZones

The placed zones by codename. A "_R<degrees>" row is a zone the mesh cells
name themselves, so it stands under the name without the suffix, unless a
row carries that name already.
================
*/
func placedStructureZones(zones []structureZone) map[string]structureZone {
	placed := make(map[string]structureZone, len(zones))
	for _, zone := range zones {
		placed[zone.Name] = zone
	}
	for _, zone := range zones {
		name, named := simulation.NamedEventZone(strings.ToLower(zone.Name))
		if _, taken := placed[name]; named && !taken {
			placed[name] = zone
		}
	}
	return placed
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
	placed := placedStructureZones(file.Zones)
	refs := make(map[string]monster.MonsterRef)
	for _, ref := range template.Refs {
		if ref.Structure {
			refs[ref.Codename] = ref
		}
	}
	camps := headquartersCamps(textdataDir, refs)
	templeGateZones := template.TempleTriggers != nil
	off := switchedOffFortressWorlds()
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
		if !godZone && (!strings.HasPrefix(world, "INS_FORT_") || off[world]) {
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
		// A built zone's level-0 structure has no hit points and still
		// stands: the v1.188 shard registers every defensive position and
		// headquarters site of a fortress with HP 0 (_SiegeFortressStruct)
		// and SpawnRegisteredStructures spawns each row with no HP test.
		if !ok || ref.MaxHP == 0 && row[4] != eventZoneBuilt {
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
				InitialDir:    structureInitialDir(zoneEditorYaw(zone)),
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
