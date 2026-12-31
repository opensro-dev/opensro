/*
===========================================================================

walkin.go - walking into a gate's event zone teleports, as natively

Some gates are walked into rather than clicked: the Donwhang cave's mouth
and its way out. The client sends nothing; the server notices the player
entering the zone (movement.WaterValidator.WalkInZoneAt, the region
manager's event-zone callback in v1.188: the map load registers an
event-zone entry callback that reaches the PC's vtable +0x4D4). The PC's
handler (mislabelled as an NPC teleport command in the database) then
runs, in order:

 1. only a zone of type TELEPORT moves the PC;
 2. a PC still in teleport mode and standing is told
    its last teleport is still working (v1.150 0x3058 kind 3) and stays.
    Natively a PC a skill is displacing (PC+0xC04, set by
    the native position effect, cleared at the skill engage) skips this
    notice; the port commits a displacement in one step, never leaving a
    mover mid-push in a zone, so that case is left out;
 3. a riding PC (PC+0x1D18), or one with an active vehicle (the
    summoned cargo transport the caravan code reads), is told a COS
    cannot enter (0x3058 kind 4) and stays;
 4. the zone's teleport must have exactly one link (a job server,
    +0x42404 == 1, exempts GATE_TEMPLE_THIEF_GATE; the temple is not in
    v1.150, so that case is trimmed);
 5. the link's conditions (the native link check: level,
    transport) refuse with the teleport answer's error byte;
 6. otherwise the PC teleports there (the native teleport mode and
    restore), free of charge and with no NPC in reach.

v1.188 sends 2 and 3's notice as 0x300C 0x0C03 / 0x0C04; v1.150's event
notice 0x3058 maps its kind to category 0x11, where 3 is
UIIT_MSG_JSERR_PREVIOUS_TELEPORT_WORKING and 4 UIIT_MSG_COS_CAN_NOT_ENTER_
DUNGEON (native-notice-data.ts 4355/4356).

Inference: natively the region manager reports a nav-cell entry along
the walked path; the port samples each player's live pose once per tick
and tests the straight path from the last sample (walkInZoneAlong), as
the Pharaoh Temple's exits (~10 x 10) are smaller than a tick's run. A
path that bends inside one tick and only clips a corner may still miss.

===========================================================================
*/
package action

