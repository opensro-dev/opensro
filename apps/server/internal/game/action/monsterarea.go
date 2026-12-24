/*
===========================================================================

monsterarea.go - the further victims of a monster's area attack

A monster skill's action area (efr kind 1, RefSkill +0x28C) selects through
the same shape dispatcher the player areas use (skillarea.go,
skillarea_directional.go), with the monster as the caster. Its candidates
are the players in the monster's world and the companions they keep; the
monster's own hostility (simulation.MonsterAreaStrikes) filters them, so a
monster never strikes another monster here.

===========================================================================
*/

package action

import (
	"cmp"
	"math"
	"slices"
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
monsterAreaVictim

One candidate a monster area may strike. A companion names its owner; a
rider's hit goes to the vehicle (ride), as the primary's does
(monsterAttackStage), while the rider's own status decides whether it is
struck (the reference server passes checkFirstAttack=0).
================
*/
type monsterAreaVictim struct {
	owner     *enterworld.Character
	gid       uint32
	companion bool
	pose      simulation.Spawn
	radius    float64
	hostility simulation.MonsterAreaCandidate
}

/*
================
monsterAreaCandidateView

One living player's targeting facts for the area scan, read as values
under the authority read door (#1820 part C): the scan used to detach
every division record to weigh it. owner stays the live record - the
strike lane re-reads it through its own doors, as it always did.
================
*/
type monsterAreaCandidateView struct {
	owner            *enterworld.Character
	gid              uint32
	worldInstance    uint32
	radius           float64
	nativeBodyStatus uint8
	jobState         uint8
	ride             uint32
}

/*
================
monsterAreaVictims

Every candidate the action area admits, in the port's GID order (shape 6:
nearest first), after the primary and up to MaxTargets in all.
================
*/
func (rt *Runtime) monsterAreaVictims(in monsterStrikeInput, from simulation.Spawn, primary monsterStrike) []monsterAreaVictim {
	if in.skill.ActionArea.MaxTargets <= 1 {
		return nil // The primary alone fills the area (selectCreatureArea).
	}
	// Each cast owns its snapshot. Filtering in place preserves encounter order.
	center, reach := creatureAreaReach(in.skill, from, primary.pose, in.instance.Ref.BodyRadius)
	all := rt.monsterAreaCandidates(in, center, reach)
	candidates := all[:0]
	for _, victim := range all {
		if victim.gid == primary.gid || victim.hostility.Gid == primary.gid ||
			!worldgeom.SamePlane(victim.pose.RegionID, from.RegionID) ||
			!simulation.MonsterAreaStrikes(in.instance, victim.hostility) {
			continue
		}
		candidates = append(candidates, victim)
	}
	return rt.selectCreatureArea(in.skill, from, primary.pose, in.instance.Ref.BodyRadius, candidates)
}

/*
================
monsterFixedAreaVictims

The candidates of a fitp shape-3 release: the direction and reach come
from the monster's pose toward the point stored at preparation, and the
original target is a candidate like any other - it is struck only if the
directional test admits it. The gather stays the shape-3 rule (within
directionalSearchRadius of the caster); GID order and MaxTargets follow
selectCreatureArea, except that nothing is pre-counted, so zero means no
cap (efr +0xC, as the shape-3 selector's cap test reads it).
================
*/
func (rt *Runtime) monsterFixedAreaVictims(in monsterStrikeInput, from, fixedAt simulation.Spawn) []monsterAreaVictim {
	area := in.skill.ActionArea
	reach := float32(uint16(in.skill.ActionRange))
	toFixed := relative(from, fixedAt)
	toFixed.y = 0
	unit := toFixed.normalized()
	dir := vec3{unit.x * reach, unit.y * reach, unit.z * reach}
	var admitted []monsterAreaVictim
	for _, victim := range rt.monsterAreaCandidates(in, from, directionalSearchRadius) {
		if !worldgeom.SamePlane(victim.pose.RegionID, from.RegionID) ||
			!simulation.MonsterAreaStrikes(in.instance, victim.hostility) {
			continue
		}
		dx, dz := simulation.WorldDistance2D(from, victim.pose), victim.pose.Y-from.Y
		if math.Hypot(dx, dz) > directionalSearchRadius {
			continue
		}
		if inDirectionalShape(relative(from, victim.pose), dir, int32(in.instance.Ref.BodyRadius), int32(victim.radius), area.Radius) {
			admitted = append(admitted, victim)
		}
	}
	sort.Slice(admitted, func(i, j int) bool { return admitted[i].gid < admitted[j].gid })
	return rt.limitCreatureArea(from, admitted, int(area.MaxTargets))
}

/*
================
monsterFixedAreaRelease

The release of a fitp cast whose action area is shape 3. No victim is
pre-selected: every admitted candidate is struck at the running reduced
share, starting at the whole result, and the release publishes the target
list under the prepared cast's token. With nobody inside the shape the
release still closes the cast, naming no target (wire.SkillCastReleaseFrame
token, 0). The finalize follows the action duration, as an ordinary
prepared release does.
================
*/
func (rt *Runtime) monsterFixedAreaRelease(division string, instance monster.Instance, skill enterworld.SkillRow, attacker combat.Stats, from monster.Pose, release pendingMonsterCast, targetGID uint32, now int64) simulation.MonsterAttackResult {
	in := monsterStrikeInput{division: division, instance: instance, skill: skill, attacker: attacker,
		from: from, percent: fullAreaPercent, now: now}
	var strikes []monsterStrike
	percent := uint64(fullAreaPercent)
	for _, victim := range rt.monsterFixedAreaVictims(in, in.origin(), release.fixedAt) {
		in.percent = percent
		outcome := rt.strikeMonsterAreaVictim(in, victim)
		if !outcome.committed {
			continue
		}
		strikes = append(strikes, outcome.strike)
		percent = percent * uint64(100-skill.ActionArea.ReductionPercent) / 100
	}
	cast := wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: instance.Gid, InstanceToken: release.token}
	var frame wire.Frame
	if len(strikes) != 0 {
		frame = wire.SkillCastUntargetedAreaReleaseFrame(cast, monsterAreaTargets(strikes, int(skill.Attack.ImpactCount)))
	} else {
		frame = wire.SkillCastReleaseFrame(release.token, 0)
	}
	flight := projectileFlightMs(in.origin(), release.fixedAt, skill.ProjectileSpeed)
	closeAt := now + max(int64(skill.ActionDurationMs), flight+1)
	rt.queueSkillFinalize(division, monsterCastOwner(instance.Gid), instance.Gid, closeAt, wire.SkillCastFinalizeFrame(release.token))
	result := simulation.MonsterAttackResult{Accepted: true, TargetAlive: rt.monsterFixedTargetAlive(division, targetGID)}
	result.Frames = append(result.Frames, simulationFrame(frame))
	for _, strike := range strikes {
		if strike.gid == targetGID && strike.fatal {
			result.TargetAlive = false
		}
		for _, f := range strike.public {
			result.Frames = append(result.Frames, simulationFrame(f))
		}
		if len(strike.private) == 0 {
			continue
		}
		private := simulation.MonsterPrivateFrames{CharacterID: strike.owner.ID, CharacterName: strike.owner.Name}
		for _, f := range strike.private {
			private.Frames = append(private.Frames, simulationFrame(f))
		}
		result.Private = append(result.Private, private)
	}
	return result
}

