/*
===========================================================================

questgate.go - the quest instance exit gate (#1878)

Every v1.150 quest instance raises an exit gate when its boss dies: the
reference server's quest handlers spawn the INS_QUEST_TELEPORT building
(teleportbuilding ref 19076, region 0: instance-created, never in the
static roster) beside the fallen boss and give it the teleport-gate
service 0x1C with one destination. A resident who selects it reads the
gate's rows in the select answer and leaves through 0x7495 type 3.

The gate lives here for its world's lifetime: the quest programme
spawns it (SpawnQuestExitGate) and removes it when the layer closes
(RemoveQuestExitGates); the ticker's NPC scope pass publishes it to
that world's sessions only (QuestGateNpcs); select (questGateSelect)
and 0x7495 type 3 (handleQuestGate) answer for it.

The book also holds the gates other owners place at a fixed point with
a fixed destination and a building of their own: the Roc worlds' (roc.go)
and the temple sanctums' (temple_sanctum.go). A gate that stands in the
persistent world names its division, since that world's id is the same
in every division; an instance layer's gate needs none.

Client wire, from the v1.150 client's readers:

	select answer  [u8 1][u32 gid][u32 flags 0x8000000][u8 rows]
	               then per row [u8 kind]; kind 0 carries nothing more
	               (CIFNPCTalk_AppendTeleportRows 5D32C0: kind 0 is the
	               SN_TALK_COMMON_INS_WADDUNGOT line, 1 an ascii symbol,
	               2 a u16 with UIIT_CTL_TELEPORT_FREE_RESULT)
	row click      0x7495 [u32 gid][u8 3][u8 choice]
	               (CIFNpcTalk_ExecuteMenuAction 5DA1B0 case 0x2A)

The quest gates of v1.150 carry one row of kind 0: the player's last
recall point, in the world it was recorded in.

===========================================================================
*/
package action

import (
	"fmt"
	"math/rand/v2"
	"strconv"
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// questGateCodename is the exit gate's building (teleportbuilding).
	questGateCodename = "INS_QUEST_TELEPORT"
	// The gate's gids: a band of the NPC range below the Capture the Flag
	// arena's (flagwar_match.go, NPCGIDBase+90000) and above the static
	// teleport buildings (250000 + ref; refs stay below 30000).
	questGateGIDBase = domain.NPCGIDBase + 85_000
	questGateGIDSpan = 5_000

	// gateInstanceTravel is the 0x7495 type the gate's rows send.
	gateInstanceTravel uint8 = 3
	// questGateRecallPoint is row kind 0: the last recall point.
	questGateRecallPoint uint8 = 0

	// The reference quest handlers place the gate 20 to 100 from the
	// fallen boss on each horizontal axis, facing a random direction.
	questGateOffsetMin  = 20.0
	questGateOffsetSpan = 80.0

	// errCodeGateMoveFailed is the low byte the reference case 3 answers
	// when the resolved point cannot be entered (its move failure).
	errCodeGateMoveFailed uint8 = 0x03
	// errCodeGateNoRight is the low byte of the gate access rule's refusal
	// (0x1C2F): the native gate click runs its rule before anything else
	// and answers a character other than the gate's owner with it
	// (Forgotten World gate access finding, claim 3). A sanctum's enter
	// gate answers the other union with it.
	errCodeGateNoRight uint8 = 0x2f
)

/*
================
questGateBuilding

A gate's teleportbuilding row (INS_QUEST_TELEPORT, or a temple
teleporter): its code, identity, type word and bounds.
================
*/
type questGateBuilding struct {
	code      string
	ref       uint32
	nameStrID string
	tid       uint16
	height    float64
	radius    float64
}

/*
================
questGateBuildingRow

Parses the gate's teleportbuilding row: RefObjID column 1, name symbol
column 5, TypeID columns 7-12 packed as AppendTeleportGates packs them,
height column 49 and radius column 50.
================
*/
func questGateBuildingRow(r []string) (*questGateBuilding, error) {
	if len(r) < 51 {
		return nil, fmt.Errorf("teleportbuilding gate row is truncated")
	}
	code := r[2]
	ref64, e := strconv.ParseUint(r[1], 10, 32)
	ref := uint32(ref64)
	if e != nil || ref == 0 {
		return nil, fmt.Errorf("teleportbuilding %s identity", code)
	}
	tid := uint16(0)
	for j, col := range []int{7, 8, 9, 10, 11, 12} {
		v, e := strconv.ParseUint(r[col], 10, 16)
		if e != nil {
			return nil, fmt.Errorf("teleportbuilding %s TypeID", code)
		}
		tid |= uint16(v) << []uint{0, 1, 2, 5, 7, 11}[j]
	}
	height, e1 := strconv.ParseFloat(r[49], 64)
	radius, e2 := strconv.ParseFloat(r[50], 64)
	if e1 != nil || e2 != nil || height <= 0 || radius <= 0 {
		return nil, fmt.Errorf("teleportbuilding %s bounds", code)
	}
	return &questGateBuilding{code: code, ref: ref, nameStrID: r[5], tid: tid, height: height, radius: radius}, nil
}

