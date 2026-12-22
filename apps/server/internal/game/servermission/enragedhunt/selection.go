/*
===========================================================================

selection.go - drawing the event's uniques from the STR and INT pools

Port-only, custom. Each wave draws its uniques uniformly from its
builds' pools without repeating one (owner, 2026-12-13: a wave never
fields the same unique twice, STR and INT alike); the next wave draws
again from the whole pools, so it may field a unique the last one did.
A schedule (owner, Phase 4) draws the whole event at its start instead:
no unique and no hunting field twice, the builds in turn.
Each spawn keeps its own instance identity (its slot key). Different
instances draw independently too.

===========================================================================
*/
package enragedhunt

import "slices"

/*
================
pick

One slot's unique: the base codename and the build it fights as.
================
*/
type pick struct {
	Codename string
	Build    string
}

// The builds, as the state and the notices write them.
const (
	buildSTR = "STR"
	buildINT = "INT"
)

// waveDraws bounds the redraws of one wave. A wave the pools can fill
// (waveFillable) fills at the first draw when the pools are equal; with
// different pools an STR draw may take a unique the INT slots needed, and
// a redraw settles it.
const waveDraws = 64

/*
================
waveFillable

Whether str STR and intl INT slots can hold distinct uniques: each
build's pool is large enough and both together name enough uniques
(Hall's condition for two groups).
================
*/
func waveFillable(strPool, intPool []string, str, intl int) bool {
	union := map[string]bool{}
	for _, codename := range strPool {
		union[codename] = true
	}
	for _, codename := range intPool {
		union[codename] = true
	}
	return str <= len(strPool) && intl <= len(intPool) && str+intl <= len(union)
}

/*
================
drawWave

One wave's str STR and intl INT slots, STR first, no unique twice; false
when no draw filled them. random draws an index.
================
*/
func drawWave(strPool, intPool []string, str, intl int, random func(int) int) ([]pick, bool) {
	for range waveDraws {
		used := map[string]bool{}
		picks := make([]pick, 0, str+intl)
		picks, ok := drawn(picks, used, strPool, str, buildSTR, random)
		if ok {
			picks, ok = drawn(picks, used, intPool, intl, buildINT, random)
		}
		if ok {
			return picks, true
		}
	}
	return nil, false
}

/*
================
drawn

Appends n picks of build from the pool's codenames not used yet.
================
*/
func drawn(picks []pick, used map[string]bool, pool []string, n int, build string, random func(int) int) ([]pick, bool) {
	free := make([]string, 0, len(pool))
	for _, codename := range pool {
		if !used[codename] {
			free = append(free, codename)
		}
	}
	if len(free) < n {
		return picks, false
	}
	for range n {
		i := random(len(free))
		used[free[i]] = true
		picks = append(picks, pick{Codename: free[i], Build: build})
		free = append(free[:i], free[i+1:]...)
	}
	return picks, true
}

/*
================
drawSchedule

n spawns, STR and INT in turn from the build random(2) picks (0 STR, 1
INT), no unique twice over the event (owner, Phase 4); false when the
pools cannot fill them.
================
*/
func drawSchedule(strPool, intPool []string, n int, random func(int) int) ([]pick, bool) {
	first := random(2)
	str, intl := (n+1)/2, n/2
	if first == 1 {
		str, intl = intl, str
	}
	drawnPicks, ok := drawWave(strPool, intPool, str, intl, random)
	if !ok {
		return nil, false
	}
	strs, ints := drawnPicks[:str], drawnPicks[str:]
	picks := make([]pick, 0, n)
	for i := range n {
		if (i+first)%2 == 0 {
			picks, strs = append(picks, strs[0]), strs[1:]
			continue
		}
		picks, ints = append(picks, ints[0]), ints[1:]
	}
	return picks, true
}

/*
================
drawFields

n distinct fields of the hunting grounds, in a random order; nil without
grounds (the search's own points then).
================
*/
func drawFields(fields []string, n int, random func(int) int) []string {
	if len(fields) == 0 {
		return nil
	}
	free := slices.Clone(fields)
	out := make([]string, 0, n)
	for range min(n, len(free)) {
		i := random(len(free))
		out = append(out, free[i])
		free = append(free[:i], free[i+1:]...)
	}
	return out
}
