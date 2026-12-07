/*
===========================================================================

temple_attendants.go - the Forgotten World attendants as world NPCs

The v1.188 shard places 132 attendants in worlds 63-84 (the two kinds in
forgotten-world-attendants.md claim 1). They are not the field roster: the
v1.150 npcpos table has neither kind, and each stands only inside its own
world's layers, so they join through the WorldNpc path the Muhan arena and
Styria boxes use.

Their services are the later client's party recall (0x27) and instance
exit (0x29), both past the 32 options the v1.150 select u32 can carry.
NpcServicesForCodename registers them and NpcServices.TalkFlags drops
them, so the select answer is a valid empty talk window: the code stays
quiet until their request opcodes are read (#4896).

Port-only to v1.150, behind SRO_FORGOTTEN_WORLD_ENTRY.

===========================================================================
*/
package simulation

import (
	"fmt"
	"path/filepath"
	"sort"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/temple"
)

const (
	// templeAttendantsFile is the staged placement projection.
	templeAttendantsFile = "temple-attendants.json"

	// attendantGIDBase starts the attendant band inside the static NPC
	// range, above the Ch'in Tomb boxes (243000..243003) and below the
	// teleport gates at 250000 + RefObjID. One identity per placement; the
	// same identity stands in every layer of its world.
	attendantGIDBase uint32 = 244000
)

/*
================
LoadTempleAttendants

Off reads nothing: without the entry switch the attendants do not stand
and their staged file may be absent. On refuses the boot when the file is
missing or a placement does not resolve, so a partial set never reaches
gameplay.
================
*/
func LoadTempleAttendants(textdataDir string, enabled bool) ([]WorldNpc, error) {
	if !enabled {
		return nil, nil
	}
	defs, err := temple.LoadAttendants(filepath.Join(textdataDir, templeAttendantsFile))
	if err != nil {
		return nil, err
	}
	refs := loadNpcWorldRefs(textdataDir)
	byCodename := make(map[string]npcWorldRef, len(refs))
	for _, ref := range refs {
		byCodename[ref.codename] = ref
	}
	// Identity follows the census, not the file's order: sort every
	// placement by (world, nest) and number it from attendantGIDBase.
	type placement struct {
		world     int
		attendant temple.Attendant
	}
	placements := make([]placement, 0, defs.Count())
	for _, world := range defs.Worlds() {
		if _, known := temple.CodeName(world); !known {
			return nil, fmt.Errorf("temple attendants: world %d is not a temple band", world)
		}
		for _, attendant := range defs.World(world) {
			placements = append(placements, placement{world: world, attendant: attendant})
		}
	}
	sort.Slice(placements, func(i, j int) bool {
		if placements[i].world != placements[j].world {
			return placements[i].world < placements[j].world
		}
		return placements[i].attendant.NestID < placements[j].attendant.NestID
	})
	npcs := make([]WorldNpc, 0, len(placements))
	for index, placement := range placements {
		attendant := placement.attendant
		ref, found := byCodename[attendant.Codename]
		if !found {
			return nil, fmt.Errorf("temple attendants: world %d nest %d names the missing reference %s",
				placement.world, attendant.NestID, attendant.Codename)
		}
		spawn := Spawn{RegionID: attendant.RegionID, X: attendant.X, Y: attendant.Y, Z: attendant.Z}
		npc := newWorldNpc(ref, attendantGIDBase+uint32(index), spawn, worldNpcLookups{})
		// The nest's own heading word wins over the npcpos lookup: these
		// rows are authored in Tab_RefNest, not npcpos.txt.
		npc.Spawn.Angle = attendant.Direction
		npcs = append(npcs, WorldNpc{World: instance.DefinitionID(placement.world), Npc: npc})
	}
	return npcs, nil
}

/*
================
TempleAttendantKinds

One reference-only def per attendant kind the placements name, sorted by
identity: the model bake's roster (sro-evidence spawnable-npcs) must carry
every kind a world stands, though none is in npcpos. The placement's own
identity and position are cleared, as ArenaKinds.Defs does, so a caller
cannot take a def for a placement.
================
*/
func TempleAttendantKinds(attendants []WorldNpc) []NpcDef {
	seen := make(map[uint32]bool, 2)
	defs := make([]NpcDef, 0, 2)
	for _, attendant := range attendants {
		if seen[attendant.Npc.RefObjID] {
			continue
		}
		seen[attendant.Npc.RefObjID] = true
		def := attendant.Npc
		def.ObjectID = 0
		def.Spawn = Spawn{}
		defs = append(defs, def)
	}
	sort.Slice(defs, func(i, j int) bool { return defs[i].RefObjID < defs[j].RefObjID })
	return defs
}