import (
	_ "embed"
	"fmt"
	"math"
	"path/filepath"
	"sort"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

//go:embed data/qinshi_tomb_eventzone.tsv
var qinshiTombEventZoneTSV string

const (
	// eventZoneTypeColumn and eventZoneTeleportColumn of eventzonedata:
	// the zone's kind and the teleport a TELEPORT zone names.
	eventZoneTypeColumn     = 3
	eventZoneTeleportColumn = 9
	eventZoneTypeTeleport   = "TELEPORT"
	// opEventNotice is v1.150's event notice (7508C0); a kind outside 5..10
	// shows category 0x11's notice of that code.
	opEventNotice                   uint16 = 0x3058
	walkInNoticeTeleportWorking     uint8  = 3
	walkInNoticeCOSCannotEnterGates uint8  = 4
	// walkInPathStep is the spacing of the points tested along a pass's
	// walk: under half the smallest zone (the Temple exits, ~10 units).
	walkInPathStep = 4.0
	// walkInPathLimit is the longest move one pass treats as walked
	// (a run covers well under it in a tick); a longer one is a jump.
	walkInPathLimit = 400.0
)

/*
================
walkInSample

What the last walk-in pass saw of a player: the zone it stood in and
where it stood, so the next pass can test the path between.
================
*/
type walkInSample struct {
	zone string
	pose simulation.Spawn
}

/*
================
loadWalkIns

The walk-in gates: each TELEPORT event zone by codename, with the one link
of the teleport it names. A TELEPORT zone naming a missing teleport, or one
with other than one link, is a data error, as the native handler minidumps on it.
A zone naming a teleport the catalogue hides (hiddenCodes) is skipped.
================
*/
func loadWalkIns(dir string, catalog *portalCatalog, hiddenCodes map[string]bool) (map[string]portalLink, error) {
	byCode := make(map[string]uint32, len(catalog.destinations))
	for id, destination := range catalog.destinations {
		byCode[destination.code] = id
	}
	walkIns := map[string]portalLink{}
	rows := enterworld.ReadTextdataFile(filepath.Join(dir, "eventzonedata.txt"))
	if monster.QinShiTombFromEnv() {
		// Port-only, not native: append the 72 Qin-Shi Emperor Tomb TELEPORT
		// event zones (IDs 3..82 plus the 8 Floor 5-6 walk-in zones 83..90).
		rows = append(rows, monster.SplitTabbedText(qinshiTombEventZoneTSV)...)
	}
	for _, row := range rows {
		if len(row) <= eventZoneTeleportColumn || row[0] != "1" || strings.TrimSpace(row[eventZoneTypeColumn]) != eventZoneTypeTeleport {
			continue
		}
		// WaterValidator.WalkInZoneAt folds .bms event names to uppercase
		// (e.g. GATE_JINSI_01X01_12); normalize the key so mixed-case
		// eventzonedata codenames (GATE_JINSI_01x01_12) resolve.
		zone, teleport := strings.ToUpper(strings.TrimSpace(row[eventZoneCodenameColumn])), strings.TrimSpace(row[eventZoneTeleportColumn])
		if hiddenCodes[teleport] {
			// The teleport is hidden (the Alexandria overlay, or the Pharaoh
			// Temple's switch off): its zone is as absent as the gate.
			continue
		}
		source, ok := byCode[teleport]
		if !ok {
			return nil, fmt.Errorf("event zone %s names missing teleport %s", zone, teleport)
		}
		var links []portalLink
		for key, link := range catalog.links {
			if key[0] == source {
				links = append(links, link)
			}
		}
		if len(links) != 1 {
			return nil, fmt.Errorf("event zone %s teleport %s has %d links, want 1", zone, teleport, len(links))
		}
		// The native handler never charges: the walk-in carries no fee.
		link := links[0]
		link.fee = 0
		walkIns[zone] = link
	}
	return walkIns, nil
}

// Floor 6 center -> North wing (BeakYung) portal trigger (the reference
// server's Floor 6 trigger setup and its portal action):
// jinsi_floor6_c01_05.bms carries GATE_JINSI_06x01_06
// in its event-name table with cell navFlags == 0, and the portal action
// tests an 8m (80 game-unit) radius around (-131, 1890, 2535) in region 0x8002.
const (
	tombFloor6RegionID      uint16  = 0x8002
	tombFloor6NorthPortalX  float64 = -131.0
	tombFloor6NorthPortalY  float64 = 1890.0
	tombFloor6NorthPortalZ  float64 = 2535.0
	tombOperatePortalRadius float64 = 80.0
	tombFloor6NorthZoneName         = "GATE_JINSI_06X01_06"
)

// tombFloor5ExitZones are the Floor 5 walk-in exits down to Floor 6,
// each mapped to its exit place (simulation.TombFloor5Destination). The
// native chain creates that portal (Chins_Floor5_Portal) only when the
// Flame Master dies, so the zones stay inert until the tomb chain opens
// the gate (#2372).
var tombFloor5ExitZones = map[string]int{
	"GATE_JINSI_05X01-1": 0, // (1498, 59, 1650)
	"GATE_JINSI_05X01-3": 1, // (1815, 68, -1334)
	"GATE_JINSI_05X01-2": 2, // (-1349, 68, 1101)
}

// tombFloor6Arrivals are the teleportdata rows of the Floor 6 arrivals a
// Floor 5 portal leads to, by portal: East (7086, 140, 73), South
// (69, 140, -7092), West (-7089, 140, -71).
var tombFloor6Arrivals = [simulation.TombFloor5Places]uint32{139, 141, 140}

// tombFloor6ArenaZones maps each Floor 6 walk-in zone to the tomb chain
// gate that creates its portal: the four arena entries open only with
// their compass stage, and the centre exit only with any of them (the
// native chain raises that portal with each stage's portal, #2373).
var tombFloor6ArenaZones = map[string]string{
	"GATE_JINSI_06X03_09": simulation.TombGateFloor6Portal1,
	"GATE_JINSI_06X04_12": simulation.TombGateFloor6Portal2,
	"GATE_JINSI_06X05_03": simulation.TombGateFloor6Portal3,
	"GATE_JINSI_06X02_06": simulation.TombGateFloor6Portal5,
	"GATE_JINSI_06X01_06": simulation.TombGateFloor6Portal4,
}

/*
================
walkInZoneAt

The walk-in event zone at pose (uppercase), falling back to the Floor 6
North-wing trigger portal radius when SRO_QINSHI_TOMB is enabled.
================
*/
func (rt *Runtime) walkInZoneAt(pose simulation.Spawn) string {
	if rt.WalkInZoneAt != nil {
		if zone := rt.WalkInZoneAt(pose); zone != "" {
			return zone
		}
	}
	// The region is compared before the switch is read: only Floor 6's
	// poses pay the environment read, and the tick asks every player
	// standing anywhere on every pass (#4587).
	if pose.RegionID == tombFloor6RegionID && monster.QinShiTombFromEnv() {
		dx := pose.X - tombFloor6NorthPortalX
		dz := pose.Z - tombFloor6NorthPortalZ
		if math.Hypot(dx, dz) <= tombOperatePortalRadius && math.Abs(pose.Y-tombFloor6NorthPortalY) <= tombOperatePortalRadius {
			return tombFloor6NorthZoneName
		}
	}
	return ""
}

/*
================
walkInNotice
================
*/
func walkInNotice(kind uint8) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: opEventNotice, Payload: []byte{kind}}}}
}

