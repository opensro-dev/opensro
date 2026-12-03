/*
===========================================================================

fortress_gates.go - a fortress gate opened and shut by its pulley

The pulleys (STRUCTURE_GATE_PULLEY_*) are NPCs with service 0x1F; each
names its gate's event zone in its characterdata column 4
(STRUCTURE_POS_JA_GATE_01). The native pulley operation
reads the gate through that link (the pulley reference's
struct-ext +0x48) and sets the gate's state word.

The gate's doors are its BMS event cells: the movement clip asks
gate_blocking.go whether the crossing is allowed, so a shut gate stops a
mover at the doorway and an open one lets it through. The state word here
is what that rule reads as well as the gate's published look and record.

===========================================================================
*/
package action

import (
	"fmt"
	"opensro.online/server/internal/data/texttable"
	"path/filepath"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// Low bytes of the pulley refusals.
	fortressErrGateNoZoneOpen       uint8 = 0x27 // 0x2827, an open request
	fortressErrGateNoZoneShut       uint8 = 0x28 // 0x2828, a shut request
	fortressErrGateWrongFort        uint8 = 0x29 // 0x2829
	fortressErrGateDestroyed        uint8 = 0x3c // 0x283C
	pulleyCodenamePrefix                  = "STRUCTURE_GATE_PULLEY_"
	characterOriginalCodenameColumn       = 4
	eventZoneIDColumn                     = 1
	eventZoneCodenameColumn               = 2
	// eventZoneParam1Column is the zone's type: 1 is a guard TOWER, 2 a
	// BARRICADE, 3 a fortress GATE, 4 the Forgotten World OBJECT gate (the
	// types the server's event callback tests; gate_blocking.go).
	eventZoneParam1Column = 4
)

/*
================
gateZone

One event zone a gate can be: its id and eventzonedata type (Param1).
================
*/
type gateZone struct {
	id   uint32
	kind string
}

/*
================
loadGatePulleys

Each pulley's RefObjID and the event zone its column 4 names, plus every
event zone the table declares (the doorway rule reads its type). A pulley
whose zone v1.150 does not serve (the Bandit and Hotan fortresses) is left
out: natively its request answers 0x27 or 0x28, as for a missing record.
================
*/
func loadGatePulleys(dir string) (map[uint32]uint32, map[string]gateZone, error) {
	files, err := filepath.Glob(filepath.Join(dir, "characterdata_*.txt"))
	if err != nil {
		return nil, nil, err
	}
	key := texttable.Fingerprint(append([]string{filepath.Join(dir, "eventzonedata.txt")}, files...)...)
	parsed := gatePulleyParses.Get(key, func() *gatePulleyParse {
		pulleys, zones, err := parseGatePulleys(dir, files)
		return &gatePulleyParse{pulleys: pulleys, zones: zones, err: err}
	})
	return parsed.pulleys, parsed.zones, parsed.err
}

// gatePulleyParse is one immutable reading of the gate pulley table; every
// runtime over the same files shares it (the pulley rows sit in the large
// characterdata tables, read only for this map).
type gatePulleyParse struct {
	pulleys map[uint32]uint32
	zones   map[string]gateZone
	err     error
}

var gatePulleyParses texttable.SharedParses[gatePulleyParse]

/*
================
parseGatePulleys
================
*/
func parseGatePulleys(dir string, files []string) (map[uint32]uint32, map[string]gateZone, error) {
	zones := make(map[string]gateZone)
	zoneIDs := make(map[string]uint32)
	for _, row := range enterworld.ReadTextdataFile(filepath.Join(dir, "eventzonedata.txt")) {
		if len(row) <= eventZoneCodenameColumn || row[0] != "1" {
			continue
		}
		id, err := strconv.ParseUint(row[eventZoneIDColumn], 10, 32)
		if err != nil {
			continue
		}
		name := strings.ToUpper(strings.TrimSpace(row[eventZoneCodenameColumn]))
		if name == "" {
			continue
		}
		// The type is a separate read: a short or older row still links
		// its pulley, and an absent type simply means the doorway rule has
		// no opinion about the zone (gate_blocking.go).
		kind := ""
		if len(row) > eventZoneParam1Column {
			kind = strings.TrimSpace(row[eventZoneParam1Column])
		}
		zoneIDs[name] = uint32(id)
		zones[name] = gateZone{id: uint32(id), kind: kind}
	}
	out := make(map[uint32]uint32)
	for _, file := range files {
		for _, row := range enterworld.ReadTextdataFile(file) {
			if len(row) <= characterOriginalCodenameColumn || row[0] != "1" || !strings.HasPrefix(row[2], pulleyCodenamePrefix) {
				continue
			}
			refObjID, err := strconv.ParseUint(row[1], 10, 32)
			if err != nil {
				return nil, nil, fmt.Errorf("gate pulley %q has no RefObjID", row[2])
			}
			if zone, ok := zoneIDs[strings.ToUpper(strings.TrimSpace(row[characterOriginalCodenameColumn]))]; ok {
				out[uint32(refObjID)] = zone
			}
		}
	}
	return out, zones, nil
}

/*
================
fortressGatePulley

The native pulley in its refusal order: a pulley with no gate zone answers 0x27 for
an open request and 0x28 for a shut one, a gate of another fortress 0x29,
no gate on the zone 3, a destroyed gate 0x3C. The native gate state
setter applies the state mask and reports whether it changed. Only a
change broadcasts 0x3887 and queues success; the 0x15 database result
carries the resulting state with the fortress and zone, not the request.
================
*/
func (rt *Runtime) fortressGatePulley(division string, pulley simulation.NpcDef, request siege.Interaction) OpResult {
	if rt.Fortresses == nil || rt.Monsters == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	state := request.Value16
	zone, ok := rt.gatePulleys[pulley.RefObjID]
	if !ok {
		if state != 0 {
			return fortressRefusal(request.Action, fortressErrGateNoZoneOpen)
		}
		return fortressRefusal(request.Action, fortressErrGateNoZoneShut)
	}
	fortressID, world, gate, found := rt.structureByZone(division, zone)
	if !found {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	if fortressID != request.Fortress {
		return fortressRefusal(request.Action, fortressErrGateWrongFort)
	}
	gate, changed := rt.Monsters.SetGateState(division, gate.Gid, state)
	if gate.Gid == 0 {
		return fortressRefusal(request.Action, fortressErrGateDestroyed)
	}
	if !changed {
		return OpResult{}
	}
	rt.pushFortressWorld(division, world, siege.EncodeStructureState3887(siege.StructureState{
		FortressID: fortressID, GID: gate.Gid, EventStructID: zone, State: gate.StructureState,
	}))
	reply := wire.NewWriter(12).U8(request.Action).U8(1).U32(fortressID).U32(zone).U16(gate.StructureState)
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: reply.Payload()}}}
}
