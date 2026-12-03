/*
===========================================================================

event_zone_gate.go - the event-zone doorway rule on placed object cells

A gate mesh's nav cells name the doorway's event zone, so the cell
walker's event callback can find the zone's state. The gate meshes' own
cells carry one generic event name ("event" / "EVENT"), and natively the
object's placement in navmesh\objectstring.ifo gives that name its zone
codename; the Wreck and Flame room meshes instead name the zone in the
cell's own event name with the gate's yaw as a suffix ("..._r30"). The
v1.188 server's nav loader strips that suffix, binds the generic name to
the placement, and routes each change of event area to the registered
callback (../research/findings/event-zone-gate-blocking-v1188.md,
../research/findings/forgotten-world-named-gate-doorways-v1188.md). The port's structure-zones projection keeps
those placements (world-authority/structure-zones.json); this file matches
a decoded nav placement to one and answers whether the doorway may be
crossed, from the rule the action lane injects.

The callback's decision is not here: the movement package must
not import game state, so the action lane installs a simulation.GateRule on
the runtime. The zero rule passes every crossing, the package's fail-open
posture for missing data.

===========================================================================
*/
package movement

import (
	"encoding/json"
	"math"
	"os"
	"strings"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	// structureZoneMatchTolerance is how close a nav placement and an
	// objectstring row must stand to be the same object. The two rows are
	// authored from the same coordinates, so shipped matches are exact;
	// the tolerance absorbs the float32 round trip the projections take
	// (port choice, recorded in the PR).
	structureZoneMatchTolerance = 0.05
	// genericEventName is the event-name list entry natively replaced by
	// the placement's zone codename (the server's loader tests both
	// "event" and "EVENT").
	genericEventName = "EVENT"
	// cellEventEntering / cellEventLeaving are the two direction bits of a
	// cell's extra byte: 0x40 permits the entering event, 0x80 the leaving
	// one (the server's event router shifts out the two high bits; the client's
	// navigationEventDirection mirrors the same two bits).
	cellEventEntering byte = 0x40
	cellEventLeaving  byte = 0x80
)

/*
================
structureZones

The objectstring placements the server bundle publishes, loaded once.
================
*/
type structureZones struct {
	zones []structureZoneBinding
}

/*
================
structureZoneBinding

One objectstring row: the zone codename and the placement it names. The
object id packs the region over the row's local object id, exactly as the
file's first column does.
================
*/
type structureZoneBinding struct {
	name     string
	objectID uint32
	regionID uint16
	x, z     float64
}

/*
================
loadStructureZones

The bundle's world-authority/structure-zones.json, or nil when the file is
absent or malformed (fail open: no placement binds to a zone, so no gate
blocks). The read runs once per validator; the file is build output beside
the movement root, not a data-driven path, so it reads through os directly.
================
*/
func (v *WaterValidator) loadStructureZones() *structureZones {
	v.structureZonesOnce.Do(func() {
		if v.structureZonesFile == "" {
			return
		}
		read := v.structureZonesRead
		if read == nil {
			read = os.ReadFile
		}
		raw, err := read(v.structureZonesFile)
		if err != nil {
			return
		}
		var file struct {
			Format string                   `json:"format"`
			Zones  []structureZonePlacement `json:"zones"`
		}
		if err := json.Unmarshal(raw, &file); err != nil || file.Format != "sro-server-structure-zones" {
			return
		}
		zones := &structureZones{zones: make([]structureZoneBinding, 0, len(file.Zones))}
		for _, zone := range file.Zones {
			zones.zones = append(zones.zones, structureZoneBinding{
				name:     strings.ToUpper(strings.TrimSpace(zone.Name)),
				objectID: zone.ObjectID,
				regionID: zone.RegionID,
				x:        zone.X,
				z:        zone.Z,
			})
		}
		v.structureZones = zones
	})
	return v.structureZones
}

/*
================
structureZonePlacement

The published structure-zones.json row fields the binding reads.
================
*/
type structureZonePlacement struct {
	Name     string  `json:"name"`
	ObjectID uint32  `json:"objectId"`
	RegionID uint16  `json:"regionId"`
	X        float64 `json:"x"`
	Z        float64 `json:"z"`
}

