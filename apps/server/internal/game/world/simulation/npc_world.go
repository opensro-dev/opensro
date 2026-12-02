/*
===========================================================================

npc_world.go - one world instance's own NPCs, asked for once a tick

The static roster stands in every world. Beside it a world instance may
hold NPCs of its own (Ticker.WorldNpcs: a quest gate, a Battle Arena
flag, the static NPCs of one world definition). The scope pass runs over
the two lists apart, each with its own scratch, and the roster is never
copied.

It used to be: the two were joined into a new slice for every session on
every tick. With one quest gate standing in the field world that was
half of the live server's allocation (11 GB a minute at 205 sessions,
2026-12-02), and a joined slice is a new roster identity on every call,
which the scope pass reads as "the roster changed": no roster index is
reused and no settled viewer is skipped.

A world's list is asked for once per tick, by the first of its sessions
the tick reaches, and it keeps its slice identity from tick to tick
while its content is unchanged, so a settled viewer skips this pass too.
One division's legs run in order on one worker, so the lists live in the
division's tick state without a lock.

===========================================================================
*/

package simulation

import (
	"reflect"
	"slices"
)

/*
================
worldNpcList

One world's own NPCs as the tick last read them. tick is the tick that
asked; npcs is nil for a world with none.
================
*/
type worldNpcList struct {
	tick int64
	npcs []NpcDef
}

/*
================
Ticker.worldNpcs

The NPCs standing only in this session's world, the same slice for every
session of that world in this tick. The source is asked once per world
per tick; an answer equal to the last tick's keeps the last tick's
slice, and a different one is adopted as a copy, so the source may reuse
what it returned.
================
*/
func (t *Ticker) worldNpcs(state *divisionTickState, division string, world uint32, tick int64) []NpcDef {
	if t.WorldNpcs == nil {
		return nil
	}
	list := state.worldNpcs[world]
	if list != nil && list.tick == tick {
		return list.npcs
	}
	if list == nil {
		list = &worldNpcList{}
		if state.worldNpcs == nil {
			state.worldNpcs = make(map[uint32]*worldNpcList)
		}
		state.worldNpcs[world] = list
	}
	list.tick = tick
	if fresh := t.WorldNpcs(division, world); !sameNpcs(list.npcs, fresh) {
		list.npcs = slices.Clone(fresh)
	}
	return list.npcs
}

/*
================
sameNpcs

Whether two lists hold the same NPCs in the same order. Every field
counts (a gate's bounds and a row's store groups are compared by value),
so a field added to NpcDef is compared without a change here. It runs
once per world per tick over that world's own NPCs, a handful of rows.
================
*/
func sameNpcs(a, b []NpcDef) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !reflect.DeepEqual(&a[i], &b[i]) {
			return false
		}
	}
	return true
}

/*
================
divisionTickState.dropIdleWorlds

Forgets every world no session of this tick stood in: an instance that
closed must not keep its list, nor its place in the map, for ever.
================
*/
func (state *divisionTickState) dropIdleWorlds(tick int64) {
	for world, list := range state.worldNpcs {
		if list.tick != tick {
			delete(state.worldNpcs, world)
		}
	}
}
