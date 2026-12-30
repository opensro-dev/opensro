/*
===========================================================================

monsterobjectlist.go - monster entry frames and static character references

The entry stream includes nearby live actors; the reference catalog covers
every creatable monster and every fortress rank, even outside view.

===========================================================================
*/
package enterworld

import (
	"os"

	"opensro.online/server/internal/domain"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// enragedRingBodies: an Enraged ground ring's width in body radii, so
	// the ring's band rings the unique's feet.
	enragedRingBodies = 1.5
	// selectionRingSize is the native selection ring's width (CIODecal
	// size, the client's SELECTION_DECAL_SIZE).
	selectionRingSize = 12
	// maxGroundRingSize is the widest ring the client accepts
	// (entity-ground-ring.ts MAX_RING_SIZE).
	maxGroundRingSize = 200
)

// Monster object-list leg. Retail population is enabled by default and is
// scoped to the same native interest area used by live visibility updates.
// The environment flag is a diagnostic kill switch, not a prerequisite gate.

/*
================
MonsterSpawnConfig

The diagnostic population kill switch.
================
*/
type MonsterSpawnConfig struct {
	// Enabled is the monster population plane, ON BY DEFAULT: retail has
	// monsters, so requiring an env var to get them was itself a
	// divergence (HUMAN RULING, board seq388; flip approved as item B,
	// seq401). MISSION_SPAWN_MONSTERS=0 is the debug KILL SWITCH.
	// Emission is scoped per viewer through the registry's interest
	// seam - never spawn-everything.
	Enabled bool
	// LevelCap is the shard's max level, which the composition layer
	// sets (progression imports this package, so it cannot be read here).
	// Only SRO_MOB_LEVEL_CLAMP reads it (port-only, not native); zero is
	// unset, and the clamp refuses to guess.
	LevelCap uint8
}

/*
================
MonsterSpawnConfigFromEnv

Reads the population kill switch (unset = ON, "0" = off).
================
*/
func MonsterSpawnConfigFromEnv() MonsterSpawnConfig {
	return MonsterSpawnConfig{
		Enabled: os.Getenv("MISSION_SPAWN_MONSTERS") != "0",
	}
}

/*
================
monsterWireDef

Converts a registry instance to the mission-plane row. Client 859D40
consumes name-mask bit 0 as the visible CIGIDObject name at +0x108, so this
is the localized characterdata/textdataname value, never the internal
MOB_* codename during a healthy retail-data load.
================
*/
func monsterWireDef(instance monster.Instance, nowMs int64) simulation.MonsterDef {
	return simulation.MonsterWireDefFromInstance(instance, nowMs)
}

/*
================
MonsterObjectListInstances

Resolves the instances on the entry's object list: the native interest area
at the login pose (the 320-unit block neighbourhood the tick's visibility
stream also diffs against; see worldgeom.InterestVisible). The tick seeds
from the recorded list rather than assuming the sets still agree after
loading. Development rooms add anchors to the immutable population template.
================
*/
func (c MonsterSpawnConfig) MonsterObjectListInstances(registry *simulation.MonsterState, divisionID string, entry *LocalPlayerEntry) []monster.Instance {
	if !c.Enabled || registry == nil || entry == nil {
		return nil
	}
	return registry.PopulationInterestInstances(divisionID, entry.Population, worldgeom.RegionXZ{
		RegionID: uint16(entry.StartProfile.RegionID),
		X:        entry.StartProfile.X,
		Z:        entry.StartProfile.Z,
	}, registry.CurrentTimeMillis())
}

/*
================
RecordMonsterObjectList

Stores the gids a player's object list created so the first visibility
tick reconciles against what the client holds.
================
*/
func RecordMonsterObjectList(registry *simulation.MonsterState, divisionID string, character *Character, instances []monster.Instance) {
	if registry == nil || character == nil {
		return
	}
	gids := make([]uint32, len(instances))
	for i, instance := range instances {
		gids[i] = instance.Gid
	}
	registry.RecordObjectList(divisionID, simulation.PlayerObjectID(character.ID), gids)
}