/*
================
zoneForPlacement

The zone codename of the objectstring placement this nav placement is, or
"". Native binds a generic "event" by the placement's object id alone,
`region << 16 | uid` (the v1.188 server's event registration), whatever the row's authored
position; an exact id match answers at once. A row whose id does not match
this bundle's placement id falls back to the position test: within the
tolerance, nearest wins (port choice, for rows the bundle renumbers); the
0xffff rows of the Wreck and Flame zones name no map placement and match
nothing here.
================
*/
func (z *structureZones) zoneForPlacement(placement objectNavPlacement, seedRegionID uint16) string {
	if z == nil {
		return ""
	}
	objectID := uint32(placement.regionID)<<16 | uint32(placement.localUID)
	for i := range z.zones {
		if z.zones[i].objectID == objectID {
			return z.zones[i].name
		}
	}
	// The placement's position is in its bundle's seed frame; the
	// objectstring row is in its own region's frame.
	best, bestDistance := "", math.Inf(1)
	for i := range z.zones {
		zone := &z.zones[i]
		offsetX := float64(simulation.SectorX(zone.regionID)-simulation.SectorX(seedRegionID)) * simulation.NativeRegionSize
		offsetZ := float64(simulation.SectorY(zone.regionID)-simulation.SectorY(seedRegionID)) * simulation.NativeRegionSize
		dx, dz := math.Abs(zone.x+offsetX-placement.x), math.Abs(zone.z+offsetZ-placement.z)
		if dx > structureZoneMatchTolerance || dz > structureZoneMatchTolerance {
			continue
		}
		if distance := dx + dz; distance < bestDistance {
			best, bestDistance = zone.name, distance
		}
	}
	return best
}

/*
================
namedEventZone

The event zone a mesh cell's own event name carries, when the name ends in
a "_r<digits>" yaw suffix (the digits may be empty: "x_r" is the zero-yaw
doorway "X"): the name without the suffix, upper case. The v1.188
server's name loader scans the name from its end over decimal digits,
accepts none, requires "r" then "_" before them, and erases from the "_"
(finding forgotten-world-named-gate-doorways-v1188.md claim 3). The upper
case is an inference: the mesh names are lower case and the _RefEventZone
codenames upper case, the shipped data only binds if the zone lookup
folds case, and the folding hash was not traced. A generic "event", a walk-in
name or any name without "_r" before the end answers "", false.
================
*/
func namedEventZone(name string) (string, bool) {
	end := len(name)
	digits := end
	for digits > 0 && name[digits-1] >= '0' && name[digits-1] <= '9' {
		digits--
	}
	// "r" then "_" precede the digits, of which there may be none, and the
	// codename precedes the "_".
	if digits < 2 || name[digits-1] != 'r' || name[digits-2] != '_' {
		return "", false
	}
	stem := name[:digits-2]
	if stem == "" {
		return "", false
	}
	return strings.ToUpper(stem), true
}

/*
================
resolveEventZones

Precomputes a decoded mesh's event-name classes once: genericEvents marks
the "event"/"EVENT" entries, eventZones carries the stripped codename of a
"_r<digits>" name, and namedEventZones says any entry is set. Every mesh
that carries event names calls this at decode; the per-chord path reads
only the slices.
================
*/
func resolveEventZones(mesh *objectNavMesh) {
	if mesh.eventNames == nil {
		return
	}
	mesh.genericEvents = make([]bool, len(mesh.eventNames))
	mesh.eventZones = make([]string, len(mesh.eventNames))
	for i, name := range mesh.eventNames {
		if strings.ToUpper(name) == genericEventName {
			mesh.genericEvents[i] = true
			continue
		}
		if zone, ok := namedEventZone(name); ok {
			mesh.eventZones[i] = zone
			mesh.namedEventZones = true
		}
	}
}

/*
================
meshEventZone

The event zone a mesh cell's event index names for this placement, read
from the slices resolveEventZones precomputed. A generic "event"/"EVENT"
takes the placement's bound zone codename, which may be "" when no
objectstring row names it; a "_r<digits>" name carries its own zone in the
stripped codename (the v1.188 server's name loader); every other name (the
walk-in triggers such as GATE_DUNGEON_DH_IN) is not this rule's and
answers "".
================
*/
func meshEventZone(mesh *objectNavMesh, index int8, placementZone string) string {
	if index < 0 || int(index) >= len(mesh.eventZones) {
		return ""
	}
	if mesh.genericEvents[index] {
		return placementZone
	}
	return mesh.eventZones[index]
}

/*
================
meshMayNameGate

Whether this mesh and placement can name an event zone for the doorway
rule at all: the placement bound to an objectstring row (a generic
"event"), or the mesh's own named cells. A mesh with neither is never
asked, and its edges keep the ordinary wall rules.
================
*/
func meshMayNameGate(mesh *objectNavMesh, gateZone string) bool {
	return gateZone != "" || mesh.namedEventZones
}

/*
================
cellEventByte

The raw extra byte a cell carried in the nav payload (0 when it is not an
event cell). The bits gate the two directions; cellEvents keeps only the
name index.
================
*/
func cellEventByte(mesh *objectNavMesh, cell int) byte {
	if cell < 0 || cell >= len(mesh.cellEventBytes) {
		return 0
	}
	return mesh.cellEventBytes[cell]
}

