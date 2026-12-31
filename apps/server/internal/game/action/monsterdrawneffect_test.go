/*
===========================================================================

monsterdrawneffect_test.go - self effects a monster draws like an attack

The shipped monsters whose self effect no AI row holds back, driven through
the monster leg and the action tick as production does: the effect comes
among the attacks, runs its time before another of its groups may start, and
never sends its monster home.

===========================================================================
*/

package action

import (
	"math/rand"
	"sync"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// Long enough for every drawn effect to come more than once.
	drawnFightSeconds = 150
	drawnSeed         = 11

	elderEffect       = 35485
	elderEffectLast   = 35490
	elderMagical      = 20
	elderEffectMs     = 15000
	devilDogEffect    = 35115
	questSoldierBuff  = 10461
	priestOnlyEffect  = 36286
	madGeneralPhase   = 34953
	bastetConditioned = 34555
	wolfConditioned   = 10498
)

/*
================
drawAtRandom

The monster leg's choices from one seeded source, safe on its worker pool.
================
*/
func drawAtRandom(ops *simulation.MonsterMoverOps) {
	var mu sync.Mutex
	source := rand.New(rand.NewSource(drawnSeed))
	ops.Rand = func() float64 {
		mu.Lock()
		defer mu.Unlock()
		return source.Float64()
	}
}

/*
================
drawnFight

What a fight showed: the most copies of the effect the monster carried at
once, how many it began, and whether one was cut short or the monster left.
================
*/
type drawnFight struct {
	most, began int
	cutShort    bool
	wentHome    bool
	last        monster.SelfEffect
}

/*
================
watchDrawnFight
================
*/
func watchDrawnFight(f helperFight, skill uint32) drawnFight {
	seen := map[uint32]monster.SelfEffect{}
	var out drawnFight
	for range drawnFightSeconds * effectTicksPerSecond {
		f.c.CurrentHP = testInt64(helperFighterHP)
		f.run(1)
		live, _ := f.rt.Monsters.Get(testDivision, f.boss.Gid)
		held := map[uint32]bool{}
		for _, effect := range live.SelfEffects {
			if effect.Token == 0 || effect.SkillID != skill {
				continue
			}
			held[effect.Token] = true
			seen[effect.Token], out.last = effect, effect
		}
		for token, effect := range seen {
			if !held[token] && effect.UntilMs > f.clock.NowMs() {
				out.cutShort = true
			}
		}
		out.most = max(out.most, len(held))
		mover, _ := f.rt.Monsters.Mover(testDivision, f.boss.Gid)
		out.wentHome = out.wentHome || mover.Mode() == monster.MoverReturning
	}
	out.began = len(seen)
	return out
}

/*
================
TestShippedMonstersDrawTheirSelfEffects

Every shipped monster that owns such an effect draws it, keeps fighting, and
lets it run out. Only an effect of no group stands beside itself.
================
*/
func TestShippedMonstersDrawTheirSelfEffects(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	refs := monster.LoadMonsterRefs(dir)
	published := enterworld.NewTextdataSkills(dir)
	drawn := map[uint32]uint32{}
	for id, ref := range refs {
		if skill := drawnSelfEffect(ref, published); skill != 0 {
			drawn[skill] = id
		}
	}
	for skill := uint32(elderEffect); skill <= elderEffectLast; skill++ {
		if drawn[skill] == 0 {
			t.Errorf("no Togui Elder draws %d", skill)
		}
	}
	for _, skill := range []uint32{devilDogEffect, questSoldierBuff, priestOnlyEffect} {
		if drawn[skill] == 0 {
			t.Errorf("nobody draws %d", skill)
		}
	}
	for _, skill := range []uint32{madGeneralPhase, bastetConditioned, wolfConditioned} {
		if drawn[skill] != 0 {
			t.Errorf("%s draws %d, which waits for its own time", refs[drawn[skill]].Codename, skill)
		}
	}
	for skill, ref := range drawn {
		t.Run(refs[ref].Codename, func(t *testing.T) {
			t.Parallel()
			f := newHelperFight(t, refs, published, ref, 0)
			drawAtRandom(f.ops)
			got := watchDrawnFight(f, skill)
			row, _ := published.SkillByID(skill)
			stacks := row.MonsterSelfEffect.Overlap == 0
			if got.began < 2 || got.cutShort || got.wentHome || !stacks && got.most != 1 {
				t.Errorf("%d: %+v", skill, got)
			}
			if got.last.UntilMs-got.last.StartedAtMs != int64(row.EffectDurationMs) {
				t.Errorf("%d lasts %d ms, want %d", skill, got.last.UntilMs-got.last.StartedAtMs, row.EffectDurationMs)
			}
		})
	}
}

/*
================
drawnSelfEffect

The self effect a monster's weighted choice may draw, or 0.
================
*/
func drawnSelfEffect(ref monster.MonsterRef, published enterworld.SkillDataSource) uint32 {
	if ref.Structure || ref.TemplePillar() || !ref.RewardActionPinned {
		return 0
	}
	for _, id := range ref.DefaultSkillIDs {
		row, ok := published.SkillByID(id)
		if ok && id != 0 && row.MonsterSelfEffect.Pinned && row.AIWeight != 0 && monsterAttackRowUsable(monster.Instance{Ref: ref}, row) {
			return id
		}
	}
	return 0
}

