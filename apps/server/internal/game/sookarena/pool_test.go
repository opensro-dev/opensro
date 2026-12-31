/*
===========================================================================

pool_test.go - combat eligibility and the installed encounter closure

===========================================================================
*/
package sookarena

import (
	"math"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

/*
================
TestArenaExperienceBudget
================
*/
func TestArenaExperienceBudget(t *testing.T) {
	boss := monster.Instance{Ref: monster.MonsterRef{MonsterType: 3, MaxHP: 20000}}
	if Experience(boss, 100) != 100 {
		t.Fatal("field boss reward changed")
	}
	boss.Arena = true
	if Experience(boss, 100) != 25 || Experience(boss, 7) != 1 || Experience(boss, math.MaxInt64) != math.MaxInt64/4 {
		t.Fatal("boss reward did not follow its HP share")
	}
	boss.Ref.MonsterType = 0
	if Experience(boss, 100) != 500 || Experience(boss, math.MaxInt64) != math.MaxInt64 {
		t.Fatal("wave reward changed")
	}
}

/*
================
TestPoolRejectsNonCombatActors
================
*/
func TestPoolRejectsNonCombatActors(t *testing.T) {
	ref := monster.MonsterRef{RefObjID: 1, Codename: "MOB_TEST", Level: 10, MaxHP: 100, ExpToGive: 100, CombatPinned: true, RewardActionPinned: true, RunSpeed: 20, ModelPath: "char/test.bsr", DefaultSkillIDs: [10]uint32{1}}
	refs := []monster.MonsterRef{ref}
	for _, change := range []func(*monster.MonsterRef){func(r *monster.MonsterRef) { r.TrainingDummy = true }, func(r *monster.MonsterRef) { r.Structure = true }, func(r *monster.MonsterRef) { r.ExpToGive = 0 }, func(r *monster.MonsterRef) { r.RunSpeed = 0 }, func(r *monster.MonsterRef) { r.DefaultSkillIDs = [10]uint32{} }, func(r *monster.MonsterRef) { r.ModelPath = "" }} {
		bad := ref
		change(&bad)
		refs = append(refs, bad)
	}
	pool := BuildPool(refs)
	if len(pool.Normal) != 1 || len(pool.Normals(10)) != 1 || len(pool.Normals(20)) != 1 || len(pool.Normals(9)) != 0 {
		t.Fatal("eligibility or level ceiling")
	}
}

/*
================
TestPoolExcludesCTFMonsters
================
*/
func TestPoolExcludesCTFMonsters(t *testing.T) {
	ref := monster.MonsterRef{RefObjID: 1, Codename: "MOB_CH_TEST", Level: 85, MaxHP: 100, ExpToGive: 100, CombatPinned: true, RewardActionPinned: true, RunSpeed: 20, ModelPath: "char/test.bsr", DefaultSkillIDs: [10]uint32{1}}
	refs := []monster.MonsterRef{ref}
	for _, code := range []string{"MOB_EV_WOLF", "MOB_EV_RAVEN", "MOB_EV_PENGUIN", "MOB_EV_KANGAROO", "MOB_EV_JINN", "MOB_QT_01_ROCKY_CLON2"} {
		for _, kind := range []uint8{0, 3} {
			event := ref
			event.Codename, event.MonsterType = code, kind
			refs = append(refs, event)
		}
	}
	pool := BuildPool(refs)
	if len(pool.Normal) != 1 || pool.Normal[0].Codename != ref.Codename || len(pool.Unique) != 0 {
		t.Fatal("CTF references entered the survival encounter pool")
	}
}

/*
================
TestPoolExcludesCaveGenerals

A stage takes the highest boss at or below its level, so one general in the
pool would stand in for the field unique of that stage.
================
*/
func TestPoolExcludesCaveGenerals(t *testing.T) {
	unique := monster.MonsterRef{RefObjID: 1, Codename: "MOB_CH_TEST", Level: 85, MaxHP: 100, ExpToGive: 100, MonsterType: 3, CombatPinned: true, RewardActionPinned: true, RunSpeed: 20, ModelPath: "char/test.bsr", DefaultSkillIDs: [10]uint32{1}}
	general := unique
	general.RefObjID, general.Codename, general.Level = 2, "MOB_SIEGE_DUNGEON_HYEONGCHEON_090", 90
	boss, ok := BuildPool([]monster.MonsterRef{unique, general}).Boss(90)
	if !ok || boss.Codename != unique.Codename {
		t.Fatalf("level 90 boss = %q (%v), want the field unique", boss.Codename, ok)
	}
}

/*
================
TestInstalledPoolHasEncountersAcrossNativeLevels
================
*/
func TestInstalledPoolHasEncountersAcrossNativeLevels(t *testing.T) {
	// The runtime pool reads rt.Monsters, whose template always carries the
	// tomb actors while the arena is on (enterworld/devdeps.go: WithQinShiTomb
	// or WithQinShiArenaRefs). They are the only installed 91-94 normals, so a
	// pool without them tests a world the arena never runs in.
	dir := gamedatatest.TextdataDir(t)
	template, err := monster.LoadTemplate(dir).WithQinShiArenaRefs(dir)
	if err != nil {
		t.Fatal(err)
	}
	pool := BuildPool(template.CreatableRefs())
	for _, level := range []int{1, 20, 40, 60, 80, 90} {
		if len(pool.Normals(level)) == 0 {
			t.Fatalf("level %d has no encounters", level)
		}
		boss, ok := pool.Boss(level)
		if (level >= 20 && !ok) || (ok && int(boss.Level) > level) {
			t.Fatalf("level %d invalid boss %+v", level, boss)
		}
	}
	for _, playerLevel := range []int{20, 40, 60, 80, 90} {
		for stage := 0; stage < 5; stage++ {
			low, target := StageBounds(playerLevel, stage)
			refs := pool.StageNormals(playerLevel, stage)
			if len(refs) == 0 {
				t.Fatalf("player level=%d stage=%d no encounters", playerLevel, stage)
			}
			for _, ref := range refs {
				if int(ref.Level) > target || int(ref.Level) < low {
					t.Fatalf("level %d exceeds encounter target %d", ref.Level, target)
				}
			}
		}
	}
	t.Logf("eligible normal=%d unique=%d", len(pool.Normal), len(pool.Unique))
}

/*
================
TestArenaTombPoolUsesRegularSpeciesAndStageBounds
================
*/
func TestArenaTombPoolUsesRegularSpeciesAndStageBounds(t *testing.T) {
	seed := monster.TemplateFromParts(map[uint32]monster.MonsterRef{1: {RefObjID: 1}}, nil)
	refs, err := seed.WithQinShiArenaRefs("")
	if err != nil {
		t.Fatal(err)
	}
	pool := BuildPool(refs.CreatableRefs())
	if len(pool.Normal) != 30 || len(pool.Unique) != 0 {
		t.Fatalf("normal=%d unique=%d", len(pool.Normal), len(pool.Unique))
	}
	low, high := 1000, 0
	for _, ref := range pool.Normal {
		low, high = min(low, int(ref.Level)), max(high, int(ref.Level))
	}
	if low != 81 || high != 100 {
		t.Fatalf("cave levels %d..%d", low, high)
	}
	for stage := range 5 {
		low, high := StageBounds(90, stage)
		selected := pool.StageNormals(90, stage)
		if len(selected) == 0 {
			t.Fatalf("stage %d empty", stage+1)
		}
		for _, ref := range selected {
			if int(ref.Level) < low || int(ref.Level) > high {
				t.Fatal("cave monster exceeds stage bounds")
			}
		}
	}
}

/*
================
TestDegreeTenStages
================
*/
func TestDegreeTenStages(t *testing.T) {
	p := Pool{Normal: []monster.MonsterRef{{Level: 99}, {Level: 100}}, Unique: []monster.MonsterRef{{RefObjID: 1, Level: 90, MonsterType: 3}}}
	if b, ok := p.StageBoss(91, 4); !ok || b.Level != 95 {
		t.Fatalf("first raised boss = %d, present = %t", b.Level, ok)
	}
	for stage := range 5 {
		low, high := StageBounds(100, stage)
		b, ok := p.StageBoss(100, stage)
		if !ok || int(b.Level) != high {
			t.Fatalf("stage %d boss %d", stage, b.Level)
		}
		if stage < 3 {
			continue
		}
		rows := p.StageNormals(100, stage)
		if len(rows) != 4 {
			t.Fatalf("stage %d got %d references", stage, len(rows))
		}
		for i, r := range rows {
			if int(r.Level) != low+i {
				t.Fatal(stage, r.Level)
			}
		}
	}
	if p.Normal[1].Level != 100 || p.Unique[0].Level != 90 {
		t.Fatal("mutated field template")
	}
	p.Unique = append(p.Unique, monster.MonsterRef{RefObjID: 2, Level: 102, MonsterType: 3})
	if b, ok := p.StageBoss(100, 4); !ok || b.Level != 102 {
		t.Fatal("ignored installed boss")
	}
}

func TestPoolExcludesRocAndCursedMonsters(t *testing.T) {
	ref := monster.MonsterRef{RefObjID: 1, Codename: "MOB_RM_ROCKY", Level: 88, MaxHP: 18722, ExpToGive: 100, CombatPinned: true, RewardActionPinned: true, RunSpeed: 20, ModelPath: "char/test.bsr", DefaultSkillIDs: [10]uint32{1}}
	refs := []monster.MonsterRef{ref}
	ref.Codename, ref.Level, ref.MonsterType, ref.RefObjID = "MOB_RM_TAHOMET", 90, 3, 2
	refs = append(refs, ref)
	for _, code := range []string{"MOB_RM_ROC", "MOB_RM_ROC_CLON", "MOB_RM_TAHOMET_ROC", "MOB_RM_GUARDROCKY", "MOB_RM_GUARDROCKY_LEADER", "MOB_RM_WINGTRIBEDUKE", "MOB_JUPITER_BAAL_CURSING_WATCH", "MOB_JUPITER_CURSING_FANATICISM", "MOB_SKYTEMPLE_D_JUPITER_BAAL_CURSING_FANATICISM", "MOB_GOD_GHOST_CURSE_A1", "MOB_AUTOMOB"} {
		for _, kind := range []uint8{0, 3} {
			ref.Codename, ref.Level, ref.MonsterType, ref.RefObjID = code, 100, kind, uint32(len(refs)+1)
			refs = append(refs, ref)
		}
	}
	p := BuildPool(refs)
	if len(p.Normal) != 1 || p.Normal[0].Codename != "MOB_RM_ROCKY" || len(p.Unique) != 1 {
		t.Fatal("unexpected arena pool")
	}
	if b, ok := p.StageBoss(100, 4); !ok || b.Codename != "MOB_RM_TAHOMET" || b.Level != 104 {
		t.Fatalf("unexpected final boss %s level %d", b.Codename, b.Level)
	}
}
