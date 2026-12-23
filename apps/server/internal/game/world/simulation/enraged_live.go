/*
===========================================================================

enraged_live.go - the living Enraged uniques of every population

Port-only, custom. A small index beside the instances, so a tick that asks
for the few Enraged uniques never walks a whole population. Both spawn paths
(the hunt's and a GM's) mark it; a gone or dead one is forgotten on read.

===========================================================================
*/
package simulation

import (
	"cmp"
	"slices"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
LiveEnraged
================
*/
type LiveEnraged struct {
	DivisionID string
	Instance   monster.Instance
	// Returning: it is walking home, out of its fight.
	Returning bool
}

/*
================
divisionMonsterState.noteEnragedLive

The caller holds the owner's lock. Only the area tick drains this index,
so keep it empty when the shard has no such tick.
================
*/
func (state *divisionMonsterState) noteEnragedLive(actor monster.Instance, scaling *monster.EnragedScaling) {
	if actor.Ref.EnragedOf == 0 || scaling == nil || scaling.DebuffArea == nil {
		return
	}
	if state.enragedLive == nil {
		state.enragedLive = map[uint32]struct{}{}
	}
	state.enragedLive[actor.Gid] = struct{}{}
}

/*
================
MonsterState.LiveEnraged

Every living Enraged unique, by division then gid.
================
*/
func (s *MonsterState) LiveEnraged() []LiveEnraged {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.template.EnragedScaling == nil {
		return nil
	}
	var out []LiveEnraged
	for _, key := range s.populationKeys() {
		out = s.appendLiveEnragedLocked(out, key)
	}
	slices.SortFunc(out, func(a, b LiveEnraged) int {
		return cmp.Or(cmp.Compare(a.DivisionID, b.DivisionID), cmp.Compare(a.Instance.Gid, b.Instance.Gid))
	})
	return out
}

/*
================
MonsterState.appendLiveEnragedLocked

Prune retired spawns as this population contributes its living bosses.
================
*/
func (s *MonsterState) appendLiveEnragedLocked(out []LiveEnraged, key populationKey) []LiveEnraged {
	state := s.populationForLease(key.division, key.lease)
	for gid := range state.enragedLive {
		instance, ok := state.instances.lookup(gid)
		if !ok || instance.CurrentHP == 0 || instance.Ref.EnragedOf == 0 {
			delete(state.enragedLive, gid)
			continue
		}
		out = append(out, LiveEnraged{DivisionID: key.division, Instance: instance, Returning: s.enragedReturningLocked(gid)})
	}
	return out
}