/*
================
TestTheElderStrengthensTheWholeFight

The first and last strength, on the serial leg and on the worker pool: the
elder and the monster beside it gain the authored magical damage together,
each under a token of its own.
================
*/
func TestTheElderStrengthensTheWholeFight(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	refs := monster.LoadMonsterRefs(dir)
	published := enterworld.NewTextdataSkills(dir)
	for _, tc := range []struct {
		boss    string
		skill   uint32
		workers int
	}{{"MOB_GOD_TOGUI_TOGUIELDER_A1", elderEffect, 0}, {"MOB_GOD_TOGUI_TOGUIELDER_C2", elderEffectLast, 2}} {
		t.Run(tc.boss, func(t *testing.T) {
			f := newHelperFight(t, refs, published, refByCodename(t, refs, tc.boss), tc.workers)
			drawAtRandom(f.ops)
			at := monster.Pose{RegionID: helperRegion, X: 960, Y: 20, Z: 960}
			comrade, err := f.rt.Monsters.DevelopmentCreateLeader(testDivision, refByCodename(t, refs, comradeCodename), at, f.clock.NowMs())
			if err != nil {
				t.Fatal(err)
			}
			runUntilEffect(t, f, tc.skill, drawnFightSeconds)
			own, shared := damageEffect(f, f.boss.Gid, tc.skill), damageEffect(f, comrade.Gid, tc.skill)
			if own.First != 0 || own.Second != elderMagical || own.UntilMs-own.StartedAtMs != elderEffectMs {
				t.Fatalf("the elder carries %+v", own)
			}
			if shared.Second != elderMagical || shared.UntilMs != own.UntilMs || shared.Token == own.Token {
				t.Fatalf("the comrade carries %+v beside %+v", shared, own)
			}
		})
	}
}

/*
================
TestARunningEffectIsNeverRestarted

With the effect still running, the elder's cast plays and attaches nothing,
and a Devil Dog, whose effect asks for no target, is told to choose again.
================
*/
func TestARunningEffectIsNeverRestarted(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	refs := monster.LoadMonsterRefs(dir)
	published := enterworld.NewTextdataSkills(dir)
	cast := func(f helperFight, skill uint32) simulation.MonsterAttackResult {
		return f.rt.MonsterBasicAttack(testDivision, f.boss, enterworld.ObjectIDForCharacter(f.c), skill, f.clock.NowMs())
	}
	carry := func(f helperFight, skill uint32) monster.SelfEffect {
		now := f.clock.NowMs()
		row, _ := published.SkillByID(skill)
		effect := monster.SelfEffect{SkillID: skill, Token: 9001, Tag: row.MonsterSelfEffect.Tag, First: 1, StartedAtMs: now, UntilMs: now + 60000, Overlap: row.MonsterSelfEffect.Overlap}
		if !f.rt.Monsters.InstallMonsterSelfEffect(testDivision, f.boss.Gid, effect, now) {
			t.Fatal("the first effect was refused")
		}
		return effect
	}

	elder := newHelperFight(t, refs, published, refByCodename(t, refs, "MOB_GOD_TOGUI_TOGUIELDER_A1"), 0)
	running := carry(elder, elderEffect)
	if got := cast(elder, elderEffect); !got.Accepted {
		t.Fatalf("the elder's cast was refused: %+v", got)
	}
	row, _ := published.SkillByID(elderEffect)
	released := elder.rt.advanceMonsterCasts(elder.clock.NowMs() + int64(row.ActionCastingTimeMs) + 1)
	if len(released) != 1 || len(released[0].Frames) != 1 || released[0].Frames[0].Opcode == wire.OpAttachedEffect {
		t.Fatalf("the release carried %+v", released)
	}
	if held := damageEffect(elder, elder.boss.Gid, elderEffect); held != running {
		t.Fatalf("the running effect became %+v", held)
	}

	dog := newHelperFight(t, refs, published, refByCodename(t, refs, "MOB_JUPITER_VAMPIRE_DEVILDOG"), 0)
	running = carry(dog, devilDogEffect)
	if got := cast(dog, devilDogEffect); got.Accepted || got.Refusal != simulation.MonsterAttackCommandRejected {
		t.Fatalf("the dog's second effect: %+v", got)
	}
	if held := damageEffect(dog, dog.boss.Gid, devilDogEffect); held != running {
		t.Fatalf("the running effect became %+v", held)
	}
}

/*
================
TestASelfEffectAgainstAPetLandsOnTheMonster

A monster that fights a pet still strengthens itself, prepared or at once.
================
*/
func TestASelfEffectAgainstAPetLandsOnTheMonster(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	published := enterworld.NewTextdataSkills(gamedatatest.TextdataDir(t))
	for _, skill := range []uint32{elderEffect, devilDogEffect} {
		rt, clock, c, m := newPetCombatRuntime(t, 1000, attackPetBand)
		row, ok := published.SkillByID(skill)
		if !ok {
			t.Fatal("missing row", skill)
		}
		rt.deps.SkillData().(staticSkillSource)[skill] = row
		m.Ref.DefaultSkillIDs = [10]uint32{skill}
		m.Nest.HasRarityOverride = false
		rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{m.Ref.RefObjID: m.Ref}, []monster.NestRow{m.Nest}))
		rt.Monsters.SetTimeSource(clock.Now)
		rt.Monsters.StartDivision(testDivision)
		rt.Monsters.AdvancePopulation(clock.NowMs())
		m = rt.Monsters.InstancesInRegions(testDivision, []uint16{m.Spawn.RegionID})[0]
		result := rt.MonsterBasicAttack(testDivision, m, c.ActiveCOS.GID, skill, clock.NowMs())
		if !result.Accepted {
			t.Fatalf("%d against a pet: %+v", skill, result)
		}
		rt.advanceMonsterCasts(clock.NowMs() + int64(row.ActionCastingTimeMs) + 1)
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		if live.SelfEffects[0].SkillID != skill && live.SelfEffects[1].SkillID != skill {
			t.Fatalf("%d: the monster carries %+v", skill, live.SelfEffects)
		}
	}
}
