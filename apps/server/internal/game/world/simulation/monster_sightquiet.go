/*
===========================================================================

monster_sightquiet.go - an aggressive idle monster no target can reach
sleeps through its sight scans

An aggressive idle monster wakes on its acquisition timer every 200 to
250 ms to scan its sight range (monster.TimerIDAcquisition). In a live
cave capture (2026-12-05, #4587) 107 of the 109 scans a tick found the
nearest target more than twice the sight range away: the scan's answer
was already known. After an empty scan the monster's next acquisition
due moves to the first moment a target moving at sightQuietTopSpeed
could stand inside its sight (capped at sightQuietMaxMs), so the leg
does not dispatch it in between.

What keeps it exact: every batch watches its targets (watchSightQuiet).
A target that appears, returns, or moves faster than sightQuietTopSpeed
since the last leg (a teleport, a login, a recall, a speed above the
bound) wakes every quiet monster of the population at once, so a speed
bound set too low only costs wakes, never a missed aggro. Event doors
(damage, help) wake through wakeBehavior, which drops the quiet. A
siege-query monster scans siege objects the watch does not see, so it
never goes quiet.

Port-only, not native: the original scans on every timer fire. The
skipped scans can only come back empty, so no outcome changes; the
first scan after a quiet lands on a fresh timer phase instead of the
one 200-250 ms cycles would have reached (a recorded inference: the
phase is a uniform draw either way).

===========================================================================
*/

package simulation

import (
	"opensro.online/server/internal/game/world/monster"
)

const (
	// sightQuietTopSpeed bounds how fast a target closes in, units per
	// second: four times the run wire speed covers speed buffs and
	// mounts. A faster mover is caught by the watch, not trusted.
	sightQuietTopSpeed = 4 * RunSpeed
	// sightQuietMaxMs caps one quiet, so a monster still looks around
	// at least this often.
	sightQuietMaxMs int64 = 2000
	// sightQuietJumpSlack absorbs tick jitter in the watch's
	// distance-against-time test, in units.
	sightQuietJumpSlack = 20.0
	// msPerSecond converts the speed bound to milliseconds.
	msPerSecond = 1000.0
)

/*
================
sightQuietWatch

Where a target stood at the last leg, and when.
================
*/
type sightQuietWatch struct {
	pose Spawn
	atMs int64
}

/*
================
nearestTargetDistance

The distance from from to the nearest target a sight scan counts:
companions and siege monsters are no players to it. False when there
is none.
================
*/
func nearestTargetDistance(from monster.Pose, players []playerPose) (float64, bool) {
	nearest, found := 0.0, false
	for _, player := range players {
		if player.OwnerGid != 0 || player.SiegeMonster {
			continue
		}
		distance := float64(acquisitionDistance(from, player.Pose))
		if !found || distance < nearest {
			nearest, found = distance, true
		}
	}
	return nearest, found
}

/*
================
sightQuietUntil

When an empty scan from from may next run: now plus the time the
nearest target needs at sightQuietTopSpeed to reach sightRange, capped
at sightQuietMaxMs. Zero when a target could already be in sight by the
next tick, which keeps the native cadence.
================
*/
func sightQuietUntil(from monster.Pose, players []playerPose, sightRange float64, now int64) int64 {
	quietMs := sightQuietMaxMs
	if nearest, found := nearestTargetDistance(from, players); found {
		gap := nearest - sightRange
		if gap <= 0 {
			return 0
		}
		if ms := int64(gap / sightQuietTopSpeed * msPerSecond); ms < quietMs {
			quietMs = ms
		}
	}
	if quietMs <= 0 {
		return 0
	}
	return now + quietMs
}

/*
================
MonsterState.noteSightQuiet

Records that gid's acquisition scans may sleep until until.
================
*/
func (s *MonsterState) noteSightQuiet(division string, gid uint32, until int64) {
	if until == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	if state == nil {
		return
	}
	if state.sightQuiet == nil {
		state.sightQuiet = make(map[uint32]int64)
	}
	state.sightQuiet[gid] = until
}

/*
================
divisionMonsterState.sightQuietDue

due, pushed to gid's quiet when one is held. An expired quiet is
dropped.
================
*/
func (state *divisionMonsterState) sightQuietDue(gid uint32, due, now int64) int64 {
	until, ok := state.sightQuiet[gid]
	if !ok {
		return due
	}
	if until <= now {
		delete(state.sightQuiet, gid)
		return due
	}
	if until > due {
		return until
	}
	return due
}

/*
================
MonsterState.watchSightQuiet

Compares one batch's targets with where they stood at the last leg. A
target that is new, or moved faster than sightQuietTopSpeed allows,
wakes every quiet monster of the population; then the watch records
this leg's poses. A target that left drops out of the record, so its
return counts as new.
================
*/
func (s *MonsterState) watchSightQuiet(key populationKey, players []playerPose, now int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(key.division, key.lease)
	if state == nil {
		return
	}
	if len(state.sightQuiet) > 0 && state.sightQuietJumped(players, now) {
		for gid := range state.sightQuiet {
			state.behavior.set(gid, 0)
		}
		clear(state.sightQuiet)
	}
	next := state.sightQuietSpare
	clear(next)
	if next == nil {
		next = make(map[uint32]sightQuietWatch, len(players))
	}
	for _, player := range players {
		next[player.Gid] = sightQuietWatch{pose: player.Pose, atMs: now}
	}
	state.sightQuietSpare, state.sightQuietSeen = state.sightQuietSeen, next
}

/*
================
divisionMonsterState.sightQuietJumped

Whether any target is new to the watch or covered more ground since
its last pose than sightQuietTopSpeed allows.
================
*/
func (state *divisionMonsterState) sightQuietJumped(players []playerPose, now int64) bool {
	for _, player := range players {
		last, ok := state.sightQuietSeen[player.Gid]
		if !ok {
			return true
		}
		reach := sightQuietTopSpeed*float64(now-last.atMs)/msPerSecond + sightQuietJumpSlack
		if float64(acquisitionDistance(spawnToPose(last.pose), player.Pose)) > reach {
			return true
		}
	}
	return false
}
