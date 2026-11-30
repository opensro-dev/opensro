/*
===========================================================================

temple_pillar_test.go - seeded kill-hook integration and summon references

===========================================================================
*/
package action

import (
	"math/rand/v2"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
TestTemplePillarKillHook

Drive the fatal kill-credit path with simulation entropy installed only
after the killed actor exists. Excluded kills must consume no entropy.
================
*/
func TestTemplePillarKillHook(t *testing.T) {
	cases := []struct {
		name                      string
		monsterLevel, killerLevel int
		rarity                    uint8
		inside, off, hit          bool
		rolls                     bool
	}{
		{"qualifying", 35, 35, 0, false, false, true, true},
		{"native 91 band lower window", 91, 77, 0, false, false, true, true},
		{"outside band", 34, 35, 0, false, false, true, false},
		{"outside window", 35, 58, 0, false, false, true, false},
		{"rarity", 35, 35, 1, false, false, true, false},
		{"instance", 35, 35, 0, true, false, true, false},
		{"off", 35, 35, 0, false, true, true, false},
		{"miss", 35, 35, 0, false, false, false, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(monster.EnvCap110Temple, "on")
			t.Setenv(monster.EnvForgottenWorldEntry, "on")
			code, _ := temple.PillarForKill(tc.monsterLevel, tc.killerLevel)
			if code == "" {
				code = temple.PillarCodenames()[0]
			}
			c := instanceWorldTestCharacter(21, "Killer")
			c.Level = testInt64(int64(tc.killerLevel))
			rt, clock := newInstanceWorldRuntime(t, c)
			rt.deps = templeEntryDeps{Dependencies: rt.deps}
			refs := map[uint32]monster.MonsterRef{
				1: {RefObjID: 1, Codename: "MOB_ENTRY_TEST_KILL", MaxHP: 100, Level: uint8(tc.monsterLevel), MonsterType: tc.rarity},
				2: {RefObjID: 2, Codename: code, MaxHP: 100,
					TemplePillarControls: &monster.TacticsControls{SightRange: 130, AggressType: 0}},
			}
			rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(refs, nil))
			admitInstanceWorldCharacter(t, rt, c, 1, instanceWorldTestStart)
			if tc.inside {
				lease := openInstanceWorldOrFail(t, rt, instanceWorldTestPartyDefinition, 0)
				if rt.TransferCharacterToInstance(testDivision, c, lease, instanceWorldTestEntry) != instance.Success {
					t.Fatal("instance fixture")
				}
			}
			lease, _ := rt.EntryPopulationLease(testDivision, c.Name)
			position := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
			gid, ok := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
				Division: testDivision, Population: lease, Codename: refs[1].Codename,
				Position: position, FixedPosition: true, NowMs: clock.NowMs(),
			})
			if !ok {
				t.Fatal("killed monster fixture")
			}
			rt.Monsters.ApplyDamage(testDivision, gid, 100000)
			target, _ := rt.Monsters.Get(testDivision, gid)
			rng := rand.New(rand.NewPCG(11, 29))
			draws := 0
			rt.Monsters.SetRandomSource(func() float64 {
				draws++
				if tc.hit {
					return rng.Float64() * temple.PillarProbability
				}
				return temple.PillarProbability + rng.Float64()*(1-temple.PillarProbability)
			})
			if tc.off {
				t.Setenv(monster.EnvCap110Temple, "on")
				t.Setenv(monster.EnvForgottenWorldEntry, "off")
			}
			rt.creditQuestKillInsideDoor(testDivision, c, target, monster.Pose{RegionID: position.RegionID, X: position.X, Y: position.Y, Z: position.Z}, clock.NowMs())
			count := 0
			for _, actor := range rt.Monsters.MaterializedInstances(testDivision) {
				if actor.Ref.Codename == code {
					count++
					if actor.Spawn.RegionID != position.RegionID || actor.Spawn.X != position.X || actor.Spawn.Y != position.Y || actor.Spawn.Z != position.Z {
						t.Fatalf("pillar did not land at killer: %+v", actor.Spawn)
					}
				}
			}
			want := 0
			if tc.rolls && tc.hit {
				want = 1
			}
			if count != want || (draws > 0) != tc.rolls {
				t.Fatalf("pillars %d, entropy draws %d; want %d, rolls %v", count, draws, want, tc.rolls)
			}
		})
	}
}