/*
================
advanceWalkIns

The tick's walk-in pass: each admitted player whose live position has
entered a walk-in zone since the last pass runs the native handler. Entering is the
edge: standing on in a zone (or arriving into one) does nothing more,
as the region manager reports a cell entry, not a stay.
================
*/
func (rt *Runtime) advanceWalkIns(nowMs int64) {
	if rt.WalkInZoneAt == nil || rt.portals == nil || len(rt.portals.walkIns) == 0 {
		return
	}
	var keys []string
	admitted := map[string]bool{}
	rt.characterAdmissions.Range(func(key, value any) bool {
		if value.(populationAdmission).runtimeOnly {
			return true
		}
		keys = append(keys, key.(string))
		admitted[key.(string)] = true
		return true
	})
	rt.walkInZones.Range(func(key, _ any) bool {
		if !admitted[key.(string)] {
			rt.walkInZones.Delete(key)
		}
		return true
	})
	if len(keys) == 0 {
		return
	}
	sort.Strings(keys)
	for _, key := range keys {
		value, exists := rt.characterAdmissions.Load(key)
		if !exists {
			continue
		}
		owner := value.(populationAdmission)
		if rt.walkInStanding(key, nowMs) {
			continue
		}
		out := rt.stepWalkInInDivision(key, owner, nowMs)
		if len(out.Frames) > 0 && rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(owner.division, owner.name, out.Frames)
		}
		if len(out.Broadcast) > 0 && rt.PushDivisionPeerFrames != nil {
			rt.PushDivisionPeerFrames(owner.division, owner.name, out.Broadcast)
		}
	}
}

/*
================
walkInStanding

Whether the pass has nothing to do for this session: its walk-in sample
holds a pose and the published world still stands in that exact pose at
the tick's time. The zone the sample holds is then the zone the pass
would resolve, so stepWalkIn would return at zone == last.zone after
taking the division and character doors, looking the character up and
cloning the world state (#4587). A player walking, teleported or standing
on moving ground answers false and takes the full pass.
================
*/
func (rt *Runtime) walkInStanding(key string, nowMs int64) bool {
	value, sampled := rt.walkInZones.Load(key)
	if !sampled {
		return false
	}
	pose, ok := rt.Worlds.LivePoseAt(key, nowMs)
	return ok && pose == value.(walkInSample).pose
}

