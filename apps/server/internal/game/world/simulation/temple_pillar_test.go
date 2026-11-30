/*
===========================================================================

temple_pillar_test.go - the kill trigger's spawn: roll and authored tactics

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestSpawnTemplePillarCarriesAuthoredTactics

The pillar is an ordinary monster under its authored tactics row: the
spawn carries the row's sight, aggression and target policy into the
nest, and the roll and the switch still gate the spawn itself.
================
*/
func TestSpawnTemplePillarCarriesAuthoredTactics(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100,
			TemplePillarControls: &monster.TacticsControls{SightRange: 130, AggressType: 0, ChangeTarget: 2}},
		2: {RefObjID: 2, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", MaxHP: 50},
	}
	s := NewMonsterState(monster.TemplateFromParts(refs, nil))
	s.StartDivision("pillar")
	lease, open := s.PopulationLease("pillar", instance.Pack(1, 1))
	if !open {
		t.Fatal("default world")
	}
	request := QuestMonsterSpawn{Division: "pillar", Population: lease,
		Codename: refs[1].Codename, Position: ChinaStartProfile(), FixedPosition: true, NowMs: 1000}
	s.SetRandomSource(func() float64 { return 0.5 })
	if s.SpawnTemplePillar(request) {
		t.Fatal("missed roll spawned a pillar")
	}
	s.SetRandomSource(func() float64 { return 0 })
	if !s.SpawnTemplePillar(request) {
		t.Fatal("hit roll refused the pillar")
	}
	for _, actor := range s.MaterializedInstances("pillar") {
		if actor.Ref.Codename != refs[1].Codename {
			continue
		}
		if !actor.Nest.HasControls || !actor.Nest.Aggressive || actor.Nest.SightRange != 130 || actor.Nest.TargetPolicy != 2 {
			t.Fatalf("pillar nest %+v does not carry its authored tactics", actor.Nest)
		}
	}
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "off")
	if s.SpawnTemplePillar(request) {
		t.Fatal("flag off spawned a pillar")
	}
}
