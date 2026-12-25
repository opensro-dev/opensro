/*
===========================================================================

areacandidates.go - every object an offensive area may strike

The reference server's selectors (the shape dispatcher and its shape
owners) walk every character object around their centre
and keep the ones its target validation admits: living
monsters of the population, and players the caster may attack
(hostilePlayerRefusal). Monsters and players are one candidate list here,
in the port's deterministic order: nearest first for shape 6, otherwise by
object ID, as the monster registry already orders its own.

===========================================================================
*/

package action

import (
	"math"
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The efr select bits an offensive area reads: hostile characters
	// (Mana Drought authors 8 alone) and non-character objects.
	areaSelectHostile = 0x08
	areaSelectObjects = 0x10
)

/*
================
areaVisible

A dungeon area can cover several stacked rooms even after its shape
test. Check sight from the effect origin before spending a target slot.
Outdoor areas keep their existing selection rules.
================
*/
func (rt *Runtime) areaVisible(origin, target simulation.Spawn) bool {
	return !rt.areaNeedsSight(origin) || rt.LineOfSight(origin, simulation.NavOwner{}, target)
}

/*
================
areaNeedsSight
================
*/
func (rt *Runtime) areaNeedsSight(origin simulation.Spawn) bool {
	return rt.LineOfSight != nil && simulation.FeaturesAt(origin.RegionID).AreaSight
}

/*
================
areaQuery

One selection: around center within reach, adding each candidate's body
radius unless nearest (shape 6) asks for bare distances.
================
*/
type areaQuery struct {
	// selects is the efr +0x14 mask (the reference server's around-source selector):
	// 0x08 admits hostile characters, 0x10 non-character objects.
	selects  uint8
	division string
	caster   *enterworld.Character
	skill    enterworld.SkillRow
	lease    instance.Lease
	center   simulation.Spawn
	reach    float64
	nearest  bool
	now      int64
}

/*
================
areaCandidate
================
*/
type areaCandidate struct {
	target   combatTarget
	distance float64
	radius   float64
}

/*
================
areaCandidates

The living monsters and attackable players of the caster's world around
the query's centre, ordered for selection.
================
*/
func (rt *Runtime) areaCandidates(q areaQuery) []areaCandidate {
	var out []areaCandidate
	if rt.Monsters != nil && q.selects&areaSelectObjects != 0 {
		// Job war (jobwar_actor.go): the area selection admits the Behemoth while its switch is on.
		for _, m := range rt.Monsters.AreaCandidatesInPopulation(q.division, q.lease, q.center, q.reach, q.now, q.nearest) {
			// The native selectors run every candidate through the caster's
			// attack-target validation, whose monster branch refuses an
			// own-side job bandit whatever the selection mode: an area never
			// splashes one, primary or not (#2080). A companion's area reads
			// its owner's job state the same way, through the query's caster.
			// A protected body mode (the untouchable Pandora box) refuses
			// every caster, a casterless area too.
			if monsterBodyProtected(m) || q.caster != nil && rt.monsterTargetRefusal(q.division, q.caster, m, q.now) != 0 {
				continue
			}
			// Port-only (SRO_STR_INT_UNIQUES): a copy this caster's build may
			// not damage is no candidate at all, so it never costs a target
			// slot in any area selector.
			if q.caster != nil && uniqueVariantRefused(q.caster, m) {
				continue
			}
			// A flag takes only the basic attack struck at it, never an
			// area's splash - not even an imbued basic attack's
			// (siege_object_attack.go): it costs no target slot.
			if q.caster != nil && monster.SiegeFlag(m.Ref) {
				continue
			}
			mover, ok := rt.Monsters.Mover(q.division, m.Gid)
			if !ok {
				continue
			}
			pose := mover.LivePoseAt(q.now, nil)
			at := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
			instance := m
			out = append(out, areaCandidate{target: combatTarget{gid: m.Gid, monster: &instance, at: at},
				distance: areaDistance(q.center, at), radius: m.BodyRadius()})
		}
	}
	if q.selects&areaSelectHostile != 0 {
		out = rt.appendAreaPlayers(out, q)
	}
	if len(out) < 2 {
		return out
	}
	sort.SliceStable(out, func(i, j int) bool {
		if q.nearest && out[i].distance != out[j].distance {
			return out[i].distance < out[j].distance
		}
		return out[i].target.gid < out[j].target.gid
	})
	return out
}

/*
================
areaPlayerRules

Only these fields of the skill row enter the player read callback.
Capturing the query itself moves the entire skill program to the heap.
================
*/
type areaPlayerRules struct {
	targets         enterworld.SkillTargets
	resurrectionCap uint32
}

