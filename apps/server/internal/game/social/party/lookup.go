/*
===========================================================================

lookup.go - the character behind a party member's gid or name

Every answer is a copy taken under the authority read door: the party
lane never holds a live record.

===========================================================================
*/

package party

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

/*
==================
findCharacterByGid

findCharacterByGid resolves an invite target's world gid back onto the
division character record: the 0x70D5/0x751A char-refs are the SAME
100000+ID band enterworld.ObjectIDForCharacter latches at enter-world
(there is no second id space to translate through).
==================
*/
func findCharacterByGid(deps Dependencies, divisionID string, gid uint32) *enterworld.Character {
	for _, candidate := range deps.CharactersForDivision(divisionID) {
		if candidate != nil && enterworld.ObjectIDForCharacter(candidate) == gid {
			return characterSnapshot(deps, divisionID, candidate)
		}
	}
	if gid > domain.PlayerGIDBase {
		if lookup, ok := deps.(domain.CharacterLookup); ok {
			if candidate := lookup.CharacterByID(divisionID, int64(gid-domain.PlayerGIDBase)); candidate != nil && enterworld.ObjectIDForCharacter(candidate) == gid {
				return characterSnapshot(deps, divisionID, candidate)
			}
		}
	}
	return nil
}

/*
==================
findCharacterByName

findCharacterByName resolves a division character record by name,
case-insensitively (registry member names come from the store, but
the fold stays defensive like the community lane's). The name index folds
the same way and answers first: the member update pass asks for every
member of every party each second, and walked every stored character for
each (#4587).
==================
*/
func findCharacterByName(deps Dependencies, divisionID, name string) *enterworld.Character {
	return characterSnapshot(deps, divisionID, liveCharacterByName(deps, divisionID, name))
}

/*
==================
liveCharacterByName

The live record behind a name; its fields need the read door.
==================
*/
func liveCharacterByName(deps Dependencies, divisionID, name string) *enterworld.Character {
	if lookup, ok := deps.(domain.CharacterLookup); ok {
		return lookup.CharacterByName(divisionID, name)
	}
	for _, candidate := range deps.CharactersForDivision(divisionID) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
==================
findMemberByName

findCharacterByName for memberRowFor alone, without the plain bag rows
(domain SnapshotCast). A row reads the worn suit, the stats behind the
gauges, the masteries and the place; the update pass copied the whole bag
of every party member each second for it.
==================
*/
func findMemberByName(deps Dependencies, divisionID, name string) *enterworld.Character {
	live := liveCharacterByName(deps, divisionID, name)
	if live == nil {
		return nil
	}
	var member *enterworld.Character
	deps.Read(divisionID, func() { member = live.SnapshotCast() })
	return member
}

/*
==================
characterSnapshot

characterSnapshot copies mutable character state while the authority read
door is held. Party state is session-scoped, but its roster projections and
eligibility decisions still must not retain live store records.
==================
*/
func characterSnapshot(
	deps Dependencies,
	divisionID string,
	character *enterworld.Character,
) *enterworld.Character {
	if deps == nil || character == nil {
		return nil
	}
	var snapshot *enterworld.Character
	deps.Read(divisionID, func() {
		snapshot = character.Snapshot()
	})
	return snapshot
}
