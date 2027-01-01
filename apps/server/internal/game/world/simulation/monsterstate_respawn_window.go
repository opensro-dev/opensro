/*
===========================================================================

monsterstate_respawn_window.go - the shard's respawn delay rules

Port-only, not native, each behind its own switch: the beta unique window
(SRO_BETA_UNIQUE_RESPAWN) and the Ch'in Tomb cave window
(SRO_JANGAN_CAVE_RESPAWN) replace a respawning nest's authored delay.
Off keeps the authored row. Split from monsterstate_lifecycle.go, which
keeps the native nest and hive lifecycle that reads nestDelay.

===========================================================================
*/
package simulation

import (
	"os"
	"strings"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
)

// EnvBetaUniqueRespawn turns the beta unique respawn window on ("on", "1", "true").
// Port-only, not native (owner decision 2026-10-18): the operator backup
// authored 20-36 minute respawn delays on the world uniques; when on, a
// respawning unique nest draws over 45-90 minutes instead. Off or unset keeps
// the authored row.
const (
	EnvBetaUniqueRespawn    = "SRO_BETA_UNIQUE_RESPAWN"
	betaUniqueRespawnMinSec = 45 * 60
	betaUniqueRespawnMaxSec = 90 * 60
)

// EnvJanganCaveRespawn turns the fast Ch'in Tomb respawn window on ("on", "1", "true").
// Port-only, not native (owner decision 2026-11-07, #2719): the cave's authored
// 6-8 second respawn delays keep it feeling empty against Wing Tribe's 1-3
// seconds; when on, a respawning non-unique cave nest draws over 1-3 seconds
// instead. Unique nests keep their own rule (the beta unique window, else
// their authored row). Nests and drops are unchanged. Off or unset keeps the
// authored row.
const (
	EnvJanganCaveRespawn    = "SRO_JANGAN_CAVE_RESPAWN"
	janganCaveRespawnMinSec = 1
	janganCaveRespawnMaxSec = 3
)

/*
================
BetaUniqueRespawnEnabled
================
*/
func BetaUniqueRespawnEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvBetaUniqueRespawn))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
JanganCaveRespawnEnabled
================
*/
func JanganCaveRespawnEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJanganCaveRespawn))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
CaveRespawnWindow

The fast cave respawn window as the operator surfaces read it: the
delay range a respawning non-unique Ch'in Tomb nest draws while the
window is on, and whether it is on. #5162 shipped blind because this
state was on no surface - the boot log announced the tomb door but
never the respawn rule the camp's refill depends on - so the first
investigation could only guess at the deployed state.
================
*/
func CaveRespawnWindow() (minSec, maxSec int, on bool) {
	return janganCaveRespawnMinSec, janganCaveRespawnMaxSec, JanganCaveRespawnEnabled()
}

/*
================
janganCaveRegion

The Ch'in Tomb cave regions: the six tomb floors, 0x8002..0x8007
(32770..32775). Donwhang Stone Cave (0x8001) is a different cave and is not
in the owner's plan.
================
*/
func janganCaveRegion(regionID uint16) bool {
	switch regionID {
	case 32770, 32771, 32772, 32773, 32774, 32775:
		return true
	}
	return false
}

/*
================
MonsterState.nestDelay

Port-only, not native (owner decision 2026-10-18): with
SRO_BETA_UNIQUE_RESPAWN on, a respawning unique nest draws its respawn
delay over 45-90 minutes instead of the operator backup's 20-36 minute
rows. The temple sanctum keepers keep their authored 3-hour row: their
window lasts 90 minutes, and the beta window would let a killed keeper
return before the sanctum closes (port choice, #3787). The Cave of
Discipline's generals keep their 5-10 minutes: the cave closes after 20, so
in the beta window none would return (#7187). Port-only, not
native (owner decision 2026-11-07, #2719): with
SRO_JANGAN_CAVE_RESPAWN on, a respawning non-unique nest in the Ch'in
Tomb cave regions draws over 1-3 seconds instead of its authored row
(ISRO-R's live table: 1-2 seconds on Floors 1-2, 1-160 seconds on
Floors 3-4); a unique nest keeps the beta window above or its authored row.
Off or unset keeps the authored row.
================
*/
func (s *MonsterState) nestDelay(nest monster.NestRow, ratePct float32) (uint32, uint32) {
	minSec, maxSec := nest.RespawnDelayMinSec, nest.RespawnDelayMaxSec
	if s.betaUniqueWindow(nest) {
		minSec, maxSec = betaUniqueRespawnMinSec, betaUniqueRespawnMaxSec
	}
	if s.janganCaveWindow(nest) {
		minSec, maxSec = janganCaveRespawnMinSec, janganCaveRespawnMaxSec
	}
	return monster.NestDelay(minSec, maxSec, ratePct, s.randomWord)
}

/*
================
MonsterState.betaUniqueWindow
================
*/
func (s *MonsterState) betaUniqueWindow(nest monster.NestRow) bool {
	return BetaUniqueRespawnEnabled() && nest.Respawn && s.nestUnique(nest) &&
		!nest.SanctumKeeper && nest.WorldCode != siegedungeon.WorldCodeName
}

/*
================
MonsterState.nestUnique
================
*/
func (s *MonsterState) nestUnique(nest monster.NestRow) bool {
	ref, ok := s.template.Refs[nest.RefObjID]
	return ok && monster.NestIsUnique(nest, ref)
}

/*
================
MonsterState.janganCaveWindow

Port-only, not native (#2719): the nest draws SRO_JANGAN_CAVE_RESPAWN's
1-3 second window. The cave window never outranks the unique rule: a
unique's authored 1800-3600 seconds (the tomb guardians, Flame Master and
White Snake rows) must not collapse to 1-3 seconds when both flags are on,
as the deployment enables them.
================
*/
func (s *MonsterState) janganCaveWindow(nest monster.NestRow) bool {
	return nest.Respawn && janganCaveRegion(nest.RegionID) && JanganCaveRespawnEnabled() && !s.nestUnique(nest)
}

/*
================
MonsterState.tickOrdinaryNest

One timer per nest can starve a party clearing a large camp. Under the
custom cave window only, one more placement is allowed per successful
visit while recovering from deaths below half capacity. Never accelerate
initial fill, overwrite hives, failed placements or unique timers.
================
*/
func (s *MonsterState) tickOrdinaryNest(state *divisionMonsterState, index int, nowMs int64) {
	n := state.nests[index]
	nest := &s.template.Nests[index]
	limit := nest.InstanceLimit()
	if n.openingSlots > 0 {
		if n.enabled && n.live < limit {
			s.attemptOpeningSlots(state, index, nowMs)
		}
		return
	}
	if !n.ordinaryEligible(limit) || !n.elapsed(nowMs) || !s.attemptNestSpawn(state, index, nowMs) {
		return
	}
	if !n.recovering {
		return
	}
	if n.live*2 < limit && s.janganCaveWindow(*nest) {
		s.attemptNestSpawn(state, index, nowMs)
	}
	n.recovering = n.live*2 < limit
}
