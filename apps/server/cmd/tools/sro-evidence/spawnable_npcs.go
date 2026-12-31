/*
===========================================================================

spawnable_npcs.go - the NPC asset roster the model bake consumes

The spawnable-npcs subcommand prints the mission server's data-authored NPC
object-list roster as JSON. Asset builders consume this command instead of
maintaining a separate roster, so a kind the server can stand but this
export omits is drawn by no client: every kind must be named here.

===========================================================================
*/
package main

import (
	"encoding/json"
	"fmt"
	"os"

	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
npcRosterRef

One roster entry: the identity a spawn's RefObjID binds to, and the
codename the bake keys its model on.
================
*/
// Where a roster reference comes from. Only placed references are the
// authored town roster; the others are port-only additions whose number
// follows the season tables and the switches in force.
const (
	rosterKindPlaced          = "placed"
	rosterKindSeasonalLook    = "seasonal-look"
	rosterKindArena           = "arena-kind"
	rosterKindTempleAttendant = "temple-attendant"
	rosterKindSiegeDungeon    = "siege-dungeon-exit"
)

type npcRosterRef struct {
	RefObjID uint32 `json:"refObjId"`
	Codename string `json:"codename"`
	Kind     string `json:"kind"`
}

/*
================
npcRosterOutput

The command's wire shape.
================
*/
type npcRosterOutput struct {
	Format      string         `json:"format"`
	Source      string         `json:"source"`
	TextdataDir string         `json:"textdataDir"`
	Count       int            `json:"count"`
	Refs        []npcRosterRef `json:"refs"`
}

/*
================
runSpawnableNPCs

Resolves the roster and prints it as indented JSON.
================
*/
func runSpawnableNPCs(args []string) error {
	dir, err := resolveEvidenceTextdataDir("spawnable-npcs", args)
	if err != nil {
		return fmt.Errorf("textdata: %w", err)
	}
	refs, err := spawnableNpcRefs(dir)
	if err != nil {
		return err
	}
	output := npcRosterOutput{
		Format:      "sro-spawnable-npc-roster",
		Source:      "simulation.LoadNpcWorldRoster: unique RefObj types from enabled npcpos.txt positions joined with the native NPC TID gate and characterdata, then the seasonal look references (simulation.LoadNpcLookRef), then the arena kinds the switches in force stand (simulation.LoadArenaKinds), then the Forgotten World attendants (simulation.LoadTempleAttendants)",
		TextdataDir: dir,
		Count:       len(refs),
		Refs:        refs,
	}

	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(output); err != nil {
		return fmt.Errorf("encode: %w", err)
	}
	return nil
}

/*
================
spawnableNpcRefs

Every reference the bake must carry, de-duplicated by RefObjID in
first-seen order: the placed types, then the seasonal look references,
then the arena kinds the switches in force stand, then the Forgotten
World attendants. A switch whose kind the tables lack refuses here, as
the GameWorld boot does, so a missing model never passes silently.
================
*/
func spawnableNpcRefs(dir string) ([]npcRosterRef, error) {
	roster := simulation.LoadNpcWorldRoster(dir)
	if len(roster) == 0 {
		return nil, fmt.Errorf("npc roster: no enabled NPC positions resolved under %s", dir)
	}
	refs := make([]npcRosterRef, 0, len(roster))
	seenRefObjIDs := make(map[uint32]struct{}, len(roster))
	for _, npc := range roster {
		// The runtime roster is position-shaped: repeated authored placements
		// intentionally become separate world objects. This command is consumed
		// by model/resource builders, whose identity is RefObjID-shaped. Publish
		// each model type once while retaining deterministic first-seen order.
		if _, duplicate := seenRefObjIDs[npc.RefObjID]; duplicate {
			continue
		}
		seenRefObjIDs[npc.RefObjID] = struct{}{}
		refs = append(refs, npcRosterRef{
			RefObjID: npc.RefObjID,
			Codename: npc.Codename,
			Kind:     rosterKindPlaced,
		})
	}
	// Port-only, not native: the seasonal looks a placed NPC may wear
	// (simulation/npc_looks.go) spawn under their own reference, so their
	// models are published with the placed ones. Not placed themselves,
	// they come after every placed type.
	for _, codename := range progression.SeasonalLookCodenames() {
		look, ok := simulation.LoadNpcLookRef(dir, codename)
		if !ok {
			continue
		}
		if _, duplicate := seenRefObjIDs[look.RefObjID]; duplicate {
			continue
		}
		seenRefObjIDs[look.RefObjID] = struct{}{}
		refs = append(refs, npcRosterRef{RefObjID: look.RefObjID, Codename: look.Codename, Kind: rosterKindSeasonalLook})
	}
	// Port-only, not native: the arena kinds the switches in force stand
	// (the Styria treasure box, the Battle Arena's poles and dropped
	// flag) spawn in their worlds, never in the roster, yet each needs
	// its model baked. A switch whose kind the tables lack refuses here
	// as the GameWorld boot does (simulation.LoadArenaKinds).
	arenaKinds, err := simulation.LoadArenaKinds(dir)
	if err != nil {
		return nil, fmt.Errorf("arena kinds: %w", err)
	}
	for _, def := range arenaKinds.Defs() {
		if _, duplicate := seenRefObjIDs[def.RefObjID]; duplicate {
			continue
		}
		seenRefObjIDs[def.RefObjID] = struct{}{}
		refs = append(refs, npcRosterRef{RefObjID: def.RefObjID, Codename: def.Codename, Kind: rosterKindArena})
	}
	// Port-only to v1.150, behind SRO_FORGOTTEN_WORLD_ENTRY: the attendants
	// stand only in their worlds' layers (WorldNpc), never in npcpos, yet
	// each needs its model baked. A load error refuses here as the GameWorld
	// boot does (simulation.LoadTempleAttendants).
	attendants, err := simulation.LoadTempleAttendants(dir, monster.ForgottenWorldEntryEnabled())
	if err != nil {
		return nil, fmt.Errorf("temple attendants: %w", err)
	}
	for _, def := range simulation.TempleAttendantKinds(attendants) {
		if _, duplicate := seenRefObjIDs[def.RefObjID]; duplicate {
			continue
		}
		seenRefObjIDs[def.RefObjID] = struct{}{}
		refs = append(refs, npcRosterRef{RefObjID: def.RefObjID, Codename: def.Codename, Kind: rosterKindTempleAttendant})
	}
	// Port-only to v1.150, behind SRO_SIEGE_DUNGEON: the Cave of
	// Discipline's exit, placed the same way.
	caveExit, err := simulation.LoadSiegeDungeonExit(dir, siegedungeon.Enabled())
	if err != nil {
		return nil, err
	}
	for _, exit := range caveExit {
		refs = append(refs, npcRosterRef{RefObjID: exit.Npc.RefObjID, Codename: exit.Npc.Codename, Kind: rosterKindSiegeDungeon})
	}
	return refs, nil
}