/*
================
stepWalkInInDivision
================
*/
func (rt *Runtime) stepWalkInInDivision(key string, owner populationAdmission, nowMs int64) OpResult {
	unlock := rt.lockDivision(owner.division)
	defer unlock()
	return rt.stepWalkIn(key, owner, nowMs)
}

/*
================
stepWalkIn

One player's walk-in check. The caller holds the division lock.
================
*/
func (rt *Runtime) stepWalkIn(key string, owner populationAdmission, nowMs int64) OpResult {
	lease, live := rt.CharacterPopulationLease(owner.division, owner.name, owner.session)
	if !live || lease != owner.lease {
		return OpResult{}
	}
	c := rt.findCharacter(owner.division, owner.name)
	if c == nil {
		return OpResult{}
	}
	var pose simulation.Spawn
	var inWorld, moving bool
	rt.deps.Read(owner.division, func() {
		inWorld = instance.ID(domain.CharacterWorldInstance(c)) == lease.ID
		if !inWorld {
			return
		}
		world := rt.Worlds.SnapshotAt(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, nowMs)
		pose, moving = world.LiveSpawnAt(nowMs), world.MovingAt(nowMs)
	})
	if !inWorld {
		return OpResult{}
	}
	value, sampled := rt.walkInZones.Load(key)
	zone := rt.walkInZoneAt(pose)
	rt.walkInZones.Store(key, walkInSample{zone: zone, pose: pose})
	// The first sample after admission only seeds the zone. Inference: a PC
	// inserted into the world inside a zone (a login on the cave's mouth)
	// was placed there, not walked in, and the region manager reports
	// entries, so it is not moved until it leaves and walks back in.
	if !sampled {
		return OpResult{}
	}
	last := value.(walkInSample)
	zone = rt.walkInZoneAlong(last, pose, zone)
	if zone == last.zone {
		return OpResult{}
	}
	link, ok := rt.portals.walkIns[zone]
	if !ok {
		return OpResult{}
	}
	worldOverride := instance.ID(0)
	if place, exit := tombFloor5ExitZones[zone]; exit {
		if rt.Monsters == nil || owner.lease.ID.Definition() != tombFloor5Definition ||
			!rt.Monsters.TombGateOpenIn(owner.division, owner.lease, simulation.TombGateFloor6Entry) {
			// The Floor 6 portal does not exist until this layer's
			// Flame Master dies: walking through its zone does
			// nothing (#2372, per layer since #5720).
			return OpResult{}
		}
		// The portal standing at this place leads to the arrival the
		// floor's setup drew for it (#4814), in the Floor 6 layer
		// paired with this Floor 5 layer (#5720).
		portal, drawn := rt.Monsters.TombFloor5DestinationIn(owner.division, owner.lease, place)
		if !drawn {
			return OpResult{}
		}
		floor6, opened := rt.tombFloor6Layer(owner.division, owner.lease)
		if !opened {
			return OpResult{}
		}
		link.target = tombFloor6Arrivals[portal]
		worldOverride = floor6.ID
	}
	if gate, gated := tombFloor6ArenaZones[zone]; gated && (rt.Monsters == nil || !rt.Monsters.TombGateOpenIn(owner.division, owner.lease, gate)) {
		// The arena portal does not exist until its compass stage
		// falls in this layer: walking through its zone does nothing
		// (#2373, per layer since #5720).
		return OpResult{}
	}
	out, arrived := rt.enterWalkIn(owner.division, c, link, moving, worldOverride)
	if arrived {
		// The arrival point may itself lie in a zone; it was not entered.
		arrival := rt.portals.destinations[link.target].spawn
		rt.walkInZones.Store(key, walkInSample{zone: rt.walkInZoneAt(arrival), pose: arrival})
	}
	return out
}

