/*
===========================================================================

temple_pillar_test.go - passive pillars perform both authored summon tuples at death

===========================================================================
*/
package simulation

import (
	"math"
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
		1: {RefObjID: 1, Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100, DimensionPillar: true},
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
	summonRadius := parent.BodyRadius() + refs[2].BodyRadius + 30
	for _, child := range s.MaterializedInstances("pillar") {
		if child.Gid == gid {
			continue
		}
		distance := math.Hypot(child.Spawn.X-parent.Spawn.X, child.Spawn.Z-parent.Spawn.Z)
		if child.Ref.RefObjID != 2 || child.SummonerGID != 0 || !child.NestDetached || distance <= 0 || distance >= summonRadius {
			t.Fatalf("child %+v, %.1f from the pillar, want the summon ring inside %.1f", child.Spawn, distance, summonRadius)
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

/*
================
TestTemplePillarDeathEnvyAttacksAtOnce

forgotten-world-envy-aggression-v1188.md claims 2-4: the pillar's Envy
children carry their original reference's default tactics, an aggressive
row with sight 400, so a child attacks the first player it sees without
being hit first. The leg below runs the production tactics resolver.
================
*/
func TestTemplePillarDeathEnvyAttacksAtOnce(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100, DimensionPillar: true},
		2: {RefObjID: 2, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", OriginalCodename: "MOB_GOD_GHOST_ENVY_A1",
			WalkSpeed: 8, RunSpeed: 22, BodyRadius: 4, MaxHP: 50},
	}
	template := monster.TemplateFromParts(refs, nil)
	template.PillarControls = map[uint32]monster.TacticsControls{1: {}}
	// Tab_RefTactics 43420, the single row of MOB_GOD_GHOST_ENVY_A1.
	template.TempleSummonControls = map[uint32]monster.TacticsControls{2: {
		ID: 43420, ObjectID: 36305, MaxStamina: 150, SightRange: 400,
		AggressType: 0, ChangeTarget: 2, HelpRequest: 2, HelpResponse: 2,
	}}
	s := NewMonsterState(template)
	s.StartDivision(monsterTestDivision)
	lease, open := s.PopulationLease(monsterTestDivision, instance.Pack(1, 1))
	if !open {
		t.Fatal("default world")
	}
	gid, spawned := s.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: monsterTestDivision, Population: lease,
		Codename: refs[1].Codename, Position: Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000},
		FixedPosition: true, NowMs: 1000})
	if !spawned {
		t.Fatal("pillar spawn")
	}
	parent, _ := s.Get(monsterTestDivision, gid)
	s.ApplyDamage(monsterTestDivision, gid, parent.CurrentHP)
	skill := monster.SummonSkill{Present: true}
	skill.Entries[0] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 1, Maximum: 1}
	if got := s.SpawnTemplePillarDeath(monsterTestDivision, gid, skill, 1000); got != 1 {
		t.Fatalf("death summoned %d children, want 1", got)
	}
	var child monster.Instance
	for _, actor := range s.MaterializedInstances(monsterTestDivision) {
		if actor.Gid != gid {
			child = actor
		}
	}
	if child.Gid == 0 {
		t.Fatal("the death summon left no child")
	}
	if !child.Nest.HasControls || !child.Nest.Aggressive || child.Nest.SightRange != 400 {
		t.Fatalf("child tactics %+v, want the aggressive sight-400 row", child.Nest)
	}
	mover, moving := s.Mover(monsterTestDivision, child.Gid)
	if !moving {
		t.Fatal("child mover")
	}
	if err := mover.Transition(monster.MoverEventSpawnHoldElapsed, 0); err != nil {
		t.Fatalf("seed idle mover: %v", err)
	}
	// Acquisition reads an unexpired IDLE state; an expired native state
	// runs its decision before scanning (monsterLegFixtureIn).
	mover.BehaviorDeadlineMs = math.MaxInt64
	if !s.CommitMover(monsterTestDivision, child.Gid, mover) {
		t.Fatal("seed mover refused")
	}
	ops := &MonsterMoverOps{Monsters: s, Rand: func() float64 { return 0.5 }}
	ops.AttackPlan = func(monster.Instance, uint32, AttackPick) (MonsterAttackPlan, bool) {
		return MonsterAttackPlan{SkillID: 0x1234, Reach: ActionReach(6), CooldownMs: 1000, ActionLifecycleMs: 600}, true
	}
	player := playerSessionAt(1, child.Spawn.X+100, child.Spawn.Z)
	player.World.Spawn.Y = child.Spawn.Y
	player.CombatEligible = true
	ops.RunMonsterLeg(2000, []SessionSnapshot{player}, &fakePusher{})
	after, _ := s.Get(monsterTestDivision, child.Gid)
	if after.CurrentHP != child.CurrentHP || after.CurrentHP == 0 {
		t.Fatalf("the child was hurt before it acquired: hp %d of %d", after.CurrentHP, child.CurrentHP)
	}
	// A local acquisition writes the target identity, never a damage record:
	// any damage here would mean the player struck first.
	for _, opponent := range after.Opponents {
		if opponent.Damage != 0 {
			t.Fatalf("the child took damage before it acquired: %+v", opponent)
		}
	}
	chasing, _ := s.Mover(monsterTestDivision, child.Gid)
	if chasing.TargetGID() != PlayerObjectID(1) ||
		(chasing.Mode() != monster.MoverChasing && chasing.Mode() != monster.MoverAttacking) {
		t.Fatalf("child did not attack a player in sight: mode %v, target %d", chasing.Mode(), chasing.TargetGID())
	}
}

/*
================
TestTemplePillarDeathSummonScatters

Native summon placement: each child lands on its own point of the ordinary
skill-summon ring around the pillar (the ring's banded distance and
angle), not on the pillar's exact point, while staying independent of the
corpse.
================
*/
func TestTemplePillarDeathSummonScatters(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100, DimensionPillar: true},
		2: {RefObjID: 2, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", MaxHP: 50, BodyRadius: 4},
	}
	template := monster.TemplateFromParts(refs, nil)
	template.PillarControls = map[uint32]monster.TacticsControls{1: {}}
	s := NewMonsterState(template)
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
	skill.Entries[0] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 5, Maximum: 5}
	// A varying source gives each child its own band, fraction and angle.
	draws := []float64{0.1, 0.2, 0.3, 0.6, 0.7, 0.9}
	next := 0
	s.SetRandomSource(func() float64 {
		value := draws[next%len(draws)]
		next++
		return value
	})
	parent, _ := s.Get("pillar", gid)
	s.ApplyDamage("pillar", gid, parent.CurrentHP)
	if got := s.SpawnTemplePillarDeath("pillar", gid, skill, 1000); got != 5 {
		t.Fatalf("death summoned %d children, want 5", got)
	}
	summonRadius := parent.BodyRadius() + refs[2].BodyRadius + 30
	landed := map[[2]float64]bool{}
	for _, child := range s.MaterializedInstances("pillar") {
		if child.Gid == gid {
			continue
		}
		distance := math.Hypot(child.Spawn.X-parent.Spawn.X, child.Spawn.Z-parent.Spawn.Z)
		if distance <= 0 || distance >= summonRadius || child.SummonerGID != 0 {
			t.Fatalf("child %+v, %.1f from the pillar, want an independent summon inside %.1f", child.Spawn, distance, summonRadius)
		}
		landed[[2]float64{child.Spawn.X, child.Spawn.Z}] = true
	}
	if len(landed) < 2 {
		t.Fatal("the death summon stacked its children on one point")
	}
}
