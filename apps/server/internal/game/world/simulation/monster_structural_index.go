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
================
*/
func (s *monsterStorage) noteStructural(gid uint32, ref monster.MonsterRef) {
	if !structuralRef(ref) {
		return
	}
	if s.structural == nil {
		s.structural = make(map[uint32]struct{})
	}
	s.structural[gid] = struct{}{}
}

/*
================
structuralRows

The structural actors whose reference keep admits, in gid order,
read from either tier without waking them.
================
*/
func (s *monsterStorage) structuralRows(keep func(monster.MonsterRef) bool) []monster.Instance {
	if len(s.structural) == 0 {
		return nil
	}
	gids := make([]uint32, 0, len(s.structural))
	for gid := range s.structural {
		gids = append(gids, gid)
	}
	slices.Sort(gids)
	var out []monster.Instance
	for _, gid := range gids {
		row, ok := s.lookup(gid)
		if ok && keep(row.Ref) {
			out = append(out, row)
		}
	}
	return out
}