/*
================
TestTemplePillarSummonReferenceClosure
================
*/
func TestTemplePillarSummonReferenceClosure(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	code := temple.PillarCodenames()[0]
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, DefaultSkillIDs: [10]uint32{100}},
		2: {RefObjID: 2, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50"},
	}
	summon := monster.SummonSkill{Present: true}
	summon.Entries[0] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 4, Maximum: 6}
	summon.Entries[1] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 1, Maximum: 1}
	template, err := enterworld.WithMonsterSummonReferences(monster.TemplateFromParts(refs, nil),
		staticSkillSource{100: {ID: 100, Summon: summon}})
	if err != nil || len(template.SummonRefs) != 2 || template.SummonRefs[0] != 1 || template.SummonRefs[1] != 2 {
		t.Fatalf("summon closure %v, %v", template.SummonRefs, err)
	}
}

/*
================
TestTemplePillarFightsLikeAnyMonster

The pillar's authored tactics row is an ordinary combat profile, so
plan admission and execution treat it like any other monster: nothing
about the pillar codename refuses its authored skills.
================
*/
func TestTemplePillarFightsLikeAnyMonster(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	rt, clock, c, actor := newCombatTestRuntimeMonsterTuned(t, 100, 1, 0, func(ref *monster.MonsterRef) {
		ref.Codename = "MOB_GOD_PILLAR_TOGUI_35_50"
		ref.TemplePillarControls = &monster.TacticsControls{}
		ref.DefaultSkillIDs[0] = 2
	})
	before := enterworld.CurrentHP(c)
	for _, requested := range []uint32{0, 2} {
		if _, ok := rt.MonsterAttackPlan(actor, requested, simulation.AttackPick{}); !ok {
			t.Fatalf("pillar refused its authored skill %d", requested)
		}
	}
	out := rt.MonsterBasicAttack(testDivision, actor, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
	if !out.Accepted || enterworld.CurrentHP(c) == before {
		t.Fatal("pillar did not execute its authored attack")
	}
}

/*
================
TestTemplePillarDefeatSummonsNothing

Drive the same defeat queue as fatal hits, including duplicate defeat
notification. Death itself summons nothing: the pillar's summon skill
belongs to its combat AI while it lives.
================
*/
func TestTemplePillarDefeatSummonsNothing(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	c := instanceWorldTestCharacter(21, "PillarKiller")
	rt, clock := newInstanceWorldRuntime(t, c)
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100, DefaultSkillIDs: [10]uint32{100}, TemplePillarControls: &monster.TacticsControls{}},
		2: {RefObjID: 2, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", MaxHP: 50},
	}
	skill := monster.SummonSkill{Present: true}
	skill.Entries[0] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 4, Maximum: 6}
	skill.Entries[1] = monster.SummonEntry{RefObjID: 2, Grade: 1, Minimum: 1, Maximum: 1}
	rt.deps.(*enterworld.Deps).Skills = staticSkillSource{100: {ID: 100, Summon: skill}}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(refs, nil))
	admitInstanceWorldCharacter(t, rt, c, 1, instanceWorldTestStart)
	lease, _ := rt.EntryPopulationLease(testDivision, c.Name)
	gid, spawned := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
		Division: testDivision, Population: lease, Codename: refs[1].Codename,
		Position: instanceWorldTestStart, FixedPosition: true, NowMs: clock.NowMs(),
	})
	if !spawned {
		t.Fatal("pillar fixture")
	}
	rt.Monsters.SetRandomSource(func() float64 { return 0 })
	rt.Monsters.ApplyDamage(testDivision, gid, refs[1].MaxHP)
	rt.queueMonsterDefeat(testDivision, gid, clock.NowMs())
	rt.queueMonsterDefeat(testDivision, gid, clock.NowMs())
	children := 0
	for _, actor := range rt.Monsters.MaterializedInstances(testDivision) {
		if actor.Ref.RefObjID == 2 {
			children++
		}
	}
	if children != 0 {
		t.Fatalf("defeat produced %d children, want none", children)
	}
}
