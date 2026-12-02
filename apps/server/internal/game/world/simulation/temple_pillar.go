/*
===========================================================================

temple_pillar.go - a kill-trigger roll on the simulation's injected entropy

The action lane supplies the killer's admitted lifetime and live position.
No nest, lifetime timer or cap: port choice, ordinary summoned lifetime.

===========================================================================
*/
package simulation

import (
	"math"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
templeTacticsNest

The nest a temple spawn takes its default tactics from: the pillar row a
pillar is created with, or the Envy kinds' original reference row. Both hand
the whole native row, so the spawn is as hostile and as sighted as the shard
says (forgotten-world-envy-aggression-v1188.md claim 3).
================
*/
func templeTacticsNest(controls monster.TacticsControls) *monster.NestRow {
	return &monster.NestRow{Controls: controls, HasControls: true,
		SightRange: float64(controls.SightRange), Aggressive: monster.SightAggressive(controls, nil),
		TargetPolicy: controls.ChangeTarget, NativeTacticsFlags: controls.Flags}
}

/*
================
SpawnTemplePillar

Claim 1.3 of forgotten-world-entry-v1188.md: one pillar on p=0.001, rolled
once per qualifying kill. The pillar then lands through the shared
LOAD_MONSTER placement (SpawnLoadMonster): the v1.188 trigger action's
300-unit banded ring, with its rarity-0 blocked-point rule
(trigger-load-monster-v1188.md). Port choice: no cap, ordinary area-unload
lifetime.
================
*/
func (s *MonsterState) SpawnTemplePillar(request QuestMonsterSpawn) bool {
	if !monster.ForgottenWorldEntryEnabled() {
		return false
	}
	ref, exists := s.ReferenceByCodename(request.Codename)
	if !exists {
		return false
	}
	controls, isPillar := s.template.PillarControls[ref.RefObjID]
	if !isPillar {
		return false
	}
	request.TacticsFrom = templeTacticsNest(controls)
	// The trigger row's NUM_INPUT_1 is 0 for every pillar: the monster
	// spawns at rarity 0, which is the rarity a blocked point drops.
	request.HasRarity, request.Rarity = true, 0
	// The action's FLOAT_INPUT is 0.001, stored as 1000 millionths, and
	// rolled once: the trigger loader's own conversion
	// (trigger-load-monster-v1188.md). Excluded kills returned above and
	// never reach this draw.
	s.mu.Lock()
	rolled := s.triggerChanceMillionthsLocked(temple.Millionths(temple.PillarProbability))
	s.mu.Unlock()
	if !rolled {
		return false
	}
	_, spawned := s.SpawnLoadMonster(request)
	return spawned
}

// Claim 2.2: the reference server's summon consumer caps each tuple at 50.
const templeSummonTupleLimit = 50

/*
================
SpawnTemplePillarDeath

Native: the pillar's only skill is a death skill (AI type 'D'), cast once
while the monster is in the dead state; nothing fires while it lives, and
it has no HP-band or timed skill (v1.188 trace, Forgotten World pillar
death summon finding). The port casts the authored ssou once on death,
placing each child on the ordinary skill-summon ring around the pillar
(the summon path's own banded distance and angle, forgotten-world-entry
claim 2.2), with independent children (port choice: they must outlive the
corpse rather than inherit the ordinary live-summoner control binding).

Each child takes its original reference's default tactics, an aggressive row
with sight 400, so it attacks the first player it sees without being hit
first (the fallback key is inferred; forgotten-world-envy-aggression-v1188.md
claims 2-4).
================
*/
func (s *MonsterState) SpawnTemplePillarDeath(division string, gid uint32, skill monster.SummonSkill, nowMs int64) int {
	if !monster.ForgottenWorldEntryEnabled() || !skill.Present {
		return 0
	}
	s.mu.Lock()
	state := s.populationForObject(division, gid)
	parent, exists := state.instances.lookup(gid)
	if !exists {
		s.mu.Unlock()
		return 0
	}
	mover, moving := state.movers.lookup(gid)
	if !moving || parent.CurrentHP != 0 || state.instances.templeDeathSummoned(gid) || !parent.Ref.TemplePillar() {
		s.mu.Unlock()
		return 0
	}
	for _, entry := range skill.Entries {
		if entry.RefObjID == 0 {
			continue
		}
		ref, found := s.template.Refs[entry.RefObjID]
		if !found || ref.MaxHP == 0 || entry.Maximum < entry.Minimum || entry.Maximum > math.MaxInt32 {
			s.mu.Unlock()
			return 0
		}
	}
	state.instances.markTempleDeathSummoned(gid)
	pose := mover.LivePoseAt(nowMs, nil)
	var requests []QuestMonsterSpawn
	for _, entry := range skill.Entries {
		if entry.RefObjID == 0 {
			continue
		}
		ref := s.template.Refs[entry.RefObjID]
		count := min(monster.SummonRandomWord(s.random())%(entry.Maximum-entry.Minimum+1)+entry.Minimum, templeSummonTupleLimit)
		radius := parent.BodyRadius() + ref.BodyRadius + 30
		for i := uint32(0); i < count; i++ {
			point := summonRingPoint(ref.RefObjID, pose, radius, s.randomWord)
			point, valid := s.resolveSpawnGround(point, pose.Y)
			if !valid {
				continue
			}
			request := QuestMonsterSpawn{
				Division: division, Population: state.lease, Codename: ref.Codename,
				Position: Spawn{RegionID: point.RegionID, X: point.X, Y: point.Y, Z: point.Z}, FixedPosition: true, NowMs: nowMs,
				HasRarity: true, Rarity: entry.Grade & 15, TacticsGrade: entry.Grade,
			}
			// The child keeps no master or target from the corpse; only its
			// own default tactics row (inferred: the dead pillar fails the
			// native summoner test; finding claim 4).
			if controls, governed := s.template.TempleSummonControls[ref.RefObjID]; governed {
				request.TacticsFrom = templeTacticsNest(controls)
			}
			requests = append(requests, request)
		}
	}
	s.mu.Unlock()
	created := 0
	for _, request := range requests {
		if s.SpawnQuestMonster(request) {
			created++
		}
	}
	return created
}
