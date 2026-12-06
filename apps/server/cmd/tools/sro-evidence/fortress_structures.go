/*
===========================================================================

fortress_structures.go - the fortress structure roster for the asset bake

A fortress may hold any live structure: the starting ones, every upgrade
stage and every barricade a guild installs. The client loads a structure's
characterdata BSR like any actor (CICATStruct_LoadVisual 4F8200), so the
bake publishes every structure reference. That includes the level-0 bases
(the _00 defensive positions and headquarters sites), which have no hit
points but stand on every unbuilt site: the v1.188 server spawns each
registered row with no hit-point test, and the client shows a structure
with no hit points at stage 2, which falls back to its own BSR when
atstructeffect names no stage model (CICATStruct_SetVisualStage 4F78A0).

===========================================================================
*/
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
runFortressStructures
================
*/
func runFortressStructures(args []string) error {
	dir, err := resolveEvidenceTextdataDir("fortress-structures", args)
	if err != nil {
		return fmt.Errorf("textdata: %w", err)
	}
	refs := fortressStructureRoster(monster.LoadTemplate(dir))
	output := monsterRosterOutput{
		Format:      "sro-fortress-structure-roster",
		Source:      "monster.LoadTemplate: characterdata rows of the CICATStruct TypeID band ((W & 0x7FE) == 0x2C6)",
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
fortressStructureRoster

Every structure reference of the template, by RefObjID, hit points or
not.
================
*/
func fortressStructureRoster(template monster.Template) []monsterRosterRef {
	refs := make([]monsterRosterRef, 0)
	for _, ref := range template.Refs {
		if ref.Structure {
			refs = append(refs, monsterRosterRef{RefObjID: ref.RefObjID, Codename: ref.Codename})
		}
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i].RefObjID < refs[j].RefObjID })
	return refs
}