/*
================
walkInZoneAlong

The zone a player entered on the way from the last pass's sample to pose:
the first zone other than the one it stood in that a point along the
straight path stands in, else the zone at pose (end, which the pass already
resolved). Natively the region
manager reports each nav cell the PC enters along its walk; the port
samples once per tick, and the Pharaoh Temple's exits are only ~10 x 10
units, smaller than a tick's run, so testing the end point alone stepped
over them. A displacement across regions, or longer than a walk covers
in a pass (a teleport, a reset), is not a walk: only its end is tested.
================
*/
func (rt *Runtime) walkInZoneAlong(last walkInSample, pose simulation.Spawn, end string) string {
	if last.pose.RegionID != pose.RegionID {
		return end
	}
	dx, dy, dz := pose.X-last.pose.X, pose.Y-last.pose.Y, pose.Z-last.pose.Z
	distance := math.Hypot(dx, dz)
	if distance <= walkInPathStep || distance > walkInPathLimit {
		return end
	}
	steps := int(math.Ceil(distance / walkInPathStep))
	for i := 1; i < steps; i++ {
		f := float64(i) / float64(steps)
		at := simulation.Spawn{RegionID: pose.RegionID, X: last.pose.X + dx*f, Y: last.pose.Y + dy*f, Z: last.pose.Z + dz*f}
		if zone := rt.walkInZoneAt(at); zone != "" && zone != last.zone {
			return zone
		}
	}
	return end
}

/*
================
enterWalkIn

The native handler after the TELEPORT test, for a player that just entered the zone
of link's source. Reports whether the player was moved. The caller holds
the division lock.
================
*/
func (rt *Runtime) enterWalkIn(division string, c *enterworld.Character, link portalLink, moving bool, worldOverride instance.ID) (OpResult, bool) {
	var alive, teleporting, riding bool
	rt.deps.Read(division, func() {
		alive = !c.DeletePending && enterworld.CharacterAlive(c)
		teleporting, riding = c.NativeTeleportMode != 0, mountedOnCOS(c) || rt.hasSummonedTransportCOS(c)
	})
	if !alive {
		return OpResult{}, false
	}
	if teleporting && !moving {
		return walkInNotice(walkInNoticeTeleportWorking), false
	}
	if riding {
		return walkInNotice(walkInNoticeCOSCannotEnterGates), false
	}
	source, arrival := rt.portals.destinations[link.source], rt.portals.destinations[link.target]
	if arrival.spawn.RegionID == 0 {
		return portalFailure(2), false
	}
	// A nonzero override names the world outright (a Floor 5 exit's
	// paired Floor 6 layer, #5720); the generic path asks the
	// destination world's own admission instead.
	destinationWorld := worldOverride
	if destinationWorld == 0 {
		var refusal byte
		destinationWorld, refusal = rt.portalWorldAdmission(division, c, arrival)
		if refusal != 0 {
			return portalFailure(refusal), false
		}
	}
	moved := false
	out := rt.commitGateTravel(gateTravel{division: division, character: c, destination: arrival.spawn, world: destinationWorld, reason: "walk-in-travel",
		settled: func() { moved = true }}, func() (int64, OpResult, bool) {
		traveller := portalTraveller{transportCOS: rt.hasSummonedTransportCOS(c)}
		if failure := portalAdmission(c, source, link, traveller); failure != 0 {
			return 0, portalFailure(failure), false
		}
		if failure := rt.templeEntryRefusal(division, c, arrival.spawn); failure != 0 {
			return 0, portalFailure(failure), false
		}
		// The same link check as a gate's: a kind 5 item is spent here too.
		if failure := portalSpendItems(c, link); failure != 0 {
			return 0, portalFailure(failure), false
		}
		return 0, OpResult{}, true
	})
	return out, moved
}
