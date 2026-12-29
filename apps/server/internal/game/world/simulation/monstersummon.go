package simulation

import (
	"maps"
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/monster"
	"sort"
)

// CommitSummon owns both consumption of the AI damage accumulator and all
// generated instances. No independently respawning nest slots are created.
// Geometry rejection skips that spawn, as the native factory may return null;
// malformed references refuse before consuming the encounter transition.
func (s *MonsterState) CommitSummon(divisionID string, expected monster.Instance, skill monster.SummonSkill, nowMs, endsAtMs int64, actionRanges map[uint32]float64) ([]monster.Instance, bool) {
	return s.BeginSummon(divisionID, expected, skill, nowMs, nowMs, endsAtMs, actionRanges)
}

type pendingMonsterSummon struct {
	Skill        monster.SummonSkill
	ReleaseAtMs  int64
	ActionRanges map[uint32]float64
}

// BeginSummon reserves the action immediately. Its world factory runs only at
// the casting boundary (the retail server's unique-summon chain), never at cast admission.
func (s *MonsterState) BeginSummon(divisionID string, expected monster.Instance, skill monster.SummonSkill, nowMs, releaseAtMs, endsAtMs int64, actionRanges map[uint32]float64) ([]monster.Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(divisionID, expected.Gid)
	parent, ok := state.instances.lookup(expected.Gid)
	if _, pending := state.pendingSummons[expected.Gid]; pending {
		return nil, false
	}
	if !ok || releaseAtMs < nowMs || endsAtMs < releaseAtMs || !skill.Present || !monster.SummonAdmitted(&parent, skill.SkillCodename) || parent.CurrentHP != expected.CurrentHP || parent.DamageSinceSummon != expected.DamageSinceSummon {
		return nil, false
	}
	if reach, exists := actionRanges[parent.Ref.RefObjID]; !exists || reach < 0 || math.IsNaN(reach) || math.IsInf(reach, 0) {
		return nil, false
	}
	for _, entry := range skill.Entries {
		if entry.RefObjID == 0 {
			continue
		}
		ref, exists := s.template.Refs[entry.RefObjID]
		if !exists || ref.MaxHP == 0 || entry.Maximum < entry.Minimum || entry.Maximum > math.MaxInt32 {
			return nil, false
		}
	}
	if _, ok := state.movers.lookup(parent.Gid); !ok {
		return nil, false
	}
	parent.SummonActionUntilMs = endsAtMs
	// The retail server returns from starting the action, then dispatches event
	// 4; its effect consumer consumes ssou damage NOW, not at release/recovery.
	parent.DamageSinceSummon = 0
	parent.LastSummonCommandMs = uint32(nowMs)
	if endsAtMs == nowMs {
		parent.SummonActionUntilMs = 0
	}
	if releaseAtMs > nowMs {
		if state.pendingSummons == nil {
			state.pendingSummons = make(map[uint32]pendingMonsterSummon)
		}
		state.pendingSummons[parent.Gid] = pendingMonsterSummon{Skill: skill, ReleaseAtMs: releaseAtMs, ActionRanges: maps.Clone(actionRanges)}
		state.instances.set(parent.Gid, parent)
		return nil, true
	}
	return s.createSummonLocked(state, parent, skill, nowMs, actionRanges)
}

/*
================
summonRingPoint

The native summon landing point around its summoner: the banded spawn
radius draw (70/101 outer third, 20/101 middle, 11/101 inner), then a
uniform distance inside that third and a uniform angle, applied to x and
z. The caller still owns the ground resolve and the child's creation, so
a refused point skips that child, as the native factory may return null.
================
*/
func summonRingPoint(refObjID uint32, pose monster.Pose, radius float64, draw func() uint32) monster.SpawnPoint {
	third := float64(float32(radius / 3))
	roll := draw() % 101
	base := 0.0
	if roll < 70 {
		base = 2 * third
	} else if roll < 90 {
		base = third
	}
	distance := float64(float32(base + float64(draw())/32767*third))
	angle := float64(float32(float64(draw()) / 32767 * 6.2831854820251465))
	return normalizeGeneratedMonsterSpawn(monster.SpawnPoint{RefObjID: refObjID, RegionID: pose.RegionID,
		X: pose.X + math.Cos(angle)*distance, Y: pose.Y, Z: pose.Z + math.Sin(angle)*distance})
}

