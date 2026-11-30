/*
===========================================================================

temple_pillar.go - a kill-trigger roll on the simulation's injected entropy

The action lane supplies the killer's admitted lifetime and live position.
No nest, lifetime timer or cap: port choice, ordinary summoned lifetime.

===========================================================================
*/
package simulation

import (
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
	if !exists || ref.TemplePillarControls == nil {
		return false
	}
	controls := *ref.TemplePillarControls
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