/*
================
playerRulesForArea

A zero cap leaves resurrection level unrestricted.
================
*/
func playerRulesForArea(skill *enterworld.SkillRow) areaPlayerRules {
	rules := areaPlayerRules{targets: skill.Targets}
	if skill.Abnormal.AdmitDeadParty {
		rules.resurrectionCap = skill.Abnormal.ResuMaxLevel
	}
	return rules
}

/*
================
areaPlayerRules.refuses

The field-only slice of the attack validation a player fails on the
facts of its own record alone, whatever the party, guild, war, cape and
position answers would be: a building/land row never takes a player, a
dead-body row never takes a living one, a monster-only enemy row never
takes a player, a resurrection row refuses past its level cap, and an
aggression weight of exactly one refuses before every relation is read
(outside a Battle Arena world, whose check reads no weight).
Each is unconditional in the validation's order - the target permission
is asked on every path that admits, and the weight sits ahead of every
admitting relation test - so a player refused here is refused by the
full validation too; the level, PK-state and indirect refusals sit
behind the relation admits and stay outside with the full validation.
Read under the character door: record fields only, no runtime calls,
no locks.
================
*/
func (rules areaPlayerRules) refuses(target *enterworld.Character) bool {
	if rules.targets.Present && !rules.targets.Animal && (rules.targets.Building || rules.targets.Land) {
		return true
	}
	// skillTargetPermission admits a DontCare row before it reads the
	// dead-body and enemy columns, and the columns decode independently,
	// so those two arms refuse only rows without DontCare.
	if rules.targets.DeadBody && !rules.targets.DontCare && enterworld.CharacterAlive(target) {
		return true
	}
	if rules.targets.EnemyM && !rules.targets.EnemyP && !rules.targets.DontCare {
		return true
	}
	if aboveResurrectionCap(rules.resurrectionCap, target) {
		return true
	}
	// A Battle Arena world's check reads no aggression weight
	// (battlearena_attack.go).
	// CTF decides hostility by team before considering PK aggression.
	ctf := instance.ID(domain.CharacterWorldInstance(target)).Definition() == flagWarWorldDefinition
	return !ctf && !battleArenaWorld(target) && areaTargetAggressionRefusal(target)
}

/*
================
areaTargetAggressionRefusal

The refusal the attack validations take from the target's record
alone: aggression weights summing to exactly one. playerAttackRefusal
returns it (0x3009) ahead of every admitting relation test - party is
a refusal itself, and capes, wars, jobs and the caster's own
aggression all admit later - so an area or companion selection may
refuse on it before any copy is detached. The mercenary's
world-enemy query is a different validation: it admits any target
whose aggression map is non-empty (presence, never the weights), so a
weight-one target is its enemy and it must not pre-refuse on this fact.
================
*/
func areaTargetAggressionRefusal(target *enterworld.Character) bool {
	var aggressionWeight uint32
	for _, weight := range target.Aggressions {
		aggressionWeight += weight
	}
	return aggressionWeight == 1
}

/*
================
appendAreaPlayers

Append directly to the monster list so the combined strike has one result buffer.
Present players of the caster's world within reach (plus their body
radius) that the row may strike, and their companions. The broad phase
(areaPresentPlayers) hands over only players who can stand near the
centre, or own a companion that can; every judgment below is the full
walk's, so the admitted set is unchanged (the caller orders it by
distance and object ID).
================
*/
func (rt *Runtime) appendAreaPlayers(out []areaCandidate, q areaQuery) []areaCandidate {
	if q.caster == nil {
		return out
	}
	players := rt.areaPresentPlayers(q)
	if len(players) == 0 {
		return out
	}
	var scratch areaPlayerScratch
	for _, present := range players {
		out = rt.appendAreaPlayer(out, &q, present, &scratch)
	}
	return out
}

/*
================
areaPlayerScratch

The door pass's out-values, reused across the walk: fresh slots per
player would box three variables per head the strike weighs.
================
*/
type areaPlayerScratch struct {
	snapshot *enterworld.Character
	radius   float64
	petGIDs  []uint32
}