func (s *MonsterState) createSummonLocked(state *divisionMonsterState, parent monster.Instance, skill monster.SummonSkill, nowMs int64, actionRanges map[uint32]float64) ([]monster.Instance, bool) {
	mover, ok := state.movers.lookup(parent.Gid)
	if !ok {
		return nil, false
	}
	pose := mover.LivePoseAt(nowMs, nil)
	parentCodename := parent.Ref.BaseCodename()
	var created []monster.Instance
	for entryIndex, entry := range skill.Entries {
		if entry.RefObjID == 0 {
			continue
		}
		ref := s.summonChildRef(parent, entry.RefObjID)
		// The native summon consumes one heading draw per tuple, including
		// zero counts.
		headingFraction := float32(float64(monster.SummonRandomWord(s.random())) / 32767)
		heading := float64(float32(float64(headingFraction) * 6.2831854820251465))
		count := min(monster.SummonRandomWord(s.random())%(entry.Maximum-entry.Minimum+1)+entry.Minimum, 50)
		radius := parent.BodyRadius() + ref.BodyRadius + 30
		for i := uint32(0); i < count; i++ {
			if s.counter >= domain.MaxMonsterGIDCounter {
				break
			}
			spawn, valid := s.summonLanding(skill, entryIndex, ref, summonOrigin{codename: parentCodename, pose: pose, radius: radius})
			if !valid {
				continue
			}
			s.counter++
			// Native summoning passes no nest to the monster factory. The
			// authored tactics must not turn this generated pose into a home nest.
			child := monster.Instance{Gid: monster.GidBase + s.counter, Ref: ref, Spawn: spawn, SummonerGID: parent.Gid, NestDetached: true,
				GMSpawned: parent.GMSpawned,
				Nest:      monster.NestRow{SpawnPoint: spawn, HasRarityOverride: true, RarityOverride: entry.Grade & 15}}
			child.CurrentHP = child.EffectiveMaxHP()
			bindLinkedBody(state, parentCodename, parent, &child)
			if tactics, found := monster.ResolveSummonTactics(ref, entry.Grade, s.random); found {
				child.SummonSightRange = tactics.SightRange
				child.Nest.NativeTacticsFlags = tactics.NativeFlags
				child.Nest.TargetPolicy = tactics.TargetPolicy
				if tactics.HasControls {
					child.Nest.Controls, child.Nest.HasControls = tactics.Controls, true
					child.Nest.ConditionalSkills = tactics.ConditionalSkills
					child.Nest.SightRange = float64(tactics.Controls.SightRange)
					child.Nest.Aggressive = monster.SightAggressive(tactics.Controls, s.randomWord)
				}
			}
			child.SummonerFollowRange = 200 + actionRanges[parent.Ref.RefObjID]
			state.instances.set(child.Gid, child)
			armLifetimeLocked(state, child, nowMs)
			childMover := monster.NewSpawnMover(child, nowMs)
			childMover.Activity = monster.NewActivityCadence(uint32(nowMs), s.randomWord())
			childMover.Pose.Heading = HeadingWordFromRadians(heading)
			// The retail server's unique-summon tail: actual CSNM 11, mode 2 producer.
			// The summon provenance alone is not the tactics control binding.
			if err := childMover.BindController(monster.ControlSummoned, parent.Gid); err != nil {
				panic(err)
			}
			childMover.BehaviorDeadlineMs = nowMs + monster.NativeIdleDelayMs(s.randomWord)
			state.movers.set(child.Gid, childMover)
			state.behavior.set(child.Gid, 0)
			state.listRegionGid(spawn.RegionID, child.Gid)
			created = append(created, child)
		}
	}
	parent = finishSummonAction(parent, nowMs)
	state.instances.set(parent.Gid, parent)
	return created, true
}

/*
================
MonsterState.summonChildRef

The reference one summoned child takes: the native child's, unless the
summoner is an Enraged unique and the boot raised that child to the cap
(port-only, custom, SRO_SERVER_MISSIONS F40.1). The counts, the timings,
the grade and the trigger stay the native skill's; only the row changes.
================
*/
func (s *MonsterState) summonChildRef(parent monster.Instance, child uint32) monster.MonsterRef {
	if parent.Ref.EnragedOf != 0 {
		if raised, ok := s.template.EnragedSummon(child); ok {
			return s.template.Refs[raised]
		}
	}
	return s.template.Refs[child]
}

/*
================
summonOrigin

The summoner a child lands around: its base codename, where it stands and
the ring's radius.
================
*/
type summonOrigin struct {
	codename string
	pose     monster.Pose
	radius   float64
}

