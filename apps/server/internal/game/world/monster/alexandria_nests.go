/*
===========================================================================

alexandria_nests.go - a denser Alexandria field (port-only, not native)

The cap-110 field population (cap110.go, ISRO-R's nests) holds one monster
per nest: 1,545 lone monsters over Alexandria's regions, with long empty
ground between them, so a party finds little to hunt.

SRO_ALEXANDRIA_EXTRA_NESTS on does two things, both tuned in game by the
owner (2026-12-04):

  - every ordinary field nest (respawning, not unique) holds
    AlexandriaFieldNestCount monsters instead of one;
  - data/alexandria_extra_nests.tsv appends copies of field nests
    (nest_copies.go) where the ground is empty: cmd/tools/extra-nests
    placed each on walkable terrain at least 500 units from every nest,
    copying the nearest ordinary field nest, at the same count.

Copies of level-100 nests stay out while SRO_CAP110_LEVEL100 holds their
sources back. The switch needs SRO_CAP110_MONSTERS on: the copies clone
its nests. Off or unset is native.

===========================================================================
*/
package monster

import (
	_ "embed"
	"fmt"
	"os"
	"strings"
)

// EnvAlexandriaExtraNests turns the denser field on ("on", "1", "true").
const EnvAlexandriaExtraNests = "SRO_ALEXANDRIA_EXTRA_NESTS"

// AlexandriaFieldNestCount is the live cap of every ordinary field nest
// and copy while the switch is on: the owner's pick after an in-game pass
// at 1, 4 and 6 (2026-12-04).
const AlexandriaFieldNestCount = 6

// dungeonRegionBit marks a dungeon region; the field is outdoors.
const dungeonRegionBit = 0x8000

//go:embed data/alexandria_extra_nests.tsv
var alexandriaExtraNestsTSV string

// alexandriaExtraNests is the embedded table, validated at package init.
var alexandriaExtraNests = mustParseNestCopies("alexandria extra nests", alexandriaExtraNestsTSV)

/*
================
AlexandriaExtraNestsEnabled
================
*/
func AlexandriaExtraNestsEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvAlexandriaExtraNests))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
Template.WithAlexandriaExtraNests

The template with the denser field while enabled. It runs right after
AppendCap110; cap110 says whether that layer ran.
================
*/
func (t Template) WithAlexandriaExtraNests(enabled, cap110 bool) (Template, error) {
	if !enabled {
		return t, nil
	}
	if !cap110 {
		return Template{}, fmt.Errorf("%s needs %s on: it copies the cap-110 field nests", EnvAlexandriaExtraNests, EnvCap110Monsters)
	}
	return t.withAlexandriaField(alexandriaExtraNests, Cap110Level100Enabled())
}

/*
================
Template.withAlexandriaField
================
*/
func (t Template) withAlexandriaField(rows []nestCopy, level100 bool) (Template, error) {
	t = t.withFieldNestCount()
	refs := make(map[string]MonsterRef, len(t.Refs))
	for _, ref := range t.Refs {
		refs[ref.Codename] = ref
	}
	heldBack := func(codename string) bool {
		return !level100 && refs[codename].Level == cap110FirstLevel
	}
	return t.withNestCopies(EnvAlexandriaExtraNests, rows, heldBack)
}

/*
================
Template.withFieldNestCount

Raises every ordinary cap-110 field nest to AlexandriaFieldNestCount.
Nest order is kept, so the region and hive indexes stay valid; the
receiver's nest slice is left as it was.
================
*/
func (t Template) withFieldNestCount() Template {
	nests := make([]NestRow, len(t.Nests))
	copy(nests, t.Nests)
	for i := range nests {
		nest := &nests[i]
		ref := t.Refs[nest.RefObjID]
		if nest.RegionID&dungeonRegionBit != 0 || !admitCap110Field(ref, ref.Codename) {
			continue
		}
		if !nest.Respawn || NestIsUnique(*nest, ref) || nest.InstanceLimit() >= AlexandriaFieldNestCount {
			continue
		}
		nest.MaxCount, nest.PolicyPinned = AlexandriaFieldNestCount, true
	}
	t.Nests = nests
	return t
}