/*
================
monsterFixedTargetAlive

The life of a fitp release's original target, which the stored-point
selection no longer requires: its death, departure, world change or floor
change does not cancel the cast, so TargetAlive is read back from the live
record instead of inferred from the victim list. A target gid that names a
companion answers with the companion's own life.
================
*/
func (rt *Runtime) monsterFixedTargetAlive(division string, targetGID uint32) bool {
	if character := rt.findCharacterByGid(division, targetGID); character != nil {
		alive, deletePending, _ := rt.characterLifeState(division, character)
		return alive && !deletePending
	}
	alive := false
	if owner := rt.characterByCosGID(division, targetGID); owner != nil {
		// The companion's life is read under the authority read door, as
		// advanceMonsterCastInDivision reads it.
		rt.deps.Read(division, func() {
			if pet := owner.CompanionByGID(targetGID); pet != nil {
				alive = pet.Summoned && pet.CurrentHP > 0
			}
		})
	}
	return alive
}

/*
================
creatureAreaReach

The centre selectCreatureArea measures a shape from, and the farthest a
candidate can stand from it before its own body radius.
================
*/
func creatureAreaReach(skill enterworld.SkillRow, from, primary simulation.Spawn, casterRadius float64) (simulation.Spawn, float64) {
	radius := float64(skill.ActionArea.Radius)
	switch skill.ActionArea.Shape {
	case 1:
		return from, radius + casterRadius
	case 2:
		return primary, radius + casterRadius
	case 3:
		return from, directionalSearchRadius
	case 4:
		return primary, directionalSearchRadius
	}
	return primary, radius
}