/*
================
MonsterState.summonLanding

One summoned child's grounded landing point: a Pharaoh god's children stand
on the god's named places (monster.TempleSummonPlace) and consume no ring
draw; every other summoner's child takes the banded ring draw. False where
the ground refuses the point, which skips the child.

Port-only, not native: a point inside a tree or rock is drawn again, and the
child lands at its summoner's feet when no draw finds free ground. In there it
could not walk out, and no player could hit it.
================
*/
func (s *MonsterState) summonLanding(skill monster.SummonSkill, entryIndex int, ref monster.MonsterRef, from summonOrigin) (monster.SpawnPoint, bool) {
	pose := from.pose
	if place, named := monster.TempleSummonPlace(from.codename, skill.SkillCodename, entryIndex, ref.BaseCodename()); named {
		return s.resolveSpawnGround(normalizeGeneratedMonsterSpawn(monster.SpawnPoint{RefObjID: ref.RefObjID, RegionID: pose.RegionID,
			X: pose.X + place.X, Y: pose.Y + place.Y, Z: pose.Z + place.Z}), pose.Y)
	}
	for attempt := range questSpawnAttempts {
		landed, valid := s.resolveSpawnGround(summonRingPoint(ref.RefObjID, pose, from.radius, s.randomWord), pose.Y)
		if !valid && attempt == 0 {
			return landed, false
		}
		if valid && !s.insideClosedObject(landed) {
			return landed, true
		}
	}
	return s.resolveSpawnGround(monster.SpawnPoint{RefObjID: ref.RefObjID, RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, pose.Y)
}

/*
================
linkedSummon

One side of a linked god/body bond: the partner's gid and whether
this side is the body (mode 1). The bond is population state on
purpose: the tick's leg snapshots copy every hot instance, so a fact
only a linked pair carries must not ride the 2 KB instance — the same
reason the pillar death latch lives off it (monster_storage.go).
================
*/
type linkedSummon struct {
	partner uint32
	body    bool
}

// linkSummonedPair records both sides of a god/body bond.
func (state *divisionMonsterState) linkSummonedPair(godGID, bodyGID uint32) {
	if state.linkedSummons == nil {
		state.linkedSummons = make(map[uint32]linkedSummon)
	}
	state.linkedSummons[godGID] = linkedSummon{partner: bodyGID}
	state.linkedSummons[bodyGID] = linkedSummon{partner: godGID, body: true}
}

// unlinkSummonedPair forgets both sides of the bond gid stands in.
func (state *divisionMonsterState) unlinkSummonedPair(gid uint32) {
	pair, linked := state.linkedSummons[gid]
	if !linked {
		return
	}
	delete(state.linkedSummons, gid)
	if other, ok := state.linkedSummons[pair.partner]; ok && other.partner == gid {
		delete(state.linkedSummons, pair.partner)
	}
}

/*
================
bindLinkedBody

Stands a linked body in its untouchable mode and records the pair
bond when a summon created one; every other child is untouched. The
god's later death strikes the body and the body's own death only
clears the bond; monsterstate applies both transitions.
================
*/
func bindLinkedBody(state *divisionMonsterState, parentCodename string, parent monster.Instance, child *monster.Instance) {
	if !monster.LinkedSummonBody(parentCodename, child.Ref.BaseCodename()) {
		return
	}
	child.BodyStatus = monster.LinkedBodyStatus()
	state.linkSummonedPair(parent.Gid, child.Gid)
}

// Recovery releases the action reservation. Selector completion already
// consumed its accumulator at command admission; later hits belong to the
// next decision, including hits received while the cast was still preparing.
func finishSummonAction(instance monster.Instance, nowMs int64) monster.Instance {
	clearExpiredSummonAction(&instance, nowMs)
	return instance
}

/*
================
clearExpiredSummonAction

finishSummonAction in place, reporting whether it changed anything. Readers
use the report instead of comparing whole Instance values (about 2 KB each)
and avoid copying the snapshot in and out.
================
*/
func clearExpiredSummonAction(instance *monster.Instance, nowMs int64) bool {
	if instance.SummonActionUntilMs == 0 || nowMs < instance.SummonActionUntilMs {
		return false
	}
	instance.SummonActionUntilMs = 0
	return true
}

// RejectSummonCommand applies the retail server's completion path (-1) and
// its unique-selector effect.
// It creates no children/action reservation and preserves target and motion.
// Ordinary selectors do not own this accumulator transition.
func (s *MonsterState) RejectSummonCommand(divisionID string, gid uint32, nowMs int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(divisionID, gid)
	parent, exists := state.instances.lookup(gid)
	if !exists || parent.CurrentHP == 0 || monster.UniqueSummonPolicy(parent.Ref.BaseCodename()) == monster.NoSummonPolicy {
		return
	}
	parent.DamageSinceSummon = 0
	parent.LastSummonCommandMs = uint32(nowMs)
	state.instances.set(gid, parent)
}

// AdvanceSummons is a simulation-clock transition, not a side effect of reads.
// A dead or retired caster cannot release a pending wave. Ordered GIDs retain
// deterministic entropy/identity allocation when several casts mature together.
func (s *MonsterState) AdvanceSummons(nowMs int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range s.populationKeys() {
		state := s.populationForLease(key.division, key.lease)
		gids := make([]uint32, 0, len(state.pendingSummons))
		for gid, pending := range state.pendingSummons {
			if nowMs >= pending.ReleaseAtMs {
				gids = append(gids, gid)
			}
		}
		sort.Slice(gids, func(i, j int) bool { return gids[i] < gids[j] })
		for _, gid := range gids {
			pending := state.pendingSummons[gid]
			delete(state.pendingSummons, gid)
			parent, ok := state.instances.lookup(gid)
			if !ok || parent.CurrentHP == 0 {
				continue
			}
			s.createSummonLocked(state, parent, pending.Skill, nowMs, pending.ActionRanges)
		}
	}
}
