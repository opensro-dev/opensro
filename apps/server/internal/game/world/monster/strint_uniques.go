/*
===========================================================================

strint_uniques.go - STR and INT counterparts of the uniques

Port-only, not native. SRO_STR_INT_UNIQUES is off by default. Private
shards split a field unique into build-locked copies so a physical party
and a magical party can each hunt it; the original client and server have
no such split, so the whole feature ships behind one switch and every rule
below is tuning, not retail behaviour.

A variant is an ordinary unique reference cloned from its base: the same
model, level, hit points, country, unique grade and combat tail, with a
distinct RefObjID, codename and name. Loot parity is therefore a property
of the clone, not a second table: the unique reward prepass and the four
SRO_UNIQUE_* switches read the reference's grade, level and country, so a
variant pays exactly what its base pays.

The setting picks where the copies appear. "events" loads them as
references only: the field keeps its native uniques, and a game master or an
event spawns the normal, the STR or the INT build by its reference. "pairs" loads the
same references, and each field spawn is then one of two: the normal unique,
or its STR and INT copy on two distant spawn points
(simulation/unique_pairs.go), told as one appearance and as the copy's own
kill. "on" gives the field uniques' copies the field
for good, as follows. The bosses of strIntEventBases have copies for events
only, whatever the setting.

The three builds live at the same time on the species' own spawn points,
each in a hive of its own. A species keeps every anchor, its hive limit
and its respawn timer, so all three can be up at once - three unique
encounters per species per timer instead of one. The population lets only
one live unique hold a spawn point at a time: a spawn draws among the
points no other copy stands on, so the copies never share ground without
taking an anchor away from anyone. The timer is untouched: whatever the
shard's respawn rule draws for the species, each build draws for itself.

The variant carries its own name ("Tiger Girl (STR)"), so the 0x3058
announcement takes the client's generic UNIC wording and prints the killer
(unique-notices.ts). It must never reuse one of the five name keys that
client hardcodes, or the notice would print the base name instead.

===========================================================================
*/
package monster

import (
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
)

// EnvStrIntUniques is the owner switch for the build-locked unique copies.
const EnvStrIntUniques = "SRO_STR_INT_UNIQUES"

// Where the build-locked copies appear. The zero value is the native
// population: no copy exists.
const (
	StrIntOff StrIntUniques = iota
	// StrIntEvents: the copies are references an event or a game master
	// spawns; no spawn point holds one.
	StrIntEvents
	// StrIntField: the copies also respawn on their species' points.
	StrIntField
	// StrIntPairs: the references of StrIntEvents, and a field unique's
	// spawn is sometimes its two copies instead of the normal one.
	StrIntPairs
)

// strIntRefBase is the first synthetic reference id. It sits above the
// training-dummy band (5000100+level, levels 1..140) and below nothing the
// shipped or optional populations allocate, so a collision can only mean a
// future feature took the band deliberately.
const strIntRefBase uint32 = 5001000

// strIntBuilds is how many builds share one species' anchors: the base and
// its two copies.
const strIntBuilds = 3

// The build a reference admits. The zero value is the native rule: any
// attacker may damage the unique.
const (
	UniqueBuildAny UniqueBuild = iota
	UniqueBuildSTR
	UniqueBuildINT
)

/*
================
StrIntUniques

Where the build-locked copies of the field uniques appear.
================
*/
type StrIntUniques uint8

/*
================
UniqueBuild

The permanent allocation a build-locked unique variant admits.
================
*/
type UniqueBuild uint8

/*
================
UniqueBuild.Label

"STR", "INT", or "" for the native rule.
================
*/
func (build UniqueBuild) Label() string {
	switch build {
	case UniqueBuildSTR:
		return "STR"
	case UniqueBuildINT:
		return "INT"
	}
	return ""
}

// strIntUniqueBases are the uniques that gain STR and INT copies, in the
// order their variants take reference ids. Every entry is a field unique
// whose whole lifecycle is a respawning outdoor nest; dungeon, tomb, Roc
// and summon-scroll rows keep their own schedules and are deliberately not
// split here.
var strIntUniqueBases = []string{
	"MOB_CH_TIGERWOMAN",
	"MOB_EU_KERBEROS",
	"MOB_AM_IVY",
	"MOB_OA_URUCHI",
	"MOB_KK_ISYUTARU",
	"MOB_TK_BONELORD",
	"MOB_RM_TAHOMET",
}