/*
================
selectCreatureArea

The reference server dispatches the same shape geometry for monsters and companions.
The caller supplies candidates admitted by its own hostility predicate.
================
*/
func (rt *Runtime) selectCreatureArea(skill enterworld.SkillRow, from, primary simulation.Spawn, casterRadius float64, candidates []monsterAreaVictim) []monsterAreaVictim {
	area := skill.ActionArea
	if area.MaxTargets <= 1 {
		return nil
	}
	distance := func(center, at simulation.Spawn) float64 {
		return math.Hypot(simulation.WorldDistance2D(center, at), at.Y-center.Y)
	}
	var admitted []monsterAreaVictim
	switch area.Shape {
	case 1, 2:
		// The reference server centres shape 1 on the caster, shape 2 on the
		// selected target; the reach adds both body radii.
		center := primary
		if area.Shape == 1 {
			center = from
		}
		for _, victim := range candidates {
			if distance(center, victim.pose) <= float64(area.Radius)+casterRadius+victim.radius {
				admitted = append(admitted, victim)
			}
		}
		sort.Slice(admitted, func(i, j int) bool { return admitted[i].gid < admitted[j].gid })
	case 6:
		for _, victim := range candidates {
			if distance(primary, victim.pose) <= float64(area.Radius) {
				admitted = append(admitted, victim)
			}
		}
		sort.Slice(admitted, func(i, j int) bool {
			di, dj := distance(primary, admitted[i].pose), distance(primary, admitted[j].pose)
			if di != dj {
				return di < dj
			}
			return admitted[i].gid < admitted[j].gid
		})
	case 3, 4:
		reach := float32(uint16(skill.ActionRange))
		toPrimary := relative(from, primary)
		dir, center := toPrimary, primary
		if area.Shape == 3 {
			toPrimary.y = 0
			unit := toPrimary.normalized()
			dir, center = vec3{unit.x * reach, unit.y * reach, unit.z * reach}, from
		}
		for _, victim := range candidates {
			if distance(center, victim.pose) > directionalSearchRadius {
				continue
			}
			if inDirectionalShape(relative(from, victim.pose), dir, int32(casterRadius), int32(victim.radius), area.Radius) {
				admitted = append(admitted, victim)
			}
		}
		sort.Slice(admitted, func(i, j int) bool { return admitted[i].gid < admitted[j].gid })
	}
	if area.Shape == 2 || area.Shape == 6 {
		from = primary
	}
	return rt.limitCreatureArea(from, admitted, int(area.MaxTargets)-1)
}

/*
================
limitCreatureArea

Apply sight after the shape and order tests, before counting hits.
The sorted scratch slice is private to this selection. A fixed cast
with a zero limit has no target cap.
================
*/
func (rt *Runtime) limitCreatureArea(origin simulation.Spawn, admitted []monsterAreaVictim, limit int) []monsterAreaVictim {
	if limit == 0 || limit > len(admitted) {
		limit = len(admitted)
	}
	if !rt.areaNeedsSight(origin) {
		return admitted[:limit]
	}
	visible := admitted[:0]
	for _, victim := range admitted {
		if !rt.LineOfSight(origin, simulation.NavOwner{}, victim.pose) {
			continue
		}
		visible = append(visible, victim)
		if len(visible) == limit {
			break
		}
	}
	return visible
}

