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
SpawnTemplePillar

Claim 1.3 of forgotten-world-entry-v1188.md: one pillar at the event
user, p=0.001.
Port choice: zero offset, no cap, ordinary area-unload lifetime.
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
	request.TacticsFrom = &monster.NestRow{Controls: controls, HasControls: true,
		SightRange: float64(controls.SightRange), Aggressive: controls.AggressType == 0,
		TargetPolicy: controls.ChangeTarget, NativeTacticsFlags: controls.Flags}
	s.mu.Lock()
	rolled := s.random() < temple.PillarProbability
	s.mu.Unlock()
	if !rolled {
		return false
	}
	return s.SpawnQuestMonster(request)
}

// Claim 2.2: the reference server's summon consumer caps each tuple at 50.
const templeSummonTupleLimit = 50

/*
================
SpawnTemplePillarDeath

Owner decision (port choice): perform the authored ssou once on death,
with independent children at the pillar's position. They must outlive the
corpse instead of inheriting the ordinary live-summoner control binding.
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
		count := min(monster.SummonRandomWord(s.random())%(entry.Maximum-entry.Minimum+1)+entry.Minimum, templeSummonTupleLimit)
		for i := uint32(0); i < count; i++ {
			requests = append(requests, QuestMonsterSpawn{
				Division: division, Population: state.lease, Codename: s.template.Refs[entry.RefObjID].Codename,
				Position: Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, FixedPosition: true, NowMs: nowMs,
				HasRarity: true, Rarity: entry.Grade & 15, TacticsGrade: entry.Grade,
			})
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
