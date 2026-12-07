/*
===========================================================================

sookarena_stage_test.go - Solo Survival stage admission, defenses and pet skills

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/sookarena"
)

/*
================
TestSookBuildDamage
================
*/
func TestSookBuildDamage(t *testing.T) {
	for _, tc := range []struct {
		model     string
		intellect int64
		want      uint32
	}{
		{"CHAR_CH_TEST", 49, 100},
		{"CHAR_CH_TEST", 50, 100},
		{"CHAR_CH_TEST", 51, 80},
		{"CHAR_EU_TEST", 49, 80},
		{"CHAR_EU_TEST", 51, 64},
	} {
		c := instanceWorldTestCharacter(11, "Survivor")
		strength := int64(50)
		c.ModelCodename, c.Strength, c.Intellect = tc.model, &strength, &tc.intellect
		rt, clock := sookFixture(t, c)
		now := clock.Now().UnixMilli()
		hit := combat.Result{Damage: 101, PhysicalDamage: 50, MagicalDamage: 51}
		if got := rt.sookDamageBoost(testDivision, c.Name, hit, now); got != hit {
			t.Fatalf("outside arena: %+v", got)
		}
		rt.enterSookArena(testDivision, c)
		hp := int64(100)
		c.CurrentHP = &hp
		owner := rt.newPlayerAbnormalOwner(testDivision, c, now)
		impact := rt.strikePlayerInDoor(playerStrike{division: testDivision, victim: c, owner: owner, now: now, formulas: []combat.Result{{Damage: 100}}})
		if impact.impacts[0].Damage != tc.want || *c.CurrentHP != 100-int64(tc.want) {
			t.Fatalf("direct damage: want %d, got %+v HP %d", tc.want, impact.impacts, *c.CurrentHP)
		}
		hp = 100
		c.CurrentHP = &hp
		owner.Hit(999, false, 100, 0, abnormal.Poison)
		if *c.CurrentHP != 100-int64(tc.want) {
			t.Fatalf("periodic damage: want %d, HP %d", tc.want, *c.CurrentHP)
		}
		for _, surge := range []uint32{1, 2} {
			if surge > 1 {
				run := rt.sookRun(testDivision, c)
				run.program.DamageUntil, run.program.DamageMultiplier = now+1000, surge
			}
			got := rt.sookDamageBoost(testDivision, c.Name, hit, now)
			factor := 100 * surge
			if got.Damage != 101*factor/100 || got.PhysicalDamage != 50*factor/100 || got.MagicalDamage != 51*factor/100 {
				t.Fatalf("%s INT %d surge %d: %+v", tc.model, tc.intellect, surge, got)
			}
		}
	}
}

/*
================
TestSookGMStageAdmission
================
*/
func TestSookGMStageAdmission(t *testing.T) {
	for stage := 2; stage <= sookarena.StageCount; stage++ {
		c := instanceWorldTestCharacter(11, "StageTester")
		rt, _ := sookFixture(t, c)
		normal := rt.sookTalkOptions(sookarena.NPC, false)
		gm := rt.sookTalkOptions(sookarena.NPC, true)
		if len(normal) != 1 || len(gm) != 5 || gm[stage-1].SookStage != stage {
			t.Fatal("incorrect stage choices", stage)
		}
		rt.enterSookStage(testDivision, c, stage)
		if c.SookArenaActive || sookEntries(rt, c) != 0 {
			t.Fatal("ordinary character entered GM stage")
		}
		c.GMPrivilege = true
		rt.enterSookStage(testDivision, c, stage)
		run := rt.sookRun(testDivision, c)
		if run == nil || run.program.Phase(0) != stage-1 || run.program.Unique != stage-1 || sookEntries(rt, c) != 0 || c.SookChest.Stage != 0 {
			t.Fatal("incorrect GM starting stage or rewards", stage)
		}
	}
}

/*
================
TestSookHandicapBoardLifecycle
================
*/
func TestSookHandicapBoardLifecycle(t *testing.T) {
	run := &sookArenaRun{ownerID: 11}
	for _, mask := range []uint8{1, 2, 3} {
		frames := run.setHandicap(mask)
		row := frames[len(frames)-1]
		if row.Opcode != wire.OpParamJobStart || binary.LittleEndian.Uint32(row.Payload[8:]) != sookPowerRefBase|0x10|uint32(mask) {
			t.Fatalf("mask %d: %+v", mask, row)
		}
		if mask > 1 && (len(frames) != 2 || frames[0].Opcode != wire.OpParamJobEnd) {
			t.Fatal("old handicap retained")
		}
		if len(run.setHandicap(mask)) != 0 {
			t.Fatal("duplicate handicap")
		}
	}
	end := sookPowerEnds(run, 0, true)
	if len(end) != 1 || end[0].Opcode != wire.OpParamJobEnd || run.handicap != 0 {
		t.Fatal("handicap survived exit")
	}
}

/*
================
TestSookStageResumePublishesOnlySummonedPetSkills
================
*/
func TestSookStageResumePublishesOnlySummonedPetSkills(t *testing.T) {
	c := instanceWorldTestCharacter(11, "PetCheckpoint")
	rt, clock := sookFixture(t, c)
	rt.enterSookArena(testDivision, c)
	petRuntime, _, wolf := petGrowthFixture(t)
	rt.deps.(*enterworld.Deps).Items = petRuntime.deps.ItemReferences()
	rt.AttackPetExpansion = true
	c.ActiveCOS = wolf
	wolf.Level = 90
	wolf.Training.BonusPoints = 10
	skill := companion.SkillsForPet(wolf)[0]
	if err := companion.Learn(wolf, skill.ID); err != "" {
		t.Fatal(err)
	}
	c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: 20, Summon: &domain.CharacterCOS{Codename: "COS_P_BEAR_090", Level: 90, CurrentHP: 100}})
	run := rt.sookRun(testDivision, c)
	run.program.Started = clock.Now().UnixMilli() - 300000
	run.program.StageStarted = run.program.Started
	run.program.Kills = 1
	rt.advanceSookArena(clock.Now().UnixMilli())
	rt.HandleArenaDecision(testDivision, c, append([]byte{arenaContinue}, c.SookChest.ID...))
	var profiles []uint32
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		for _, f := range frames {
			if f.Opcode == wire.OpPetTrainingState {
				profiles = append(profiles, binary.LittleEndian.Uint32(f.Payload))
			}
		}
	}
	clock.now = clock.now.Add(15 * time.Second)
	rt.advanceSookArena(clock.Now().UnixMilli())
	if len(profiles) != 1 || profiles[0] != wolf.GID {
		t.Fatalf("stage resume sent pet profiles %v, want only %d", profiles, wolf.GID)
	}
	train(rt, c, petTrainingUse, skill.ID)
	if c.ActiveCOS.Training.Queued != skill.ID {
		t.Fatalf("stage 2 refused learned pet skill %d", skill.ID)
	}
}
