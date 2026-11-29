/*
===========================================================================

temple_pillar_test.go - passive pillars perform both authored summon tuples at death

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
TestTemplePillarDeathSummonsBothTuples

Claim 2.2: the two tuples yield 4..6 plus one child.
Owner decision (port choice): death performs both tuples once at the pillar.
================
*/
func TestTemplePillarDeathSummonsBothTuples(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100, TemplePillarControls: &monster.TacticsControls{}},
		2: {RefObjID: 2, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", MaxHP: 50},
	}
	s := NewMonsterState(monster.TemplateFromParts(refs, nil))
	s.StartDivision("pillar")
	lease, open := s.PopulationLease("pillar", instance.Pack(1, 1))
	if !open {
		t.Fatal("default world")
	}
	gid, spawned := s.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: "pillar", Population: lease,
		Codename: refs[1].Codename, Position: ChinaStartProfile(), FixedPosition: true, NowMs: 1000})
	if !spawned {
		t.Fatal("pillar spawn")
	}
	skill := monster.SummonSkill{Present: true}
	skill.Entries[0] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 4, Maximum: 6}
	skill.Entries[1] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 1, Maximum: 1}
	s.SetRandomSource(func() float64 { return 0 })
	if got := s.SpawnTemplePillarDeath("pillar", gid, skill, 1000); got != 0 {
		t.Fatal("alive pillar summoned")
	}
	parent, _ := s.Get("pillar", gid)
	ops := &MonsterMoverOps{Monsters: s}
	for _, nowMs := range []int64{1000, 60000, 600000} {
		if frames, private := ops.advanceInstance("pillar", parent, nil, nowMs); len(frames) != 0 || len(private) != 0 {
			t.Fatal("passive pillar planned movement or combat")
		}
	}
	still, _ := s.Mover("pillar", gid)
	if pose := still.LivePoseAt(600000, nil); pose.X != parent.Spawn.X || pose.Z != parent.Spawn.Z {
		t.Fatal("passive pillar moved while alive")
	}
	plan := legPlan{actor: behaviorActorSnapshot{instance: parent}}
	planLegActor(ops, &plan, legBatchWork{})
	if plan.panicValue != nil || len(plan.ops) != 0 || len(plan.frames) != 0 || plan.attack != nil {
		t.Fatal("pooled planner ran passive pillar behavior")
	}
	s.ApplyDamage("pillar", gid, parent.CurrentHP)
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "off")
	if got := s.SpawnTemplePillarDeath("pillar", gid, skill, 1000); got != 0 {
		t.Fatal("flag off performed the death summon")
	}
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	if got := s.SpawnTemplePillarDeath("pillar", gid, skill, 1000); got != 5 {
		t.Fatalf("death summoned %d children, want 4 + 1", got)
	}
	if got := s.SpawnTemplePillarDeath("pillar", gid, skill, 1001); got != 0 {
		t.Fatal("death summoned twice")
	}
	for _, child := range s.MaterializedInstances("pillar") {
		if child.Gid == gid {
			continue
		}
		if child.Ref.RefObjID != 2 || child.SummonerGID != 0 || !child.NestDetached || child.Spawn.X != parent.Spawn.X || child.Spawn.Z != parent.Spawn.Z {
			t.Fatalf("child %+v", child)
		}
	}
	for _, tc := range []struct {
		name    string
		minimum uint32
		maximum uint32
		roll    float64
		want    int
	}{
		{"upper count", 4, 6, 2.0 / 32768, 7},
		{"tuple cap", 60, 70, 0, templeSummonTupleLimit + 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			other, ok := s.SpawnQuestMonsterGID(QuestMonsterSpawn{
				Division: "pillar", Population: lease, Codename: refs[1].Codename,
				Position: ChinaStartProfile(), FixedPosition: true, NowMs: 1002,
			})
			if !ok {
				t.Fatal("pillar fixture")
			}
			s.ApplyDamage("pillar", other, refs[1].MaxHP)
			skill.Entries[0].Minimum, skill.Entries[0].Maximum = tc.minimum, tc.maximum
			s.SetRandomSource(func() float64 { return tc.roll })
			if got := s.SpawnTemplePillarDeath("pillar", other, skill, 1002); got != tc.want {
				t.Fatalf("summoned %d, want %d", got, tc.want)
			}
		})
	}
}