/*
================
questGate

One raised gate: where it stands, the world it stands in and its rows.
================
*/
type questGate struct {
	gid   uint32
	world instance.ID
	// division scopes a gate standing in the persistent world, whose id
	// every division shares; empty for an instance layer's gate.
	division string
	spawn    simulation.Spawn
	rows     []uint8
	// to is a fixed destination (the Roc worlds' and the temple's
	// gates); nil sends the row's last recall point.
	to *travelPoint
	// building is the gate's own object; nil is INS_QUEST_TELEPORT.
	building *questGateBuilding
	// label names a persistent-world gate's move in the store and the
	// log (travelFixedGate).
	label string
	// union is the temple entrance state whose guild alone may use the gate
	// (pharaohtemple.Entrance*, temple_sanctum.go); zero asks nothing.
	union uint8
	// Port choice: entry gate lives until this layer closes.
	// Native: only ownerID sees or enters it (gate access finding); the port
	// sends the gate to its owner where v1.188 broadcasts and the client
	// skips it.
	layer   instance.Lease
	owner   string
	ownerID int64
}

/*
================
questGateBook

Every standing gate, by gid. The ticker reads it from its shard workers,
so it keeps its own lock.
================
*/
type questGateBook struct {
	mu    sync.Mutex
	next  uint32
	byGID map[uint32]questGate
	// roll is the placement's random source in [0, 1); nil uses
	// math/rand/v2.
	roll func() float64
}

/*
================
SpawnQuestExitGate

Raises the exit gate in a world beside the point a boss fell: 20 to 100
along each horizontal axis, a random heading, the height of the fall.
False when the data lacks the gate or the gid band is full.
================
*/
func (rt *Runtime) SpawnQuestExitGate(world instance.ID, fell simulation.Spawn) (uint32, bool) {
	return rt.spawnExitGate(world, fell, nil)
}

/*
================
spawnExitGate

SpawnQuestExitGate with an optional fixed destination: nil keeps the
quest gates' last recall point.
================
*/
func (rt *Runtime) spawnExitGate(world instance.ID, fell simulation.Spawn, to *travelPoint) (uint32, bool) {
	return rt.spawnOffsetGate(questGate{world: world, spawn: fell, to: to})
}

/*
================
spawnOffsetGate

The ordinary exit-gate placement with all gate identity set before add.
Native: the Hole's gate admits only its user and no other player's client
shows it, so a Hole gate must never be visible in the book before its
owner is installed; the port publishes it to that one session where v1.188
broadcasts and the client skips it (gate access finding). The scope tick
runs apart from the item-use lane. Shared exit gates retain their zero
owner.
================
*/
func (rt *Runtime) spawnOffsetGate(gate questGate) (uint32, bool) {
	if rt.portals == nil || rt.portals.questGate == nil {
		return 0, false
	}
	book := &rt.questGates
	book.mu.Lock()
	defer book.mu.Unlock()
	roll := book.roll
	if roll == nil {
		roll = rand.Float64
	}
	if len(book.byGID) >= questGateGIDSpan {
		return 0, false
	}
	gate.spawn.X += roll()*questGateOffsetSpan + questGateOffsetMin
	gate.spawn.Z += roll()*questGateOffsetSpan + questGateOffsetMin
	gate.spawn.Angle = uint16(roll() * 65536)
	gate.rows = []uint8{questGateRecallPoint}
	return book.add(gate)
}

/*
================
placeGate

Stands a gate exactly at a point, with its own building and a fixed
destination, for an owner that places it by data rather than beside a
fallen boss (temple_sanctum.go). False when the gid band is full.
================
*/
func (rt *Runtime) placeGate(gate questGate) (uint32, bool) {
	if gate.building == nil || gate.to == nil {
		return 0, false
	}
	gate.rows = []uint8{questGateRecallPoint}
	book := &rt.questGates
	book.mu.Lock()
	defer book.mu.Unlock()
	return book.add(gate)
}