/*
================
MonsterObjectListRows

Builds the 0x3417 create rows for resolved instances, between the 0x30CB
start and 0x330A finalize like the NPC and ground rows.
================
*/
func MonsterObjectListRows(
	registry *simulation.MonsterState,
	divisionID string,
	instances []monster.Instance,
	nowMs int64,
	ground monster.GroundResolver,
) []Packet {
	rows := make([]Packet, 0, len(instances))
	for _, instance := range instances {
		pose := monster.Pose{
			RegionID: instance.Spawn.RegionID,
			X:        instance.Spawn.X,
			Y:        instance.Spawn.Y,
			Z:        instance.Spawn.Z,
		}
		if registry != nil {
			if mover, ok := registry.Mover(divisionID, instance.Gid); ok {
				pose = mover.LivePoseAt(nowMs, ground)
			}
		}
		at := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Angle: pose.Heading}
		row := simulation.BuildMonsterCreateRow(monsterWireDef(instance, nowMs), instance.Gid, at)
		if instance.Ref.EventActor {
			// Job war (simulation/jobwar_actor.go): the Behemoth's list row is a transport's.
			row = simulation.JobWarCreateRow(instance, at)
		}
		packet := NewPacket(OpcodeObjectListChunk, row)
		packet.Scope = []domain.ObjectScopeChange{{GID: instance.Gid, Visible: true}}
		rows = append(rows, packet)
	}
	return rows
}

/*
================
MonsterRefObjSnapshot

Builds the mirror rows for the full spawnable roster, including structures.
The client seeds its RefObj mirror before the packet loop; a reference
first seen on a later 0x30D7 must already be in the catalog. The public
reference file now covers these rows; detached entry fixtures still use
this snapshot, and filteredRefObjSnapshot removes published duplicates.
================
*/
func (c MonsterSpawnConfig) MonsterRefObjSnapshot(registry *simulation.MonsterState) []RefObjRow {
	if !c.Enabled || registry == nil {
		return []RefObjRow{}
	}
	refs := registry.SpawnableRefs()
	rows := make([]RefObjRow, 0, len(refs))
	for _, ref := range refs {
		rows = append(rows, monsterRefObjRow(ref, registry))
	}
	return rows
}

/*
================
PublicMonsterRefObjRows

The monster and structure rows of the public reference file: every monster
the server can create (Template.CreatableRefs), so a GM LOADMONSTER or a quest
script spawn resolves in the browser as it does in the native client,
which holds the whole characterdata (#369). Every structure rank is included,
even without a starting nest, so upgrades can resolve their names and types.
A thief or hunter's row also
carries its country byte: 861720 picks the skin pool its body comes from by
record +0x9d, the Country column (client 808AD0 stores it at +0x9c and +0x9d).
================
*/
func PublicMonsterRefObjRows(registry *simulation.MonsterState) []RefObjRow {
	if registry == nil {
		return nil
	}
	var rows []RefObjRow
	for _, ref := range append(registry.CreatableRefs(), registry.StructureRefs()...) {
		if ref.EventActor {
			// Job war (monster/jobwar.go): the Behemoth keeps its own
			// transport row; a monster row would make the client decode its
			// transport spawn as a monster's.
			continue
		}
		row := monsterRefObjRow(ref, registry)
		if ref.TradeAppearance() {
			row.CountryByte9C = bytePointer(ref.Country)
		}
		rows = append(rows, row)
	}
	return rows
}