// strIntEventBases are the bosses whose copies only an event or a game
// master spawns: their own places run on schedules and chains a copy has no
// part in. They take the reference ids after the field uniques', in this
// order: append only, the client's model table names the same ids
// (strIntUniqueModels, presentation-catalog.ts).
var strIntEventBases = []string{
	// The temple bosses, each in its lowest form.
	"MOB_GOD_TOGUI_TOGUIELDER_A1",
	"MOB_GOD_FLAME_COWKING_A1",
	"MOB_GOD_GHOST_UNDINE_A1",
	// The Qin-Shi Tomb.
	"MOB_TQ_SOUTHGUARDIAN",
	"MOB_TQ_NORTHGUARDIAN",
	"MOB_TQ_WESTGUARDIAN",
	"MOB_TQ_EASTGUARDIAN",
	"MOB_TQ_FLAMEMASTER",
	"MOB_TQ_WHITESNAKE",
	// The Egyptian bosses.
	"MOB_SD_SELKIS",
	"MOB_SD_NEITH",
	"MOB_SD_ANUBIS",
	"MOB_SD_ISIS",
	"MOB_SD_SETH",
	// The Jupiter Temple and Kidemonas.
	"MOB_JUPITER_YUNO",
	"MOB_ARABIA_KIDEMONAS",
	"MOB_JUPITER_BABILION",
	"MOB_JUPITER_JUPITER",
	"MOB_JUPITER_BAAL",
	// Arabia.
	"MOB_ARABIA_KARKADANN",
	"MOB_ARABIA_MUSTAFA",
	"MOB_ARABIA_MAD_GENERAL",
}

// strIntVariant is one copy of a base unique: its codename and name suffix,
// and the allocation it admits.
type strIntVariant struct {
	suffix string
	name   string
	build  UniqueBuild
}

// The two copies, in reference-id order. The base keeps its own.
var strIntVariants = []strIntVariant{
	{suffix: "_STR", name: "STR", build: UniqueBuildSTR},
	{suffix: "_INT", name: "INT", build: UniqueBuildINT},
}

/*
================
StrIntUniquesFromEnv

"events" loads the copies for events only; "pairs" also lets a field spawn be
the two copies; "on", "1" or "true" gives them the field for good. Anything else leaves the native population exactly as the
data shipped it.
================
*/
func StrIntUniquesFromEnv() StrIntUniques {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvStrIntUniques))) {
	case "events":
		return StrIntEvents
	case "pairs":
		return StrIntPairs
	case "1", "on", "true":
		return StrIntField
	}
	return StrIntOff
}

/*
================
AppendStrIntUniques

Adds the build-locked copies and, for the field, joins them to the base's
spawn points. Off is a no-op. Otherwise it fails before startup when a base unique or one of its nests
is missing: a partial roster would publish notices for a unique nobody can
find, which is worse than refusing to boot. An event boss belongs to an
area with a switch of its own: one that is not installed gets no copies,
and its reference ids stay reserved so the next boss keeps its own.

In the field every build keeps the whole anchor list in a hive of its own, so all three
can be up at the same time. The shared points are marked (NestRow.
UniqueShare) and the population lets only one live unique hold a point at a
time: a spawn takes a point no other copy stands on, which keeps the copies
off each other's ground without taking any anchor away from the base.
================
*/
func AppendStrIntUniques(template Template, where StrIntUniques) (Template, error) {
	if where == StrIntOff {
		return template, nil
	}
	refs := maps.Clone(template.Refs)
	if refs == nil {
		refs = make(map[uint32]MonsterRef, len(template.Refs))
	}
	ids := make(map[string][strIntBuilds - 1]uint32, len(strIntUniqueBases))
	for index, codename := range strIntUniqueBases {
		baseID, ok := refIDByCodename(template.Refs, codename)
		if !ok {
			return Template{}, fmt.Errorf("%s: unique %s is not in the installed template", EnvStrIntUniques, codename)
		}
		if len(nestsOfRef(template.Nests, baseID)) == 0 {
			return Template{}, fmt.Errorf("%s: unique %s has no nest to copy", EnvStrIntUniques, codename)
		}
		variantIDs, err := addStrIntCopies(refs, template.Refs[baseID], index)
		if err != nil {
			return Template{}, err
		}
		ids[codename] = variantIDs
	}
	for index, codename := range strIntEventBases {
		baseID, ok := refIDByCodename(template.Refs, codename)
		if !ok {
			continue
		}
		if _, err := addStrIntCopies(refs, template.Refs[baseID], len(strIntUniqueBases)+index); err != nil {
			return Template{}, err
		}
	}

	nests := template.Nests
	if where == StrIntField {
		nests = strIntFieldNests(template, ids)
	}
	result := TemplateFromParts(refs, nests).withTempleEntry(template)
	result.EvidenceMatches = template.EvidenceMatches
	result.SummonRefs = append([]uint32(nil), template.SummonRefs...)
	return result, nil
}

