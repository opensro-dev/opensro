/*
===========================================================================

arena_world.go - what one arena bot knows about the world around it

Port-only test tooling (#3910). The bot keeps the smallest model that
lets it act: its own gid and place, and every non-player object it has
seen spawned (reference, codename, kind, place, life). Codenames come
from the references the browser reads - the enter-world blob's
refObjSnapshot plus the shared reference file it names - so the bot
finds the arena manager, the exchanger, the poles and the monsters by
codename, never by a fixed reference id. Places follow the spawn rows,
the movement acknowledgements and the despawns. Peers are read through
the server's own player-row decoder when it can take the row; a row it
cannot take is skipped, not guessed.

===========================================================================
*/

package main

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"

	"opensro.online/server/internal/game/item/wire"
)

// The reference kinds the browser's reference rows carry.
const (
	refKindPlayer    = "player"
	refKindNpc       = "npc"
	refKindMonster   = "monster"
	refKindStructure = "structure"
	refKindTeleport  = "teleport"
)

// objectListAddMode is the object-list bracket mode whose chunks are
// one spawn row each; the removal mode's chunks are packed gids.
const (
	objectListAddMode    = 1
	objectListRemoveMode = 2
)

/*
================
botPos
================
*/
type botPos struct {
	Region uint16  `json:"region"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Z      float64 `json:"z"`
}

/*
================
botPos.distance

Ground distance in the region's local frame. Arena maps span several
outdoor regions, so the region grid (one region is 1920 units across)
places both points before measuring; a dungeon region (the high bit)
compares only within itself.
================
*/
func (p botPos) distance(q botPos) float64 {
	px, pz := p.worldXZ()
	qx, qz := q.worldXZ()
	if p.Region&dungeonRegionBit != 0 || q.Region&dungeonRegionBit != 0 {
		if p.Region != q.Region {
			return math.Inf(1)
		}
	}
	return math.Hypot(px-qx, pz-qz)
}

// regionSpan is one outdoor region's width; dungeonRegionBit marks a
// dungeon region, which has no grid place.
const (
	regionSpan       = 1920.0
	dungeonRegionBit = 0x8000
)

/*
================
botPos.worldXZ

The point on the shared outdoor grid: region x in the low byte, z in
the high byte.
================
*/
func (p botPos) worldXZ() (float64, float64) {
	if p.Region&dungeonRegionBit != 0 {
		return p.X, p.Z
	}
	return float64(p.Region&0xFF)*regionSpan + p.X, float64(p.Region>>8)*regionSpan + p.Z
}

/*
================
refRow

One reference row as the browser reads it.
================
*/
type refRow struct {
	RefObjID uint32 `json:"refObjId"`
	TidWord  uint16 `json:"tidWord"`
	Codename string `json:"codename"`
	Kind     string `json:"kind"`
}

/*
================
itemRow

One item reference row (refItemSnapshot): enough to name a suit.
================
*/
type itemRow struct {
	RefObjID  uint32 `json:"refObjId"`
	TypeFlags uint16 `json:"typeFlags"`
	Codename  string `json:"codename"`
}

/*
================
botObject
================
*/
type botObject struct {
	Gid      uint32
	RefObjID uint32
	Codename string
	Kind     string
	Pos      botPos
	Dead     bool
	// Team is a peer's event team when its row carries one.
	Team *uint8
	Name string
}

/*
================
botWorld

Guarded by mu: the frame pump writes, the bot's script reads.
================
*/
type botWorld struct {
	mu       sync.Mutex
	refs     map[uint32]refRow
	tids     map[uint32]uint16
	objects  map[uint32]*botObject
	selfGid  uint32
	selfPos  botPos
	selfDead bool
	// listMode is the open object-list bracket's mode (0: none).
	listMode uint8
	// resets counts teleports (0x3369): each one rebuilt the scene.
	resets int
	// unknownRefs are the references a spawn named that the bot's
	// references lack, each reported once.
	unknownRefs map[uint32]bool
	// effects is the skill data's shape of an active effect's entry on
	// a spawn row (arenaResources); without it a buffed player's row
	// cannot be read.
	effects wire.SpawnSkillShape
}

/*
================
newBotWorld
================
*/
func newBotWorld() *botWorld {
	return &botWorld{refs: map[uint32]refRow{}, tids: map[uint32]uint16{}, objects: map[uint32]*botObject{}}
}

/*
================
addRefs
================
*/
func (w *botWorld) addRefs(rows []refRow) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, row := range rows {
		w.refs[row.RefObjID] = row
		w.tids[row.RefObjID] = row.TidWord
	}
}

/*
================
addItemTypes

Item references' type words. A player row's equipment loop reads a plus
byte only for an equipment-band item (wire.IsEquipmentBand), so the
decoder needs every worn item's type word; without them the first
weapon misaligns the rest of the row.
================
*/
func (w *botWorld) addItemTypes(rows []itemRow) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, row := range rows {
		w.tids[row.RefObjID] = row.TypeFlags
	}
}

/*
================
refByCodename

The reference id of a codename, 0 when the references lack it.
================
*/
func (w *botWorld) refByCodename(codename string) uint32 {
	w.mu.Lock()
	defer w.mu.Unlock()
	for id, row := range w.refs {
		if row.Codename == codename {
			return id
		}
	}
	return 0
}

/*
================
refCount

How many object references the bot has loaded.
================
*/
func (w *botWorld) refCount() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return len(w.refs)
}

/*
================
objectCount

How many spawned objects the bot holds in sight.
================
*/
func (w *botWorld) objectCount() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return len(w.objects)
}

/*
================
applySpawn

One spawn row (a single spawn or an add-mode chunk). A row whose
reference is a player goes through the server's player decoder; the
rest through the shared identity prefix. Rows the bot cannot place
are returned as an error for the log, never half-applied.
================
*/
func (w *botWorld) applySpawn(payload []byte, single bool) error {
	if len(payload) < spawnRefBytes {
		return fmt.Errorf("spawn row of %d bytes", len(payload))
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	ref := uint32(payload[0]) | uint32(payload[1])<<8 | uint32(payload[2])<<16 | uint32(payload[3])<<24
	row, known := w.refs[ref]
	if !known {
		// Reported once per reference: a kind the references lack is
		// never seen, and a silent skip hid that.
		if w.unknownRefs[ref] {
			return nil
		}
		if w.unknownRefs == nil {
			w.unknownRefs = map[uint32]bool{}
		}
		w.unknownRefs[ref] = true
		return fmt.Errorf("a spawn of reference %d, which the references lack", ref)
	}
	switch row.Kind {
	case refKindPlayer:
		peer, err := wire.DecodePlayerSpawnRowWithSkills(payload, w.tids, single, w.effects)
		if err != nil {
			return fmt.Errorf("player row: %w", err)
		}
		w.objects[peer.Gid] = &botObject{
			Gid: peer.Gid, RefObjID: ref, Codename: row.Codename, Kind: refKindPlayer, Name: peer.Name,
			Pos:  botPos{Region: peer.RegionID, X: float64(peer.X), Y: float64(peer.Y), Z: float64(peer.Z)},
			Team: peer.EventTeam,
		}
	case refKindNpc, refKindMonster, refKindTeleport, refKindStructure:
		id, err := decodeSpawnIdentity(payload, row.Kind == refKindStructure)
		if err != nil {
			return err
		}
		w.objects[id.Gid] = &botObject{Gid: id.Gid, RefObjID: ref, Codename: row.Codename, Kind: row.Kind, Pos: id.Pos}
	}
	return nil
}

/*
================
applyDespawn
================
*/
func (w *botWorld) applyDespawn(gid uint32) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.objects, gid)
}

/*
================
applyMove

A movement acknowledgement: the mover stands at the source and heads
for the destination. The bot keeps the destination for its own moves
(it waits for them) and the source for everyone else's.
================
*/
func (w *botWorld) applyMove(ack movementAck) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if ack.Gid == w.selfGid && w.selfGid != 0 {
		switch {
		case ack.Destination != nil:
			w.selfPos = *ack.Destination
		case ack.Source != nil:
			w.selfPos = *ack.Source
		}
		return
	}
	if object, ok := w.objects[ack.Gid]; ok {
		if ack.Destination != nil {
			object.Pos = *ack.Destination
		} else if ack.Source != nil {
			object.Pos = *ack.Source
		}
	}
}

/*
================
applyLife

A life-state refresh: dead or alive, for the bot itself or an object.
================
*/
func (w *botWorld) applyLife(gid uint32, dead bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if gid == w.selfGid || gid == 0 {
		w.selfDead = dead
		return
	}
	if object, ok := w.objects[gid]; ok {
		object.Dead = dead
	}
}

/*
================
reset

A teleport rebuilds the scene: forget every object; the gid latch and
the bot's own probe then place it again.
================
*/
func (w *botWorld) reset() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.objects = map[uint32]*botObject{}
	w.listMode = 0
	w.resets++
}

/*
================
self
================
*/
func (w *botWorld) self() (uint32, botPos, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.selfGid, w.selfPos, w.selfDead
}

/*
================
setSelf
================
*/
func (w *botWorld) setSelf(gid uint32, pos *botPos) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if gid != 0 {
		w.selfGid = gid
	}
	if pos != nil {
		w.selfPos = *pos
	}
}

/*
================
nearest

The nearest live object the filter admits, or nil. Ties go to the
lower gid, so two runs over the same scene pick the same target.
================
*/
func (w *botWorld) nearest(from botPos, admit func(*botObject) bool) *botObject {
	w.mu.Lock()
	defer w.mu.Unlock()
	candidates := make([]*botObject, 0, len(w.objects))
	for _, object := range w.objects {
		if !object.Dead && admit(object) {
			candidates = append(candidates, object)
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		di, dj := from.distance(candidates[i].Pos), from.distance(candidates[j].Pos)
		if di != dj {
			return di < dj
		}
		return candidates[i].Gid < candidates[j].Gid
	})
	if len(candidates) == 0 {
		return nil
	}
	copied := *candidates[0]
	return &copied
}

/*
================
byCodename

Every live object of one of the codenames.
================
*/
func (w *botWorld) byCodename(codenames ...string) []botObject {
	w.mu.Lock()
	defer w.mu.Unlock()
	want := map[string]bool{}
	for _, codename := range codenames {
		want[codename] = true
	}
	var out []botObject
	for _, object := range w.objects {
		if want[object.Codename] && !object.Dead {
			out = append(out, *object)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Gid < out[j].Gid })
	return out
}

/*
================
gidByName

A peer's gid by character name, 0 when no player row named it.
================
*/
func (w *botWorld) gidByName(name string) uint32 {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, object := range w.objects {
		if object.Kind == refKindPlayer && object.Name == name {
			return object.Gid
		}
	}
	return 0
}

/*
================
bootstrapBlob

The parts of the enter-world blob the bot reads.
================
*/
type bootstrapBlob struct {
	References *struct {
		Path string `json:"path"`
	} `json:"references"`
	RefObjSnapshot   []refRow  `json:"refObjSnapshot"`
	RefItemSnapshot  []itemRow `json:"refItemSnapshot"`
	LocalPlayerEntry *struct {
		RunSpeed     float32 `json:"runSpeed"`
		RaceKey      string  `json:"raceKey"`
		StartProfile *struct {
			RegionID int64   `json:"regionId"`
			X        float64 `json:"x"`
			Y        float64 `json:"y"`
			Z        float64 `json:"z"`
		} `json:"startProfile"`
	} `json:"localPlayerEntry"`
	Character *struct {
		Name string `json:"name"`
		// HP is the character's current HP; 0 enters a fallen one.
		HP int64 `json:"hp"`
	} `json:"character"`
}

/*
================
referenceFile

The shared reference file's rows the bot reads.
================
*/
type referenceFile struct {
	RefObjSnapshot  []refRow  `json:"refObjSnapshot"`
	RefItemSnapshot []itemRow `json:"refItemSnapshot"`
}

/*
================
referenceEnvelope

The enter-world blob's outer shape (both the plain version 1 and the
reference version 2 nest the rows under "bootstrap"). The NPC, structure and player rows
live only in the bootstrap's refObjSnapshot; the referenced file holds
the public monster catalogue alone, so reading the top level found no
NPC at all.
================
*/
type referenceEnvelope struct {
	V          int             `json:"v"`
	Bootstrap  json.RawMessage `json:"bootstrap"`
	References *struct {
		Path string `json:"path"`
	} `json:"references"`
}

/*
================
parseBootstrap
================
*/
func parseBootstrap(blob []byte) (bootstrapBlob, error) {
	var out bootstrapBlob
	if len(blob) == 0 {
		return out, fmt.Errorf("the enter-world answer carried no blob")
	}
	var envelope referenceEnvelope
	if err := json.Unmarshal(blob, &envelope); err != nil {
		return out, fmt.Errorf("enter-world blob: %w", err)
	}
	if len(envelope.Bootstrap) == 0 {
		return out, fmt.Errorf("enter-world blob version %d carried no bootstrap", envelope.V)
	}
	if err := json.Unmarshal(envelope.Bootstrap, &out); err != nil {
		return out, fmt.Errorf("enter-world bootstrap: %w", err)
	}
	out.References = envelope.References
	return out, nil
}

/*
================
suitRow

The item row for a job suit of the given job word (THIEF, HUNTER or
TRADER) and race prefix (ITEM_CH_M_, ITEM_CH_W_, ITEM_EU_M_ ...), the
lowest grade the references carry.
================
*/
func suitRow(items []itemRow, racePrefix, job string) (itemRow, bool) {
	prefix := racePrefix + "TRADE_" + job + "_"
	var found []itemRow
	for _, row := range items {
		if strings.HasPrefix(row.Codename, prefix) {
			found = append(found, row)
		}
	}
	if len(found) == 0 {
		return itemRow{}, false
	}
	sort.Slice(found, func(i, j int) bool { return found[i].Codename < found[j].Codename })
	return found[0], true
}

/*
================
botWorld.count

How many objects the bot has in sight.
================
*/
func (w *botWorld) count() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return len(w.objects)
}