/*
================
monsterRefObjRow

An Enraged variant also names the model it wears (its base's) and that
model's scale, from the boot's Enraged scaling; a raised summon
(F40.1) names its native child's model, at the native size.
================
*/
func monsterRefObjRow(ref monster.MonsterRef, registry *simulation.MonsterState) RefObjRow {
	row := RefObjRow{
		RefObjID: ref.RefObjID,
		// The client's RefObj word carries TID4 in bits 11-15: its
		// thief/hunter (client 861B00) and headquarters (4FA0B0) rows read
		// extra fields by it.
		TidWord:     monster.NativeTypeWord(ref),
		Codename:    ref.Codename,
		NameStrID:   ref.NameStrID,
		Name:        ref.DisplayName(),
		Level:       ref.Level,
		MaxHP:       ref.MaxHP,
		BodyRadius:  ref.BodyRadius,
		MonsterType: ref.MonsterType,
		Kind:        refObjKind(ref),
	}
	// A row built without the population (no registry) has no model to
	// borrow: it is the native row.
	if registry == nil {
		return row
	}
	if enraged := registry.EnragedScaling(); ref.EnragedOf != 0 && enraged != nil {
		row.ModelRefObjID, row.ModelScale = ref.EnragedOf, float32(enraged.ModelScaleOf(ref.VariantOf))
		row.GroundRing = enragedGroundRing(enraged.Ring, ref)
		row.Aura = enragedAura(enraged.Aura, ref)
		if base, known := registry.Reference(ref.EnragedOf); known {
			row.NameEmblem = enragedNameEmblem(enraged.Emblem, ref, base)
		}
	}
	if native, raised := registry.EnragedSummonModel(ref.RefObjID); raised {
		row.ModelRefObjID = native
	}
	if look, chest := registry.TreasureLook(ref.RefObjID); chest {
		// Treasure Rush (monster/treasure_chest.go): a borrowed model at
		// its own size and ring, and no minimap dot.
		row.ModelRefObjID, row.ModelScale = look.ModelRefObjID, look.ModelScale
		row.GroundRing = treasureGroundRing(look.Ring, ref)
		row.MinimapHidden = true
	}
	return row
}

/*
================
treasureGroundRing

A Treasure Rush chest's ground ring (port-only, custom), nil when the
event shows none: sized as the Enraged ring, from the chest's body
radius (already scaled with its model).
================
*/
func treasureGroundRing(ring monster.TreasureRing, ref monster.MonsterRef) *RefGroundRing {
	if !ring.Shown {
		return nil
	}
	size := min(max(ref.BodyRadius*enragedRingBodies, selectionRingSize), maxGroundRingSize)
	return &RefGroundRing{Slot: ring.Slot, Tint: ring.Tint, Size: size}
}

/*
================
enragedAura

An Enraged variant's permanent aura (port-only, custom), nil when the boot
shows none: its build's effect resource and tint.
================
*/
func enragedAura(aura monster.EnragedAura, ref monster.MonsterRef) *RefAura {
	if !aura.Shown {
		return nil
	}
	effect, tint := aura.Of(ref.UniqueBuild)
	return &RefAura{Effect: effect, Tint: tint}
}

/*
================
enragedGroundRing

An Enraged variant's ground ring (port-only, custom), nil when the boot
shows none: its build's slot and tint, as wide as enragedRingBodies of
its body radius (already scaled with its model), never narrower than the
native selection ring nor wider than the client allows.
================
*/
func enragedGroundRing(ring monster.EnragedRing, ref monster.MonsterRef) *RefGroundRing {
	if !ring.Shown {
		return nil
	}
	slot, tint := ring.Of(ref.UniqueBuild)
	size := min(max(ref.BodyRadius*enragedRingBodies, selectionRingSize), maxGroundRingSize)
	return &RefGroundRing{Slot: slot, Tint: tint, Size: size}
}

/*
================
enragedNameEmblem

An Enraged variant's name emblem (port-only, custom), nil when the boot
shows none: its build's texture and label colour, the build's label and
the variant's name without its build prefix.
================
*/
func enragedNameEmblem(emblem monster.EnragedEmblem, ref, base monster.MonsterRef) *RefNameEmblem {
	if !emblem.Shown {
		return nil
	}
	texture, colour := emblem.Of(ref.UniqueBuild)
	return &RefNameEmblem{Texture: texture, Name: monster.EnragedOverheadName(base),
		Label: ref.UniqueBuild.Label(), LabelColor: colour}
}

/*
================
refObjKind

The mirror row's kind: fortress structures decode as CICATStruct, a
fortress guard as CICGuard, the CICNPC kind whose row ends with its guild.
================
*/
func refObjKind(ref monster.MonsterRef) string {
	if ref.Structure {
		return "structure"
	}
	if monster.SiegeGuardTidGate(ref.TidWord) {
		return "npc"
	}
	return "monster"
}
