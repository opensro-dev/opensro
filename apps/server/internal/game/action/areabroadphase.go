/*
===========================================================================

areabroadphase.go - the players an area strike can reach, without walking them all

The reference server judges an area only over the objects its world's
cells hold near the centre: its around-target selection asks the world
for the objects within a radius (clamped to 320) and judges only those.
The port walked every present player of the division instead, paying a
presence check, a record lookup, a read door and every companion's
resolution per player before any distance test: 12 ms of a 118 ms tick
at 220 players (#4587, live capture 2026-12-04).

This broad phase asks the live-position plane's index
(simulation/worldstore_interest.go) for the players who can stand within
reach plus areaBroadPhasePad, and the companion sessions for owners whose
companion can; appendAreaPlayer then judges each exactly as the full walk
did. A deployment whose character source offers no lookup by name keeps
the full walk. A monster's area takes its candidates from the same broad
phase (monsterarea.go).

===========================================================================
*/

package action

import (
	"unicode/utf8"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// areaBroadPhasePad widens the broad phase past the strike's reach by
	// more than any body radius an object can wear: the shipped tables'
	// largest is 150 (MOB_SD_SETH, MOB_RM_ROC), and a transformed player
	// wears its form's. A pad too small would drop a player the exact
	// test admits; a larger one costs nothing at 1920-unit regions.
	areaBroadPhasePad = 160.0
	// areaBroadPhaseStack sizes the query's stack scratch: a strike
	// rarely meets more players, and more only spill to the heap.
	areaBroadPhaseStack = 32
)

/*
================
areaReach

Where a broad phase looks: everyone whose own or whose companion's live
position can lie within reach of center at now.
================
*/
type areaReach struct {
	division string
	center   simulation.Spawn
	reach    float64
	now      int64
}

/*
================
areaPresentPlayers

The present players an area at q can strike or whose companions it can:
PopulationPlayers restricted to the broad phase's set.
================
*/
func (rt *Runtime) areaPresentPlayers(q areaQuery) []simulation.PopulationPlayer {
	var characterStack [areaBroadPhaseStack]*enterworld.Character
	near := areaReach{division: q.division, center: q.center, reach: q.reach + areaBroadPhasePad, now: q.now}
	// The caster stands at most centres and appendAreaPlayer refuses its
	// object ID: drop it before its presence and position are read.
	characters, indexed := rt.appendCharactersNear(characterStack[:0], near, enterworld.ObjectIDForCharacter(q.caster))
	if !indexed {
		return rt.combatPopulation(q.division, q.now)
	}
	return rt.populationPlayersOf(q.division, q.now, characters, true)
}

/*
================
appendCharactersNear

Append to dst the characters of the broad phase's set, each once and in no
order, without the one whose object ID is skip. False asks the caller for
its full walk: no index answers for this deployment or this name.
================
*/
func (rt *Runtime) appendCharactersNear(dst []*enterworld.Character, near areaReach, skip uint32) ([]*enterworld.Character, bool) {
	lookup, indexed := rt.deps.(domain.CharacterLookup)
	if !indexed || rt.Worlds == nil {
		return nil, false
	}
	var keyStack [areaBroadPhaseStack]string
	keys := rt.Worlds.AppendKeysNear(keyStack[:0], near.division, near.center, near.reach)
	keys = rt.appendCompanionOwnerKeysNear(keys, near)
	for _, key := range keys {
		name := key[len(near.division)+1:]
		character := lookup.CharacterByName(near.division, name)
		if character == nil && !isASCII(name) {
			// A folded non-ASCII key may not name its record (namekey.Lower
			// lower-cases, the store folds to the least case of each rune):
			// the strike keeps the full walk rather than miss that player.
			return nil, false
		}
		if character == nil || enterworld.ObjectIDForCharacter(character) == skip {
			continue
		}
		if !holdsCharacter(dst, character) {
			dst = append(dst, character)
		}
	}
	return dst, true
}

/*
================
isASCII

Whether name is plain ASCII, where namekey's lower case and the store's
fold agree.
================
*/
func isASCII(name string) bool {
	for i := 0; i < len(name); i++ {
		if name[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

/*
================
appendCompanionOwnerKeysNear

The owners, as world keys, of the division's companions whose own pose
lies within reach of the centre. A companion without its own pose
stands where its owner does (companionLiveSpawn), so the index already
holds its owner. CanReach drops the many far companions before their pose
is worked out.
================
*/
func (rt *Runtime) appendCompanionOwnerKeysNear(keys []string, near areaReach) []string {
	rt.petMu.Lock()
	defer rt.petMu.Unlock()
	for owner, state := range rt.petSessions {
		if owner.division != near.division || state == nil || !state.mover.CanReach(owner.gid, near.center, near.reach) {
			continue
		}
		pose, ok := state.mover.Pose(owner.gid, near.now)
		if !ok || !worldgeom.SamePlane(pose.RegionID, near.center.RegionID) || areaDistance(near.center, pose) > near.reach {
			continue
		}
		keys = append(keys, simulation.WorldKey(near.division, owner.name))
	}
	return keys
}

/*
================
holdsCharacter
================
*/
func holdsCharacter(characters []*enterworld.Character, character *enterworld.Character) bool {
	for _, held := range characters {
		if held == character {
			return true
		}
	}
	return false
}
