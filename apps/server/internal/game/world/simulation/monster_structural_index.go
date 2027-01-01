/*
===========================================================================

monster_structural_index.go - which of a population's actors are
fortress structures or siege flags

The siege lanes ask a fortress world for its structures and flags every
tick (the appearance lane, the pulses, the auras). Answering by walking
the whole population - every hot row and every sleeping one rebuilt
from the archive - to keep the handful that are structures cost
0.26 ms of every tick with no war running (#4587). The storage keeps
their gids instead: a row is noted as it is written (set, the only way
in) and forgotten as it is removed (remove, the only way out); a freeze
or a wake moves a row between tiers without changing what it is.

===========================================================================
*/

package simulation

import (
	"slices"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
structuralRef

Whether a reference makes its actor one the siege lanes ask for.
================
*/
func structuralRef(ref monster.MonsterRef) bool {
	return ref.Structure || monster.SiegeFlag(ref)
}

/*
================
noteStructural

Notes gid as structural, keeping the list in ascending gid order. set is
the only way in and a structure is written rarely, so the insert keeps
the order structuralRows reads (#4587).
================
*/
func (s *monsterStorage) noteStructural(gid uint32, ref monster.MonsterRef) {
	if !structuralRef(ref) {
		return
	}
	at, found := slices.BinarySearch(s.structural, gid)
	if found {
		return
	}
	s.structural = slices.Insert(s.structural, at, gid)
}

/*
================
forgetStructural

remove is the only way out: the gid leaves the structural list if it was
on it.
================
*/
func (s *monsterStorage) forgetStructural(gid uint32) {
	at, found := slices.BinarySearch(s.structural, gid)
	if !found {
		return
	}
	s.structural = slices.Delete(s.structural, at, at+1)
}

/*
================
structuralRows

The structural actors whose reference keep admits, in gid order,
read from either tier without waking them.
================
*/
func (s *monsterStorage) structuralRows(keep func(monster.MonsterRef) bool) []monster.Instance {
	return s.appendStructuralRows(nil, keep)
}

/*
================
appendStructuralRows

structuralRows into a list the caller owns.
================
*/
func (s *monsterStorage) appendStructuralRows(dst []monster.Instance, keep func(monster.MonsterRef) bool) []monster.Instance {
	dst = slices.Grow(dst, len(s.structural))
	for _, gid := range s.structural {
		row, ok := s.lookup(gid)
		if ok && keep(row.Ref) {
			dst = append(dst, row)
		}
	}
	return dst
}
