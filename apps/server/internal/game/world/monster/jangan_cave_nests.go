/*
===========================================================================

jangan_cave_nests.go - extra nests in the Ch'in Tomb floors' gaps (port-only, not native)

Players find the Jangan cave floors empty between camps: the native tomb
nests (data/qinshi_tomb_nests.tsv, ISRO-R's Tab_RefNest_Back) stand in
clumps, and a walkable gap of 700 to 2,000 units often lies between two
of them, where Roc Mountain's nests stand 60 to 150 units apart.

SRO_JANGAN_CAVE_EXTRA_NESTS on appends data/jangan_cave_extra_nests.tsv:
each row copies one native tomb nest (same monster, tactics, radii,
respawn and champion odds) to an anchor in such a gap, with its own live
cap (nest_copies.go). cmd/tools/extra-nests generated the table from the floors'
walkable meshes: an anchor is a walkable cell centre at least 500 units
from every nest, the copy is the nearest ordinary nest of the floor, and
its cap is half that nest's, at least 3. Off or unset is native.

===========================================================================
*/
package monster

import (
	_ "embed"
	"os"
	"strings"
)

// EnvJanganCaveExtraNests turns the extra tomb nests on ("on", "1", "true").
const EnvJanganCaveExtraNests = "SRO_JANGAN_CAVE_EXTRA_NESTS"

//go:embed data/jangan_cave_extra_nests.tsv
var janganCaveExtraNestsTSV string

// janganCaveExtraNests is the embedded table, validated at package init:
// a bad row is a build defect.
var janganCaveExtraNests = mustParseNestCopies("jangan cave extra nests", janganCaveExtraNestsTSV)

/*
================
JanganCaveExtraNestsEnabled
================
*/
func JanganCaveExtraNestsEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJanganCaveExtraNests))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
Template.WithJanganCaveExtraNests

The template with the embedded copies appended while enabled. It runs
after the Qin-Shi tomb layer (WithQinShiTomb): a copy whose source nest
is missing refuses the boot, since the table was made for that layer.
================
*/
func (t Template) WithJanganCaveExtraNests(enabled bool) (Template, error) {
	if !enabled {
		return t, nil
	}
	return t.withNestCopies(EnvJanganCaveExtraNests, janganCaveExtraNests, nil)
}
