/*
===========================================================================

unique_nests.go - which population nests spawn a unique

The one owner of the unique rules. Every caller asks one of the two
below; nothing re-derives either from the textdata on its own.

A unique's rarity grade (the low nibble of Instance.Rarity) is 3 or 8.
Grade 3 is every field unique; the later data authors a few named
bosses at grade 8 (the Ch'in Tomb's Tomb General and Snake General
families, Black Snake, Apis, Osiris). The two grades share one rule
and part ways on another:

  - RarityIsUnique (3 or 8): the monster is a boss. The unique drop
    prepass, the pet exclusions, the GM spawn grade, dormancy and
    archive protection and the unique respawn windows ask it.
  - RarityAnnounces (3 only): the shard is told of the monster. The
    v1.188 server's spawn and kill notice builders each read the
    monster's grade nibble and build nothing unless it is exactly 3, so
    a grade-8 boss spawns and dies unannounced. The port's notices,
    unique kill record, unique tracker and damage rank follow the same
    rule (#4921: #4235 was a false report, and #4252 had widened them
    to grade 8).

===========================================================================
*/
package monster

// uniqueRarityMask isolates the grade of a rarity byte; the high nibble
// is the party-monster flag, not part of the grade.
const uniqueRarityMask = 15

// The grades that name a unique: the announced field grade and the
// later data's unannounced boss grade.
const (
	uniqueGrade     = 3
	uniqueGradeLate = 8
)

/*
================
RarityIsUnique

Whether a rarity byte names a unique: its grade is 3 or 8.
================
*/
func RarityIsUnique(rarity uint8) bool {
	grade := rarity & uniqueRarityMask
	return grade == uniqueGrade || grade == uniqueGradeLate
}

/*
================
RarityAnnounces

Whether a rarity byte names a unique the shard is told of: grade 3
only, the v1.188 notice builders' rule (see the header).
================
*/
func RarityAnnounces(rarity uint8) bool {
	return rarity&uniqueRarityMask == uniqueGrade
}

/*
================
nestRarity

The rarity a nest spawns at: the nest's override, else the reference's
monster type, as Instance.Rarity reads it.
================
*/
func nestRarity(nest NestRow, ref MonsterRef) uint8 {
	if nest.HasRarityOverride {
		return nest.RarityOverride
	}
	return ref.MonsterType
}

/*
================
NestIsUnique

A nest spawns a unique when its rarity names one (RarityIsUnique).
================
*/
func NestIsUnique(nest NestRow, ref MonsterRef) bool {
	return RarityIsUnique(nestRarity(nest, ref))
}

/*
================
NestAnnounces

A nest spawns an announced unique when its rarity is grade 3
(RarityAnnounces).
================
*/
func NestAnnounces(nest NestRow, ref MonsterRef) bool {
	return RarityAnnounces(nestRarity(nest, ref))
}

/*
================
UniqueNests

Every nest of the template whose reference spawns a unique, in template
order. A unique with several nests keeps them all: each is a candidate.
================
*/
func (t Template) UniqueNests() []NestRow {
	var nests []NestRow
	for _, nest := range t.Nests {
		ref, ok := t.Refs[nest.RefObjID]
		if ok && NestIsUnique(nest, ref) {
			nests = append(nests, nest)
		}
	}
	return nests
}