/*
================
FieldUniquePairs

Each field unique's STR and INT copy by the base's reference id, and nothing
unless where is StrIntPairs. The template holds the copies
(AppendStrIntUniques).
================
*/
func FieldUniquePairs(template Template, where StrIntUniques) map[uint32][strIntBuilds - 1]uint32 {
	if where != StrIntPairs {
		return nil
	}
	pairs := make(map[uint32][strIntBuilds - 1]uint32, len(strIntUniqueBases))
	for place, codename := range strIntUniqueBases {
		if baseID, ok := refIDByCodename(template.Refs, codename); ok {
			first := strIntRefBase + uint32(place*len(strIntVariants))
			pairs[baseID] = [strIntBuilds - 1]uint32{first, first + 1}
		}
	}
	return pairs
}

/*
================
addStrIntCopies

Adds base's STR and INT copy to refs under the ids of its place in the
roster, the field uniques first, and returns them in strIntVariants order.
================
*/
func addStrIntCopies(refs map[uint32]MonsterRef, base MonsterRef, place int) ([strIntBuilds - 1]uint32, error) {
	var ids [strIntBuilds - 1]uint32
	for index, variant := range strIntVariants {
		id := strIntRefBase + uint32(place*len(strIntVariants)+index)
		if existing, exists := refs[id]; exists {
			return ids, fmt.Errorf("%s: reference %d is already %s", EnvStrIntUniques, id, existing.Codename)
		}
		refs[id] = strIntRef(base, id, variant)
		ids[index] = id
	}
	return ids, nil
}

/*
================
strIntFieldNests

The template's nests with the copies on their species' own spawn points; ids
holds each species' copies in strIntVariants order.
================
*/
func strIntFieldNests(template Template, ids map[string][strIntBuilds - 1]uint32) []NestRow {
	nests := make([]NestRow, 0, len(template.Nests))
	for _, nest := range template.Nests {
		slot, shared := strIntSlotOf(template.Refs, nest.RefObjID)
		if !shared {
			nests = append(nests, nest)
			continue
		}
		// The base keeps every anchor; marking it makes the base take part in
		// the point exclusion as well, so a copy never stands on its ground.
		nest.UniqueShare = slot
		nests = append(nests, nest)
		for index, variant := range strIntVariants {
			clone := nest
			clone.RefObjID = ids[slot][index]
			// A hive of its own over the same anchors: each build keeps the
			// species' one-live-unique rule without sharing its slot.
			clone.HiveKey = nest.HiveKey + ":" + variant.suffix
			nests = append(nests, clone)
		}
	}
	return nests
}

/*
================
strIntRef

The cloned reference. Everything the reward path and the client read stays
the base's, so a variant is the same monster under another identity; only
the identity, the display name and the build lock differ.
================
*/
func strIntRef(base MonsterRef, id uint32, variant strIntVariant) MonsterRef {
	ref := base
	ref.RefObjID = id
	ref.Codename = base.Codename + variant.suffix
	// A name key of its own keeps the notice off the client's five
	// hardcoded lines; the value never has to exist in the text table,
	// because the client reads the row's explicit name. The parenthesised
	// tag avoids the double bracket the generic notice would print around a
	// bracketed name ("[Tiger Girl [STR]]has appeared.").
	ref.NameStrID = base.NameStrID + variant.suffix
	ref.Name = base.DisplayName() + " (" + variant.name + ")"
	ref.VariantOf = base.Codename
	ref.UniqueBuild = variant.build
	return ref
}

/*
================
StrIntBaseCodename

The base unique a build-locked copy was cloned from, and whether the codename
is one of the roster's copies at all. The suffix knowledge stays here so a
reward rule keyed by the shipped species reaches a copy by its own name: a
suffix from strIntVariants over a shipped base in either roster. An
_L2/_L3 row, a _CLON row and every other codename resolve to nothing.
================
*/
func StrIntBaseCodename(codename string) (string, bool) {
	for _, variant := range strIntVariants {
		base, found := strings.CutSuffix(codename, variant.suffix)
		if found && (slices.Contains(strIntUniqueBases, base) || slices.Contains(strIntEventBases, base)) {
			return base, true
		}
	}
	return "", false
}

/*
================
strIntSlotOf

The species a reference belongs to: its own codename when it is one of the
roster's shipped uniques, and empty for everything else.
================
*/
func strIntSlotOf(refs map[uint32]MonsterRef, id uint32) (string, bool) {
	ref, ok := refs[id]
	if !ok {
		return "", false
	}
	for _, codename := range strIntUniqueBases {
		if ref.Codename == codename {
			return codename, true
		}
	}
	return "", false
}

/*
================
refIDByCodename
================
*/
func refIDByCodename(refs map[uint32]MonsterRef, codename string) (uint32, bool) {
	for id, ref := range refs {
		if ref.Codename == codename {
			return id, true
		}
	}
	return 0, false
}

/*
================
nestsOfRef
================
*/
func nestsOfRef(nests []NestRow, refID uint32) []NestRow {
	var out []NestRow
	for _, nest := range nests {
		if nest.RefObjID == refID {
			out = append(out, nest)
		}
	}
	return out
}
