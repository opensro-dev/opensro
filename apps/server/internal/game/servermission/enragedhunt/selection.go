/*
===========================================================================

selection.go - drawing the event's uniques from the STR and INT pools

Port-only, custom. Every slot of an event instance draws its unique on
its own, uniformly from its build's pool: two slots may name the same
species (both waves may raise Tiger Girl), each spawn keeping its own
instance identity (its slot key). Different instances draw
independently too.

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

/*
================
assign

str STR slots drawn from strPool and intl INT slots from intPool, STR
first; false when a build is asked for and its pool is empty. random
draws an index (nil: the pool's first codename).
================
*/
func assign(strPool, intPool []string, str, intl int, random func(int) int) ([]pick, bool) {
	if (str > 0 && len(strPool) == 0) || (intl > 0 && len(intPool) == 0) {
		return nil, false
	}
	out := make([]pick, 0, str+intl)
	for range str {
		out = append(out, pick{Codename: drawn(strPool, random), Build: buildSTR})
	}
	for range intl {
		out = append(out, pick{Codename: drawn(intPool, random), Build: buildINT})
	}
	return out, true
}

/*
================
drawn
================
*/
func drawn(pool []string, random func(int) int) string {
	if random == nil {
		return pool[0]
	}
	return pool[random(len(pool))]
}