/*
================
questGateBook.add

Gives a gate the next free gid of the band and files it. The caller
holds the book's lock.
================
*/
func (book *questGateBook) add(gate questGate) (uint32, bool) {
	if book.byGID == nil {
		book.byGID = map[uint32]questGate{}
	}
	if len(book.byGID) >= questGateGIDSpan {
		return 0, false
	}
	for gate.gid == 0 {
		candidate := questGateGIDBase + book.next%questGateGIDSpan
		book.next++
		if _, used := book.byGID[candidate]; !used {
			gate.gid = candidate
		}
	}
	book.byGID[gate.gid] = gate
	return gate.gid, true
}

/*
================
removeGate

Takes down one gate by gid.
================
*/
func (rt *Runtime) removeGate(gid uint32) {
	book := &rt.questGates
	book.mu.Lock()
	defer book.mu.Unlock()
	delete(book.byGID, gid)
}

/*
================
RemoveQuestExitGates

Takes down every gate standing in a world (its layer closed).
================
*/
func (rt *Runtime) RemoveQuestExitGates(world instance.ID) {
	book := &rt.questGates
	book.mu.Lock()
	defer book.mu.Unlock()
	for gid, gate := range book.byGID {
		if gate.world == world {
			delete(book.byGID, gid)
		}
	}
}

/*
================
QuestGateNpcs

The gates standing in one division's world, as the NPC defs the
ticker's scope pass publishes to that world's sessions.
================
*/
func (rt *Runtime) QuestGateNpcs(division string, world uint32) []simulation.NpcDef {
	book := &rt.questGates
	book.mu.Lock()
	defer book.mu.Unlock()
	var out []simulation.NpcDef
	for _, gate := range book.byGID {
		if gate.standsIn(division, world) {
			out = append(out, rt.questGateDef(gate))
		}
	}
	return out
}

/*
================
questGate.standsIn

Whether the gate stands in this division's world.
================
*/
func (gate questGate) standsIn(division string, world uint32) bool {
	return uint32(gate.world) == world && (gate.division == "" || gate.division == division)
}

/*
================
questGateDef

A gate as an NPC def: a teleport-gate object holding service 0x1C.
================
*/
func (rt *Runtime) questGateDef(gate questGate) simulation.NpcDef {
	building := gate.building
	if building == nil {
		building = rt.portals.questGate
	}
	return simulation.NpcDef{
		ObjectID:        gate.gid,
		OnlyCharacterID: gate.ownerID,
		RefObjID:        building.ref,
		TidWord:         building.tid,
		Codename:        building.code,
		NameStrID:       building.nameStrID,
		AuthoredSpawn:   true,
		Spawn:           gate.spawn,
		Teleport:        &simulation.TeleportGateBounds{Radius: building.radius, Height: building.height},
		TalkFlags:       simulation.NpcTalkFlagTeleportGate,
		Services:        simulation.NpcServices(0).With(simulation.NpcServiceTeleportGate),
	}
}

/*
================
questGateFor

The gate a gid names, when it stands in the character's own world and may
be shown to it (templeGateVisibleTo). The second result reports a gate gid
at all (a gate in another world is still the gate band's, never another
owner's object).
================
*/
func (rt *Runtime) questGateFor(division string, c *enterworld.Character, gid uint32) (questGate, bool, bool) {
	gate, here, isGate := rt.questGateForUse(division, c, gid)
	return gate, here && templeGateVisibleTo(gate, c), isGate
}

/*
================
questGateForUse

The gate a gid names when it stands in the character's own world, whether
or not it is shown to it: a use of someone else's owner-only gate answers
its access refusal rather than an unknown gid, as native does
(Forgotten World gate access finding, claim 3).
================
*/
func (rt *Runtime) questGateForUse(division string, c *enterworld.Character, gid uint32) (questGate, bool, bool) {
	book := &rt.questGates
	book.mu.Lock()
	gate, ok := book.byGID[gid]
	book.mu.Unlock()
	if !ok {
		return questGate{}, false, false
	}
	return gate, gate.standsIn(division, domain.CharacterWorldInstance(c)), true
}