/*
================
appendAreaPlayer

Judge one present player and its companions without copying the skill row.
================
*/
func (rt *Runtime) appendAreaPlayer(out []areaCandidate, q *areaQuery, present simulation.PopulationPlayer, scratch *areaPlayerScratch) []areaCandidate {
	world := domain.CharacterWorldInstance(q.caster)
	if present.World != world || present.GID == enterworld.ObjectIDForCharacter(q.caster) ||
		!worldgeom.SamePlane(present.Spawn.RegionID, q.center.RegionID) {
		return out
	}
	distance := areaDistance(q.center, present.Spawn)
	player := rt.findCharacterByGid(q.division, present.GID)
	if player == nil {
		return out
	}
	// One door pass weighs the gates on the live record and
	// detaches a copy only for a player the strike may actually
	// take: dead and deletion-pending players, riders and
	// out-of-range players never pay for their whole record, and
	// neither does a player the attack validation refuses on its
	// own record facts alone - the pre-filter reads fields only,
	// no runtime calls, no locks, and every refusal it gives is
	// one the full validation gives too, so the copy is judged by
	// the full validation outside the door exactly as before
	// (#1820 part C, #1943). Companion gids ride out as values;
	// resolveCOSTarget re-judges each companion's summons and form
	// on its owner itself.
	scratch.snapshot, scratch.radius, scratch.petGIDs = nil, 0, scratch.petGIDs[:0]
	reach, nearest := q.reach, q.nearest
	rules := playerRulesForArea(&q.skill)
	rt.deps.Read(q.division, func() {
		if player.DeletePending || !enterworld.CharacterAlive(player) {
			return
		}
		player.VisitCompanions(func(pet *domain.CharacterCOS) bool {
			if pet != nil && pet.Summoned {
				scratch.petGIDs = append(scratch.petGIDs, pet.GID)
			}
			return true
		})
		// The reference server excludes a mounted player (it reads
		// the ride and skips the rider); the ride itself is a
		// candidate below.
		if ridingCOS(player) != 0 {
			return
		}
		// No body radius exceeds areaBroadPhasePad, so a companionless
		// player past it is out of range whatever its model: skip the
		// appearance resolution. One with companions still asks, since an
		// unmeasurable owner drops them.
		if len(scratch.petGIDs) == 0 && distance > reach+areaBroadPhasePad {
			return
		}
		bodyRadius, ok := rt.deps.CharacterBodyRadius(player)
		if !ok {
			// The old walk dropped an unmeasurable player whole,
			// companions included; keep that verdict.
			scratch.petGIDs = scratch.petGIDs[:0]
			return
		}
		limit := reach
		if !nearest {
			limit += bodyRadius
		}
		if distance > limit {
			return
		}
		if rules.refuses(player) {
			return
		}
		scratch.radius = bodyRadius
		scratch.snapshot = player.Snapshot()
	})
	if scratch.snapshot != nil {
		// The reference server asks its attack validation with mode 3 for a player caster.
		if rt.hostilePlayerRefusalWith(q.division, q.caster, scratch.snapshot, q.skill, q.now, playerAttackArea) == 0 {
			out = append(out, areaCandidate{target: combatTarget{gid: present.GID, player: player, snapshot: scratch.snapshot,
				at: present.Spawn}, distance: distance, radius: scratch.radius})
		}
	}
	// The present player's companions are candidates through their
	// owner (the reference server's mode 3 on the COS), a ridden transport included:
	// enumerated from the owner's record, not companionTargets, whose
	// mounted filter serves the pet strike lane.
	for _, gid := range scratch.petGIDs {
		target, ok := rt.resolveCOSTarget(q.division, q.caster, gid, q.now)
		if !ok || !worldgeom.SamePlane(target.at.RegionID, q.center.RegionID) {
			continue
		}
		cosDistance := areaDistance(q.center, target.at)
		limit := q.reach
		if !q.nearest {
			limit += float64(target.cosRef.Parameters.BodyRadius)
		}
		if cosDistance > limit {
			continue
		}
		if rt.cosTargetRefusalWith(q.division, q.caster, target, q.now, playerAttackArea) != 0 {
			continue
		}
		out = append(out, areaCandidate{target: target, distance: cosDistance,
			radius: float64(target.cosRef.Parameters.BodyRadius)})
	}
	return out
}

/*
================
areaDistance

The monster registry's candidate distance: planar world distance, then
the height difference (as the reference server's around-target selector).
================
*/
func areaDistance(center, at simulation.Spawn) float64 {
	return math.Hypot(simulation.WorldDistance2D(center, at), at.Y-center.Y)
}

/*
================
areaPopulation

The monster population an area around primary selects in: the primary
monster's own, else the caster's.
================
*/
func (rt *Runtime) areaPopulation(division string, c *enterworld.Character, primary combatTarget) (instance.Lease, bool) {
	if primary.monster != nil && rt.Monsters != nil {
		return rt.Monsters.ObjectPopulation(division, primary.gid)
	}
	return rt.casterPopulation(division, c)
}

/*
================
casterPopulation

The monster population of the caster's world: its admitted session's, else
the world's own lease (a caster admitted before population sessions).
================
*/
func (rt *Runtime) casterPopulation(division string, c *enterworld.Character) (instance.Lease, bool) {
	if lease, ok := rt.EntryPopulationLease(division, c.Name); ok {
		return lease, true
	}
	if rt.Monsters == nil {
		return instance.Lease{}, false
	}
	return rt.Monsters.PopulationLease(division, instance.ID(domain.CharacterWorldInstance(c)))
}
