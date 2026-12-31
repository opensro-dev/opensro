/*
===========================================================================
petgear_unique_test.go - bonus seals share one additional pet drop
===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

const (
	bonusPetFactor      = 0.10
	bonusPetMiss        = dropRollDomain - 1
	bonusPetParentID    = 50000
	bonusPetFirstClass  = 28 // D10 Star
	bonusPetRarity      = 2
	bonusPetUnique      = 3
	bonusPetTargetLevel = 20
	bonusPetSun         = "ITEM_COS_PET_COLLAR_10_SUN"
	bonusPetMoon        = "ITEM_COS_PET_COLLAR_10_MOON"
	bonusPetStar        = "ITEM_COS_PET_COLLAR_10_STAR"
)

/*
================
addBonusPetCollar

Use the real design identity for the slot selected by a zero draw.
================
*/
func addBonusPetCollar(t *testing.T, refs staticItemSource, code string) {
	t.Helper()
	degree, slot, ok := companion.GearByCodename(code)
	if !ok {
		t.Fatal("missing pet gear", code)
	}
	refs[code] = &enterworld.ItemRef{RefObjID: degree.Items[slot].ID, Codename: code, TypeIDs: [4]int64{3, 3, 9, 0}}
}

/*
================
TestUniquePetGearRollsBestFirst

Each missed tier gets one fresh chance at the next lower tier.
================
*/
func TestUniquePetGearRollsBestFirst(t *testing.T) {
	rt, _, c, _ := newCombatTestRuntime(t, 1)
	rt.AttackPetExpansion = true
	rt.PetGearDropFactor = bonusPetFactor
	refs := rt.deps.ItemReferences().(staticItemSource)
	var seals []grounditem.Item
	for tier, code := range []string{bonusPetStar, bonusPetMoon, bonusPetSun} {
		addBonusPetCollar(t, refs, code)
		parent := &enterworld.ItemRef{
			RefObjID: bonusPetParentID + uint32(tier), Codename: "PARENT_" + code, TypeIDs: [4]int64{3, 1, 6, 2},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"itemClass": float64(bonusPetFirstClass + tier), "rarity": bonusPetRarity}),
		}
		refs[parent.Codename] = parent
		seals = append(seals, grounditem.Item{RefObjID: parent.RefObjID, Codename: parent.Codename})
	}
	ctx := uniqueDropContext{owner: c.Name, now: rt.Now()}
	for misses, want := range []string{bonusPetSun, bonusPetMoon, bonusPetStar} {
		rt.DropRoll = bonusPetDraws(misses)
		got := rt.withUniquePetGear(c, seals, ctx)
		if len(got) != len(seals)+1 || got[len(seals)].Codename != want {
			t.Fatalf("%d misses: want one extra %s, got %+v", misses, want, got)
		}
	}
	rt.DropRoll = constantDropRoll(bonusPetMiss)
	if got := rt.withUniquePetGear(c, seals, ctx); !reflect.DeepEqual(got, seals) {
		t.Fatal("misses changed the original drops")
	}
	rt.DropRoll = dropRollSequence() // Any draw below fails the test.
	rt.PetGearDropFactor = 0
	rt.withUniquePetGear(c, seals, ctx)
	rt.PetGearDropFactor = bonusPetFactor
	rt.AttackPetExpansion = false
	rt.withUniquePetGear(c, seals, ctx)
}

/*
================
bonusPetDraws

Miss the specified number of factor rolls, then win and select the collar.
================
*/
func bonusPetDraws(misses int) func() (uint32, error) {
	return func() (uint32, error) {
		if misses > 0 {
			misses--
			return bonusPetMiss, nil
		}
		return 0, nil
	}
}

/*
================
TestUniquePetGearKillBudget

Changing only the bonus seal switch adds all three seals and one pet piece.
Any ordinary loot must survive, with the same pickup reservation.
================
*/
func TestUniquePetGearKillBudget(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, bonusPetTargetLevel)
	installLootReferences(t, rt)
	refs := rt.deps.ItemReferences().(staticItemSource)
	for _, code := range []string{"ITEM_COS_PET_COLLAR_09", "ITEM_COS_PET_COLLAR_09_STAR", "ITEM_COS_PET_COLLAR_09_MOON", "ITEM_COS_PET_COLLAR_09_SUN"} {
		addBonusPetCollar(t, refs, code)
	}
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", bonusPetUnique
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, bonusPetUnique
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true}
	rt.AttackPetExpansion, rt.PetGearDropFactor = true, 1
	rt.DropRoll = constantDropRoll(0)
	pose := monster.Pose{RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z}
	now := rt.Now().UnixMilli()
	base, _ := rt.planMonsterKillLoot(c, target, pose, now)
	rt.UniqueRules.SealDrops = true
	got, _ := rt.planMonsterKillLoot(c, target, pose, now)
	if len(got) != len(base)+enterworld.SealTiers+1 || !reflect.DeepEqual(got[:len(base)], base) {
		t.Fatalf("ordinary drops changed or wrong bonus count: %d before, %d after", len(base), len(got))
	}
	extra := got[len(base):]
	for suffix, count := range sealSuffixCounts(extra, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE", "_09_SUN") {
		if count != 1 {
			t.Errorf("bonus %s occurred %d times", suffix, count)
		}
	}
	for _, drop := range extra {
		if drop.OwnerJID != enterworld.ObjectIDForCharacter(c) || drop.DroppedBy != c.Name {
			t.Errorf("wrong owner on %s", drop.Codename)
		}
	}
}
