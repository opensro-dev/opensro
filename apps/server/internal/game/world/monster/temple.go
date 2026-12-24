/*
===========================================================================

temple.go - optional temple band population (the 22 instanced worlds).

Port-only, not native. SRO_CAP110_TEMPLE is off by default and requires
SRO_CAP110_MONSTERS: the import writes cap110-temple.txt only on that
pairing (scripts/cap110/cap110_monsters.py), and AppendTemple refuses the same
pairing at load. Off never reads the temple file; the native game has
no temple, so off is the native state.

Unlike the Pharaoh Tombs' permanent worlds, each of the database's 22
temple worlds (63-84, internal/game/world/temple) is an instanced band:
the boot composition registers them as layered worlds
(instance.TempleDefinitions) only while this switch is on, and the
population joins its own band world instead of the default one. Entry,
the per-band level refusal and the party layering are the admission
slice's (#1800 step 3 slice 4); this file owns the population join.

The temple's nests use the database's second spawn kind beside the
ordinary one (512 of its 1616 claimed nests): the import carries it on
the row as SpawnType and appendNests preserves it on the nest. What the
kind changes at spawn time is pinned by the admission slice; until
then every temple nest stands as an ordinary nest, and the kind rides
along as a preserved fact rather than being dropped or refused.

===========================================================================
*/
package monster

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"opensro.online/server/internal/game/world/temple"
)

const EnvCap110Temple = "SRO_CAP110_TEMPLE"
const templePopulationFile = "cap110-temple.txt"

// templeSpeciesPrefix names the Forgotten World's own species.
const templeSpeciesPrefix = "MOB_GOD_"

// templeEnvyPrefix names the Forgotten World pillar's Envy kinds. Both the
// ENVY and ENVY_DROP families carry it and neither has a tactics row of its
// own, so the spawner falls back to their original reference - read as that
// fallback by inference (forgotten-world-envy-aggression-v1188.md claim 2).
const templeEnvyPrefix = "MOB_GOD_PILLAR_ENVY"

// Port-only, not native: the temple family's level window, the client
// table bound the import already sanity-checked (cap110_monsters.py).
const (
	templeFirstLevel = 35
	templeLastLevel  = 109
)

// The monster grades (MonsterType low nibble) the temple family uses:
// the import's grade set (0, 1, 3, 6, 8) with the native elite named.
const (
	templeGradeOrdinary = 0
	templeGradeUnique   = 8
)

/*
================
IsTempleSpecies

Whether codename is one of the Forgotten World's own species.
================
*/
func IsTempleSpecies(codename string) bool {
	return strings.HasPrefix(codename, templeSpeciesPrefix)
}

/*
================
TempleEnabled
================
*/
func TempleEnabled() bool {
	return populationSwitch(EnvCap110Temple)
}

/*
================
AppendTemple

Off never reads the optional file. On fails before startup when the
cap-110 expansion is off - the requires refusal comes first, before
any temple data is read - or when the temple data is absent or
malformed, including a pillar or a pillar summon without its row.
Registering the band worlds with the world catalogue is the boot
composition's job (enterworld), beside this call.
================
*/
func AppendTemple(template Template, textdataDir string, enabled bool) (Template, error) {
	if ForgottenWorldEntryEnabled() {
		if err := requirePopulation(EnvForgottenWorldEntry, map[string]bool{EnvCap110Temple: enabled}); err != nil {
			return Template{}, err
		}
	}
	if !enabled {
		return template, nil
	}
	if err := requirePopulation(EnvCap110Temple, nil); err != nil {
		return Template{}, err
	}
	data, err := os.ReadFile(filepath.Join(textdataDir, templePopulationFile))
	if err != nil {
		return Template{}, fmt.Errorf("temple population: %w", err)
	}
	template, err = appendTempleData(template, data)
	if err != nil || !ForgottenWorldEntryEnabled() {
		return template, err
	}
	data, err = os.ReadFile(filepath.Join(textdataDir, "temple-entry-tactics.txt"))
	if err != nil {
		return Template{}, fmt.Errorf("temple entry tactics: %w", err)
	}
	var controls map[string]TacticsControls
	if err := json.Unmarshal(data, &controls); err != nil {
		return Template{}, fmt.Errorf("temple entry tactics: %w", err)
	}
	for _, code := range temple.PillarCodenames() {
		row, exists := controls[code]
		if !exists || row.ID == 0 {
			return Template{}, fmt.Errorf("temple entry missing tactics %s", code)
		}
		found := false
		for id, ref := range template.Refs {
			if ref.Codename == code {
				ref.DimensionPillar = true
				template.Refs[id] = ref
				if template.PillarControls == nil {
					template.PillarControls = make(map[uint32]TacticsControls)
				}
				template.PillarControls[id] = row
				found = true
			}
		}
		if !found {
			return Template{}, fmt.Errorf("temple entry missing pillar %s", code)
		}
	}
	summons, err := resolveTempleSummonControls(template, controls)
	if err != nil {
		return Template{}, err
	}
	template.TempleSummonControls = summons
	defs, err := temple.LoadDefinitions(filepath.Join(textdataDir, "temple-triggers.json"))
	if err != nil {
		return Template{}, err
	}
	if err := checkTempleTriggerRefs(template, defs); err != nil {
		return Template{}, err
	}
	template.TempleTriggers = defs
	return template, nil
}

