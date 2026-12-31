/*
===========================================================================
petbalance_test.go - native survival against same-level party giants.

Retail default attacks use their normal midpoint roll, without criticals,
passives or shields. Pet HP is the native per-level characterdata row,
equal across species (issue #2567); what separates the species in combat
is their defense, so the survival gap runs Bear > Wolf > Penguin = Raven.
This is a benchmark, not a per-hit override.
===========================================================================
*/
package action

import (
	"fmt"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"testing"
)

/*
================
TestPetPartyGiantSurvival
================
*/
func TestPetPartyGiantSurvival(t *testing.T) {
	items, skills := shippedItems(t), shippedSkills(t)
	items.ApplyAttackPetProfiles()
	for i, lv := range []uint8{10, 20, 40, 60, 80, 90} {
		names := []string{"MOB_CH_YEOHA", "MOB_CH_CHAKJI", "MOB_OA_REDSCORPION", "MOB_KK_YETI_CLON", "MOB_RM_WINGTRIBE", "MOB_RM_TAHOMET"}
		mob, ok := items.CharacterRefByCodename(names[i])
		if !ok {
			t.Fatal(names[i])
		}
		skill, ok := skills.SkillByID(mob.Parameters.DefaultSkillIDs[0])
		if !ok {
			t.Fatal("missing default attack", names[i])
		}
		attacker, err := combat.MonsterStats(mob.Parameters)
		if err != nil {
			t.Fatal(err)
		}
		// Equal native HP across species (issue #2567): the survival
		// order comes from defense alone, so the bear outlives the wolf
		// and the wolf outlives the two equal-defense birds.
		survival := map[string]uint32{}
		for _, code := range []string{"BEAR", "WOLF", "PENGUIN", "RAVEN"} {
			name := fmt.Sprintf("COS_P_%s_%03d", code, lv)
			pet, ok := items.CharacterRefByCodename(name)
			if !ok {
				t.Fatal(name)
			}
			defender, err := cosCombatStats(pet, &domain.CharacterCOS{Level: lv, Satiety: 10000}, nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			result, err := combat.ResolveMonster(attacker, defender, skill.Attack, func() (uint32, error) { return 16384, nil })
			if err != nil {
				t.Fatal(err)
			}
			result = combat.FinishImpact(result, combat.ImpactTail{Percent: 100, MonsterAttacker: true, AttackerRarity: 0x14, Attack: true})
			if result.Damage == 0 {
				t.Fatal("benchmark dealt no damage")
			}
			survival[code] = (pet.MaxHP + result.Damage - 1) / result.Damage
		}
		if !(survival["BEAR"] > survival["WOLF"] && survival["WOLF"] > survival["PENGUIN"] && survival["PENGUIN"] == survival["RAVEN"]) {
			t.Errorf("level %d survival order %v, want Bear > Wolf > Penguin = Raven", lv, survival)
		}
	}
}

/*
================
TestPetGearHealthProjection
================
*/
func TestPetGearHealthProjection(t *testing.T) {
	items := shippedItems(t)
	items.ApplyAttackPetProfiles()
	rt, _, c, _ := newCombatTestRuntime(t, 100)
	equipShippedPet(t, rt, c, items, "COS_P_WOLF_090")
	c.ActiveCOS.Level = 90
	rt.AttackPetExpansion = true
	bare, _ := rt.cosReference(c.ActiveCOS, nil)
	for _, d := range companion.D.Gear {
		for i, g := range d.Items {
			c.ActiveCOS.Training.Gear[i] = domain.PetGear{RefObjID: g.ID}
		}
		geared, _ := rt.cosReference(c.ActiveCOS, nil)
		want := [...]uint32{44166, 48898, 53630, 58362, 63094, 67826, 72559, 77291, 80840, 92670}[d.Degree-1]
		if geared.MaxHP != want || geared.Parameters.MaxHP != want {
			t.Fatalf("D%d max HP=%d/%d, want %d", d.Degree, geared.MaxHP, geared.Parameters.MaxHP, want)
		}
	}
	rt.AttackPetExpansion = false
	off, _ := rt.cosReference(c.ActiveCOS, nil)
	if off.MaxHP != bare.MaxHP {
		t.Fatal("gear changed expansion-off health")
	}
}

/*
================
TestPetGearHealthChangesDoNotCreateHealing
================
*/
func TestPetGearHealthChangesDoNotCreateHealing(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	bare, _ := rt.cosReference(c.ActiveCOS, nil)
	c.ActiveCOS.CurrentHP = bare.MaxHP / 2
	before := c.ActiveCOS.CurrentHP
	gear := companion.D.Gear[8].Items[0]
	grantGear(t, rt, c, gear.ID)
	row, _ := bagItem(c, gear.Codename)
	train(rt, c, petTrainingEquip, uint8(row.Slot))
	worn, _ := rt.cosReference(c.ActiveCOS, nil)
	if worn.MaxHP != (bare.MaxHP*135+50)/100 || c.ActiveCOS.CurrentHP != before {
		t.Fatal("equipping failed to raise capacity without healing")
	}
	c.ActiveCOS.CurrentHP = worn.MaxHP
	train(rt, c, petTrainingUnequip, 0)
	if c.ActiveCOS.CurrentHP != bare.MaxHP {
		t.Fatal("removing gear left HP above its maximum")
	}
}