/*
================
monsterAreaCandidates

The living players in the monster's world who can stand within reach of
center, or whose companion can, each followed by its summoned companions.
A rider stands in for its vehicle. The caller still measures each one: the
broad phase (areabroadphase.go) may hand over more than the area holds.

A character with no session in the world is no candidate. The walk used to
weigh every stored character of the division at its saved place: 5.7 ms of
a 128 ms tick (#4587), and a monster could wound one that had logged out
beside it.
================
*/
func (rt *Runtime) monsterAreaCandidates(in monsterStrikeInput, center simulation.Spawn, reach float64) []monsterAreaVictim {
	// The division's records are weighed as values under ONE read door;
	// the world and companion questions run outside it on those
	// values, in the order the per-record scan asked them.
	characters := rt.monsterAreaRoster(areaReach{division: in.division, center: center, reach: reach + areaBroadPhasePad, now: in.now})
	views := make([]monsterAreaCandidateView, 0, len(characters))
	rt.deps.Read(in.division, func() {
		for _, character := range characters {
			if character == nil || character.DeletePending || !enterworld.CharacterAlive(character) || rt.sessionless(in.division, character) {
				continue
			}
			radius, ok := rt.deps.CharacterBodyRadius(character)
			if !ok {
				continue
			}
			views = append(views, monsterAreaCandidateView{
				owner:            character,
				gid:              enterworld.ObjectIDForCharacter(character),
				worldInstance:    domain.CharacterWorldInstance(character),
				radius:           radius,
				nativeBodyStatus: character.NativeBodyStatus,
				jobState:         enterworld.PartyJobClass(character),
				ride:             ridingCOS(character),
			})
		}
	})
	// One player per view is the common case. Pets may grow the slice.
	out := make([]monsterAreaVictim, 0, len(views))
	for _, view := range views {
		if _, sameWorld := rt.characterMonsterFor(in.division, view.owner.Name, view.worldInstance, in.instance.Gid); !sameWorld {
			continue
		}
		if rt.PlayerSealedFromMonsters(in.division, view.gid) {
			continue
		}
		gid := view.gid
		// MonsterAreaStrikes ignores first-attack protection for splash hits.
		// Leave Noise checks to initial target acquisition.
		player := monsterAreaVictim{owner: view.owner, gid: gid, radius: view.radius,
			pose: rt.liveSpawn(simulation.WorldKey(in.division, view.owner.Name), view.owner, in.now),
			hostility: simulation.MonsterAreaCandidate{Gid: gid, NativeBodyStatus: view.nativeBodyStatus,
				JobState: view.jobState, StoneCursed: rt.PlayerStoneCursed(in.division, gid)}}
		if view.ride != 0 {
			player.gid, player.companion = view.ride, true
		}
		out = append(out, player)
		for _, pet := range rt.companionTargets(in.division, gid, in.now) {
			out = append(out, monsterAreaVictim{owner: view.owner, gid: pet.Gid, companion: true, pose: pet.Pose,
				radius: float64(pet.BodyRadius), hostility: simulation.MonsterAreaCandidate{Gid: pet.Gid, OwnerGid: gid,
					Band: pet.Band, NativeBodyStatus: pet.NativeBodyStatus, JobState: view.jobState}})
		}
	}
	return out
}

/*
================
monsterAreaRoster

The characters a monster's area weighs, in character ID order, the stored
roster's own: a fortress aura fills its target cap in that order. Without
an index it is the stored roster.
================
*/
func (rt *Runtime) monsterAreaRoster(near areaReach) []*enterworld.Character {
	characters, indexed := rt.appendCharactersNear(nil, near, 0)
	if !indexed {
		return rt.deps.CharactersForDivision(near.division)
	}
	slices.SortFunc(characters, func(a, b *enterworld.Character) int { return cmp.Compare(a.ID, b.ID) })
	return characters
}

/*
================
sessionless

Whether a stored character has no session in the world. A server actor
never has one and stands in the world by its admission instead. The caller
holds the read door.
================
*/
func (rt *Runtime) sessionless(division string, character *enterworld.Character) bool {
	return !character.RuntimeOnly && rt.RewardActorPresent != nil && !rt.RewardActorPresent(division, character.Name)
}

/*
================
strikeMonsterAreaVictim

One further victim at its reduced share, through the same strike as a
primary of its kind.
================
*/
func (rt *Runtime) strikeMonsterAreaVictim(in monsterStrikeInput, victim monsterAreaVictim) monsterStrikeOutcome {
	// A companion victim is refused on its pet's summons and life -
	// record fields - so a refused pet never pays for its owner's
	// detached copy (#1943). A player victim's copy feeds its combat
	// stats below, as the detached record did.
	snapshot := rt.characterSnapshotAdmitted(in.division, victim.owner, func(live *enterworld.Character) bool {
		if !victim.companion {
			return true
		}
		pet := live.CompanionByGID(victim.gid)
		return pet != nil && pet.Summoned && pet.CurrentHP != 0
	})
	if snapshot == nil {
		return monsterStrikeOutcome{}
	}
	if victim.companion {
		pet := snapshot.CompanionByGID(victim.gid)
		if pet == nil || !pet.Summoned || pet.CurrentHP == 0 {
			return monsterStrikeOutcome{}
		}
		ref, ok := rt.cosReference(pet, snapshot)
		if !ok {
			return monsterStrikeOutcome{}
		}
		return rt.monsterStrikeCOS(in, victim.owner, victim.owner.CompanionByGID(victim.gid), ref, victim.pose)
	}
	defender, _, err := rt.playerCombatStats(in.division, snapshot)
	if err != nil {
		return monsterStrikeOutcome{}
	}
	return rt.monsterStrikePlayer(in, victim.owner, snapshot, defender, victim.pose)
}