/*
================
eventEdgeDecision

What the gate rule says about crossing one edge of a mesh whose cells
carry event zones, approached from the given side: blocked and known.
known false means the edge is not a gate boundary, or the zone's type is
not this port's to decide, and the ordinary wall rules stand.

An internal edge bounds a zone when its two cells name different event
indices; an outline edge bounds the zone of its own cell. The direction
bits and the crossing side choose entering or leaving: crossing onto the
event side is entering (0x40), off it leaving (0x80).
================
*/
func eventEdgeDecision(mesh *objectNavMesh, edges *objectNavEdges, edge int, outline, fromSrcSide bool, placementZone string, gate simulation.GateRule) (blocked, known bool) {
	if !gate.Enabled() || mesh.cellEvents == nil || len(mesh.cellEventBytes) == 0 {
		return false, false
	}
	srcCell := int(edges.srcCell[edge])
	if srcCell < 0 || srcCell >= mesh.cellCount() {
		return false, false
	}
	if outline {
		zone := meshEventZone(mesh, mesh.cellEvents[srcCell], placementZone)
		if zone == "" {
			return false, false
		}
		// The cell's side is the outline's inside; approach from there
		// leaves, approach from outside enters.
		entering := !fromSrcSide
		bit := cellEventLeaving
		if entering {
			bit = cellEventEntering
		}
		if cellEventByte(mesh, srcCell)&bit == 0 {
			return false, false
		}
		return gate.Answer(zone, entering)
	}
	dstCell := int(edges.dstCell[edge])
	if dstCell < 0 || dstCell >= mesh.cellCount() {
		return false, false
	}
	// The edge's stored src/dst are its own endpoints, not the walker's
	// direction: the chord approaches from one side, so that side's cell is
	// the source and the other the destination.
	sourceCell, destCell := srcCell, dstCell
	if !fromSrcSide {
		sourceCell, destCell = dstCell, srcCell
	}
	return eventCellCrossing(mesh, sourceCell, destCell, placementZone, gate)
}

/*
================
eventCellCrossing

What the gate rule says about a walker moving from sourceCell into the
neighbouring destCell of one mesh: blocked and known, as eventEdgeDecision
answers for an internal edge. The dungeon walk asks it at each cell
crossing of its trace (dungeon_walk.go); the object walk through
eventEdgeDecision. known false leaves the crossing to the ordinary rules.
================
*/
func eventCellCrossing(mesh *objectNavMesh, sourceCell, destCell int, placementZone string, gate simulation.GateRule) (blocked, known bool) {
	if !gate.Enabled() || mesh.cellEvents == nil {
		return false, false
	}
	if sourceCell < 0 || sourceCell >= len(mesh.cellEvents) || destCell < 0 || destCell >= len(mesh.cellEvents) {
		return false, false
	}
	sourceZone := meshEventZone(mesh, mesh.cellEvents[sourceCell], placementZone)
	destZone := meshEventZone(mesh, mesh.cellEvents[destCell], placementZone)
	if sourceZone == destZone {
		// Within one event area: the native walker skips an index that
		// does not change.
		return false, false
	}
	// Crossing onto the event side is the entering event; crossing off it
	// is the leaving one. When both sides are events the destination's
	// entering event is the one the native adjacent-cell test fires.
	if destZone != "" && cellEventByte(mesh, destCell)&cellEventEntering != 0 {
		return gate.Answer(destZone, true)
	}
	if sourceZone != "" && cellEventByte(mesh, sourceCell)&cellEventLeaving != 0 {
		return gate.Answer(sourceZone, false)
	}
	return false, false
}

/*
================
gateMoverOf

The mover token a character-driven clip presents to the gate rule. An
unnamed clip (a route probe with no actor) presents no mover, and the rule
answers for that world alone.
================
*/
func gateMoverOf(characterName string) simulation.GateMover {
	if characterName == "" {
		return simulation.GateMover{}
	}
	// The ground walk seam passes the world-store key, not a bare name.
	if _, name, found := strings.Cut(characterName, ":"); found {
		return simulation.GateMover{Character: name}
	}
	return simulation.GateMover{Character: characterName}
}

/*
================
Runtime.gateFor

The doorway rule bound to the mover a clip names. A copy of the shard's
installed rule with the mover replaced: no closure is built per step.
================
*/
func (rt *Runtime) gateFor(characterName string) simulation.GateRule {
	rule := rt.GateRule
	if !rule.Enabled() {
		return simulation.GateRule{}
	}
	rule.Mover = gateMoverOf(characterName)
	return rule
}
