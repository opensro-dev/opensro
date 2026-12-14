/*
===========================================================================

present_characters.go - the characters a presence walk needs to visit

The reward roster, the population count, party pickup and concealment each
keep the characters in the world now (RewardActorPresent). They used to walk
the division's whole stored roster, every character ever created, and ask
presence of each: on every credited hit, for the reward roster. The
2026-12-13 live capture showed that walk at ~0.9 ms/tick with 57 players
online, and it grows with the registered roster, not the online one (#4587).

presentCandidates starts from the bound sessions instead (PresentNames). It
only narrows what the walk visits: every caller still applies its own
checks (deletion, RewardActorPresent) inside its read door, so the set it
keeps is exactly the set it kept before, and the candidates come in
character ID order, the stored roster's order. Without the hook (tests,
tools) it is the stored roster, as before.

===========================================================================
*/

package action

import (
	"cmp"
	"slices"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
presentCandidates

The characters bound to a world-ready session in the division, in character
ID order (the ID never changes, so ordering reads no guarded field). A
superset of what RewardActorPresent admits: the caller filters as before.
================
*/
func (rt *Runtime) presentCandidates(division string) []*enterworld.Character {
	if rt.PresentNames == nil {
		return rt.deps.CharactersForDivision(division)
	}
	names := rt.PresentNames(division)
	out := make([]*enterworld.Character, 0, len(names))
	for _, name := range names {
		c := rt.findCharacter(division, name)
		if c == nil || slices.Contains(out, c) {
			continue
		}
		out = append(out, c)
	}
	slices.SortFunc(out, func(a, b *enterworld.Character) int { return cmp.Compare(a.ID, b.ID) })
	return out
}

/*
================
buffFieldRoster

Public buff fields can reach every online player and sessionless
server actors. Resolve movement only for those candidates. The field
still checks presence at admission and sorts by object ID itself.
Party-only fields already reject outsiders before reading movement.
================
*/
func (rt *Runtime) buffFieldRoster(division string, selector uint32) []*enterworld.Character {
	all := rt.deps.CharactersForDivision(division)
	if rt.PresentNames == nil || rt.RewardActorPresent == nil || selector&enterworld.SelectCharacter == 0 {
		return all
	}
	out := rt.presentCandidates(division)
	for _, c := range all {
		if c != nil && c.RuntimeOnly && !slices.Contains(out, c) {
			out = append(out, c)
		}
	}
	return out
}