/*
================
questGateSelect

Answers a select of a gate: the hit range first, as every select, then
the teleport-gate answer with its rows. Unhandled for any other gid. The
caller holds the division lock.
================
*/
func (rt *Runtime) questGateSelect(divisionID string, c *enterworld.Character, gid uint32) (SelectOutcome, bool) {
	gate, here, isGate := rt.questGateFor(divisionID, c, gid)
	if !isGate {
		return SelectOutcome{}, false
	}
	if !here || rt.portals == nil || gate.building == nil && rt.portals.questGate == nil {
		return SelectOutcome{
			Refusal: fmt.Sprintf("gate gid %d stands in another world", gid),
			Frames:  []wire.Frame{{Opcode: wire.OpObjectSelectResult, Payload: wire.EncodeObjectSelectRefusal(selectObjectNotFound)}},
		}, true
	}
	def := rt.questGateDef(gate)
	if !rt.npcWithinHitRange(divisionID, c, def) {
		return SelectOutcome{
			Refusal: fmt.Sprintf("gate gid %d is beyond its interaction range", gid),
			Frames:  []wire.Frame{{Opcode: wire.OpObjectSelectResult, Payload: wire.EncodeObjectSelectRefusal(hitRangeTooFar)}},
		}, true
	}
	rt.Selected.Set(divisionID, c.Name, gid)
	rt.NpcDialogs.Clear(divisionID, c.Name)
	w := wire.NewWriter(11 + len(gate.rows)).U8(1).U32(gid).U32(def.TalkFlags).U8(uint8(len(gate.rows)))
	for _, kind := range gate.rows {
		w.U8(kind)
	}
	return SelectOutcome{Selected: gid, Frames: []wire.Frame{{Opcode: wire.OpObjectSelectResult, Payload: w.Payload()}}}, true
}

/*
================
handleQuestGate

0x7495 type 3 from a selected gate, in the reference server's order: the
shared prologue (a teleport already under way 0x1C14, the hit range, the
teleport service), then case 3 (the quest operation bit 0x1C17, a
summoned transport 0x1C10, the gate's own requirement - the quest gates
carry none, a sanctum's enter gate the union that won its opening, 0x1C2F
- the choice in range, else 2), then the move to the resolved
point, leaving the instance like the layer's own return does.

A gate that names an owner runs its access rule before the port's own
selection guard: a character other than the owner is refused with the
native 0x1C2F, even though its client never received the gate to select
(Forgotten World gate access finding, claim 3).
================
*/
func (rt *Runtime) handleQuestGate(division string, c *enterworld.Character, gid uint32, choice uint8) OpResult {
	if c == nil {
		return portalFailure(2)
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	gate, here, _ := rt.questGateForUse(division, c, gid)
	if !here {
		return portalFailure(2)
	}
	if !templeGateVisibleTo(gate, c) {
		return portalFailure(errCodeGateNoRight)
	}
	if selected, ok := rt.Selected.Get(division, c.Name); !ok || selected != gid {
		return portalFailure(2)
	}
	def := rt.questGateDef(gate)
	if c.NativeTeleportMode != 0 {
		return portalFailure(errCodeTeleportState)
	}
	if !rt.npcWithinHitRange(division, c, def) {
		return portalFailure(hitRangeTooFar)
	}
	if rt.QuestTravelBlocks != nil && rt.QuestTravelBlocks(c)&operationMaskQuestTravel != 0 {
		return portalFailure(errCodeGuideQuestBlock)
	}
	if gate.layer.ID != 0 {
		if int(choice) >= len(gate.rows) {
			return portalFailure(2)
		}
		return rt.enterTempleGate(division, c, gate)
	}
	if rt.hasSummonedTransportCOS(c) {
		return portalFailure(errCodeGuideTransport)
	}
	if gate.union != 0 && !pharaohtemple.EntranceAdmits(gate.union, c.Job.Type) {
		return portalFailure(errCodeGateNoRight)
	}
	if int(choice) >= len(gate.rows) {
		return portalFailure(2)
	}
	if gate.to != nil {
		if !rt.travelFixedGate(division, c, gate) {
			return portalFailure(errCodeGateMoveFailed)
		}
		return OpResult{Frames: rt.questTeleportFrames(c, gateInstanceTravel, gid)}
	}
	// Row kind 0 is the last recall point; the v1.150 quest gates carry
	// no other kind.
	point, refusal := reverseReturnPoint(c, reverseReturnLastRecall)
	if refusal != 0 {
		return portalFailure(errCodeGateMoveFailed)
	}
	if rt.returnCharacterFromInstanceTo(division, c, point, "quest-gate", rt.handlerDoors()) != instance.Success {
		return portalFailure(errCodeGateMoveFailed)
	}
	return OpResult{Frames: rt.questTeleportFrames(c, gateInstanceTravel, gid)}
}

/*
================
travelFixedGate

The move through a gate with a fixed destination. A gate standing in the
persistent world (a temple sanctum's) is a plain relocation there; an
instance layer's gate (the Roc's) leaves the layer, with its leave event.
The caller holds the division lock.
================
*/
func (rt *Runtime) travelFixedGate(division string, c *enterworld.Character, gate questGate) bool {
	if gate.division != "" {
		return rt.relocateCharacter(division, c, gate.label, func() (travelPoint, bool) { return *gate.to, true })
	}
	return rt.leaveRocLayer(division, c, *gate.to, "roc-gate", rt.handlerDoors())
}
