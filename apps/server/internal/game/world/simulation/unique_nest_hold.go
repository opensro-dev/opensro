/*
===========================================================================

unique_nest_hold.go - a released unique keeps its nest until it dies

Port-only, custom (SRO_UNIQUE_HOLDS_NEST, off is native). The original
releases a monster's nest command when the monster gets stuck outside
BATTLE or walks across the indoor line, and that release runs the
nest's death path: the nest's live count drops and the hive restarts its
timer while the released monster stays in the world
(monsternest_attachment.go). For an ordinary nest that only means one
extra monster. For a unique it means a second copy of the same unique
when the timer runs out, and players hunted both (Isyutaru killed twice
in five minutes on 2026-12-10, Anubis standing twice since the restart).

With the switch on, a released unique still leaves its nest in every
other sense (it idles, homes and sleeps as a detached actor), but the
nest's death bookkeeping waits until the unique really dies: Defeat runs
it then, exactly as it would for an attached copy. A removal without a
death (removeInstanceLocked) drops the hold the way it drops an attached
copy's attachment, with no death bookkeeping.

===========================================================================
*/
package simulation

import (
	"os"
	"strings"
)

// EnvUniqueHoldsNest turns the hold on ("on", "1", "true").
const EnvUniqueHoldsNest = "SRO_UNIQUE_HOLDS_NEST"

// noHolder marks a nest no released unique holds. Gids start at
// monster.GidBase, so zero is never a live monster.
const noHolder uint32 = 0

/*
================
UniqueHoldsNestEnabled
================
*/
func UniqueHoldsNestEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvUniqueHoldsNest))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
holdReleasedUnique

Called when gid's nest is released. Reports whether the nest stays held
by the unique, in which case the caller must skip the death bookkeeping.
================
*/
func (s *MonsterState) holdReleasedUnique(state *divisionMonsterState, index int, gid uint32) bool {
	if !UniqueHoldsNestEnabled() || !s.nestUnique(s.template.Nests[index]) {
		return false
	}
	state.nests[index].heldBy = gid
	return true
}

/*
================
heldNestOf

The nest a released unique holds, if any. Only a detached unique can
hold one, so ordinary deaths never walk the nests.
================
*/
func (state *divisionMonsterState) heldNestOf(gid uint32) (int, bool) {
	for index, n := range state.nests {
		if n != nil && n.heldBy == gid {
			return index, true
		}
	}
	return 0, false
}

/*
================
releaseHeldNest

The held unique died: its nest runs the death path it skipped at the
release.
================
*/
func (s *MonsterState) releaseHeldNest(state *divisionMonsterState, gid uint32, nowMs int64) {
	index, held := state.heldNestOf(gid)
	if !held {
		return
	}
	state.nests[index].heldBy = noHolder
	s.nestDeath(state, index, nowMs)
}

/*
================
dropHeldNest

The held unique left the world without dying: the hold goes, the death
bookkeeping does not run (removeInstanceLocked).
================
*/
func (state *divisionMonsterState) dropHeldNest(gid uint32) {
	if index, held := state.heldNestOf(gid); held {
		state.nests[index].heldBy = noHolder
	}
}