/*
================
resolveTempleSummonControls

The pillar's Envy kinds take the default tactics the native spawner reads for
them: their own row when the shard has one, otherwise the row of their
original reference. That second key is inferred: the native lookup's fallback
matches no other row and the Envy does spawn natively, so it is read as the
original reference (forgotten-world-envy-aggression-v1188.md claim 2). A
staged kind with neither row would spawn passive, so it stops boot by name,
as a missing pillar row does above.
================
*/
func resolveTempleSummonControls(template Template, controls map[string]TacticsControls) (map[uint32]TacticsControls, error) {
	var summons map[uint32]TacticsControls
	for id, ref := range template.Refs {
		if !strings.HasPrefix(ref.Codename, templeEnvyPrefix) {
			continue
		}
		row, exists := controls[ref.Codename]
		if !exists {
			row, exists = controls[ref.OriginalCodename]
		}
		if !exists || row.ID == 0 {
			return nil, fmt.Errorf("temple entry missing tactics for %s", ref.Codename)
		}
		if summons == nil {
			summons = make(map[uint32]TacticsControls)
		}
		summons[id] = row
	}
	return summons, nil
}

/*
================
checkTempleTriggerRefs

The trigger data names monsters, nests, hives and gate structures the
population must hold. A missing one stops boot by name rather than leaving
an action that can never run (forgotten-world-triggers-v1188.md claims 1-5).
================
*/
func checkTempleTriggerRefs(template Template, defs *temple.Definitions) error {
	known := make(map[string]bool, len(template.Refs))
	for _, ref := range template.Refs {
		known[ref.Codename] = true
	}
	for _, code := range defs.Codenames() {
		if !known[code] {
			return fmt.Errorf("temple triggers name unknown monster %s", code)
		}
	}
	for _, zone := range defs.Zones() {
		if !known[zone.Structure] {
			return fmt.Errorf("temple trigger zone %s names unknown structure %s", zone.Name, zone.Structure)
		}
	}
	nests := make(map[uint32]bool, len(template.Nests))
	for _, nest := range template.Nests {
		if nest.NestID != 0 {
			nests[nest.NestID] = true
		}
	}
	for _, nest := range defs.ActiveNests() {
		if !nests[nest] {
			return fmt.Errorf("temple triggers name unknown nest %d", nest)
		}
	}
	for id, hive := range defs.Hives() {
		for _, nest := range hive.Nests {
			if !nests[nest] {
				return fmt.Errorf("temple trigger hive %d names unknown nest %d", id, nest)
			}
		}
	}
	return nil
}

/*
================
appendTempleData

The temple's nests stand outdoors and in the one Flame Mountain
interior; temple.IsRegion owns which regions those are.
================
*/
func appendTempleData(template Template, data []byte) (Template, error) {
	return appendNestRows(template, data, nestRules{
		Label:   "temple population",
		Admit:   admitTemple,
		WorldOf: templeWorldCode,
		Region:  temple.IsRegion,
	})
}

/*
================
admitTemple

Port-only, not native: the family's own species (MOB_GOD_) inside its
level window, at the grades its nests use.
================
*/
func admitTemple(ref MonsterRef, codename string) bool {
	if !IsTempleSpecies(codename) || ref.Level < templeFirstLevel || ref.Level > templeLastLevel {
		return false
	}
	switch ref.MonsterType {
	case templeGradeOrdinary, 1, 3, gradeElite, templeGradeUnique:
		return true
	}
	return false
}

/*
================
templeWorldCode

The world codename a temple nest joins, from the source world its row
carries. A row naming any other world is refused: the temple
population must not leak onto another world, and no other population
joins these.
================
*/
func templeWorldCode(row cap110Nest) (string, error) {
	code, ok := temple.CodeName(row.WorldID)
	if !ok {
		return "", fmt.Errorf("temple population has nest %d in unknown world %d", row.NestID, row.WorldID)
	}
	return code, nil
}

/*
================
ForgottenWorldEntryEnabled

Port-only to v1.150. The v1.188 entry loop requires the temple worlds.
================
*/
func ForgottenWorldEntryEnabled() bool {
	return populationSwitch(EnvForgottenWorldEntry)
}

const EnvForgottenWorldEntry = "SRO_FORGOTTEN_WORLD_ENTRY"
