/*
===========================================================================

selection.go - drawing the event's uniques from the STR and INT pools

Port-only, custom. Each wave draws its uniques uniformly from its
builds' pools without repeating one (owner, 2026-12-13: a wave never
fields the same unique twice, STR and INT alike); the next wave draws
again from the whole pools, so it may field a unique the last one did.
Each spawn keeps its own instance identity (its slot key). Different
instances draw independently too.

===========================================================================
*/
package enragedhunt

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
