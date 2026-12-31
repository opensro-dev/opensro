/*
===========================================================================

combatpet_recovery_test.go - combat pet recovery across item and mode changes

===========================================================================
*/

package action

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
)

/*
==================
TestCombatPetRecoveryAmount

Base HP is the pet's own level row; max HP is its effective max (gear,
Spirit, fellow bonuses); only the base share gains half the gear bonus.
A pet with no row heals the max share alone.
==================
*/
func TestCombatPetRecoveryAmount(t *testing.T) {
	for _, c := range []struct {
		kit    string
		baseHP uint32
		hp     uint32
		gear   float64
		want   int64
	}{
		{"01", 39_434, 39_434, 0, 1104},
		{"02", 39_434, 39_434, 0, 2366},
		{"03", 39_434, 39_434, 0, 3116},
		{"03", 10_260, 10_260, 0, 810},
		{"03", 53_184, 53_184, 0, 4202},
		{"03", 39_434, 157_736, 300, 8972},
		{"01", 39_434, 157_736, 300, 3234},
		{"02", 39_434, 157_736, 300, 6862},
		{"03", 39_434, 114_000, 189, 6805},
		{"01", 360, 360, 0, 10},
		{"03", 0, 1000, 0, 20},
	} {
		if got := combatPetPotionHP("ITEM_ETC_COS_HP_POTION_"+c.kit, c.baseHP, c.hp, c.gear); got != c.want {
			t.Errorf("kit %s, base HP %d, max HP %d: recovered %d, want %d", c.kit, c.baseHP, c.hp, got, c.want)
		}
	}
}

/*
==================
TestCombatPetKitShareHoldsAcrossLevels

The complaint (2026-12-17): above level 90 a kit healed about half the
share of HP it healed at 50, because its level term grew with the level
while native pet HP grows far faster. On the native rows (1, 50, 90,
100) every kit's share of an ungeared pet's HP stays within a quarter
point of its level-50 share.
==================
*/
func TestCombatPetKitShareHoldsAcrossLevels(t *testing.T) {
	const tolerance = 0.25 // percentage points
	rows := []uint32{360, 10_260, 39_434, 53_184}
	for _, kit := range []string{"01", "02", "03"} {
		codename := "ITEM_ETC_COS_HP_POTION_" + kit
		share := func(hp uint32) float64 {
			return 100 * float64(combatPetPotionHP(codename, hp, hp, 0)) / float64(hp)
		}
		atFifty := share(10_260)
		for _, hp := range rows {
			if got := share(hp); math.Abs(got-atFifty) > tolerance {
				t.Errorf("kit %s heals %.2f%% of a %d HP pet, want within %.2f of the level-50 %.2f%%", kit, got, hp, tolerance, atFifty)
			}
		}
	}
}

/*
==================
TestCombatPetWorldTransitionUpdatesMax
==================
*/
func TestCombatPetWorldTransitionUpdatesMax(t *testing.T) {
	rt, owner, pet := petMaxRuntime(t, true)
	pet.Level = 90
	for i, gear := range companion.D.Gear[9].Items {
		pet.Training.Gear[i] = domain.PetGear{RefObjID: gear.ID + 30}
	}
	pet.CurrentHP = 4000
	// The fixture's row stays the 1000 HP one: base share 59 (5.9%),
	// 148 with the +300% gear's half bonus, plus 2% of the max in force.
	assertKit := func(want int64) {
		t.Helper()
		o := rt.newCosAbnormalOwnerForPet(testDivision, owner, pet, rt.Now().UnixMilli())
		if got := combatPetPotionHP("ITEM_ETC_COS_HP_POTION_03", rt.petBaseHP(pet), o.MaxHP(), o.gearHPPercent); got != want {
			t.Fatalf("recovered %d HP with %.2f%% active gear, want %d", got, o.gearHPPercent, want)
		}
	}
	ctf := instance.Pack(flagWarWorldDefinition, 1)

	rt.setCombatPetWorld(owner, ctf)
	if pet.CurrentHP != 1000 || rt.petExpansionAllowed(owner, pet) {
		t.Fatalf("restricted HP=%d or training still active", pet.CurrentHP)
	}
	assertCombatPetPublishedMax(t, rt.combatPetMaxFrames(owner, 0), 1000)
	assertKit(79)
	rt.setCombatPetWorld(owner, instance.ID(domain.DefaultWorldInstance))
	if pet.CurrentHP != 1000 || !rt.petExpansionAllowed(owner, pet) {
		t.Fatalf("return refilled to %d HP or training stayed inactive", pet.CurrentHP)
	}
	assertCombatPetPublishedMax(t, rt.combatPetMaxFrames(owner, 0), 4000)
	assertKit(228)

	suit := &enterworld.ItemRef{TypeIDs: [4]int64{3, 1, 7, int64(domain.JobHunter)}}
	owner.MissionInventory = append(owner.MissionInventory, enterworld.InventoryRow{Slot: enterworld.JobSuitSlot, TypeFlags: suit.TypeFlags()})
	rt.JobPetExpansion = true
	pet.CurrentHP = 4000
	rt.clampCombatPetVitals(owner)
	if pet.CurrentHP != 4000 || !rt.petExpansionAllowed(owner, pet) {
		t.Fatalf("job suit HP=%d or training disabled", pet.CurrentHP)
	}
	assertCombatPetPublishedMax(t, rt.combatPetMaxFrames(owner, 0), 4000)
	assertKit(228)
	rt.JobPetExpansion = false
	rt.clampCombatPetVitals(owner)
	if pet.CurrentHP != 1000 || rt.petExpansionAllowed(owner, pet) {
		t.Fatal("disabled job expansion kept gear or training")
	}
	assertKit(79)
}

/*
==================
assertCombatPetPublishedMax

Profile version 3 closes the training state with the effective max,
two percentages, the attack plane, gear stats, and passive timers.
==================
*/
func assertCombatPetPublishedMax(t *testing.T, frames []wire.Frame, want uint32) {
	t.Helper()
	const profileSize = 1 + 4 + 2 + 2 + 1 + 6*4 + 2 + 3*8
	frame, ok := petStatePush(frames)
	if !ok || len(frame.Payload) < profileSize || frame.Payload[len(frame.Payload)-profileSize] != 3 {
		t.Fatalf("missing combat pet profile: %v", frames)
	}
	if got := binary.LittleEndian.Uint32(frame.Payload[len(frame.Payload)-profileSize+1:]); got != want {
		t.Fatalf("published max=%d, want %d", got, want)
	}
}

/*
==================
TestCombatPetDeathLocksSpareSummonsAndPartialRevival
==================
*/
func TestCombatPetDeathLocksSpareSummonsAndPartialRevival(t *testing.T) {
	c, refs := persistentSummonFixture()
	grass := &enterworld.ItemRef{RefObjID: 904, Codename: "ITEM_COS_P_REVIVAL", TypeIDs: [4]int64{3, 3, 1, 6}, Country: 3,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1})}
	refs.staticItemSource[grass.Codename] = grass
	attack := refs.staticItemSource["SUMMON_ATTACK"]
	refs.characters["ATTACK"].MaxMP = 200
	c.MissionInventory = append(c.MissionInventory,
		enterworld.InventoryRow{Slot: 25, RefObjID: grass.RefObjID, Codename: grass.Codename, TypeFlags: grass.TypeFlags(), StackCount: 1},
		enterworld.InventoryRow{Slot: 26, RefObjID: attack.RefObjID, Codename: attack.Codename, TypeFlags: attack.TypeFlags(), StackCount: 1})
	rt, clock := newTestRuntime(c, refs)
	rt.AttackPetExpansion = true
	rt.BindPetSession(testDivision, c, 101)
	useSummonerFixture(t, rt, c, 23, attack)
	gid := c.Companions()[0].GID
	dismissed := rt.HandleCosCancel(testDivision, c, wire.NewWriter(4).U32(gid).Payload())
	if len(dismissed.Frames) == 0 || dismissed.Frames[0].Payload[0] != 1 || c.ItemGroupCooldowns[domain.CombatPetDeathCooldownGroup] != 0 {
		t.Fatal("manual dismissal started the death lock or failed")
	}
	useSummonerFixture(t, rt, c, 23, attack)
	pet := c.Companions()[0]
	now := clock.NowMs()
	if !rt.deps.Update(c, "test-pet-death", func() bool {
		o := rt.newCosAbnormalOwnerForPet(testDivision, c, pet, now)
		pet.CurrentHP = 0
		o.commit()
		return true
	}) || c.ItemGroupCooldowns[domain.CombatPetDeathCooldownGroup] != now+60_000 {
		t.Fatalf("death lock=%d", c.ItemGroupCooldowns[domain.CombatPetDeathCooldownGroup])
	}
	spare := wire.NewWriter(3).U8(26).U16(attack.TypeFlags()).Payload()
	revive := wire.NewWriter(4).U8(25).U16(grass.TypeFlags()).U8(23).Payload()
	for _, use := range [][]byte{spare, revive} {
		before, _ := json.Marshal(c)
		blocked := rt.HandleItemUse(testDivision, c, use)
		after, _ := json.Marshal(c)
		if string(before) != string(after) || len(blocked.Frames) != 3 || blocked.Frames[1].Opcode != wire.OpCombatPetRecovery || binary.LittleEndian.Uint32(blocked.Frames[1].Payload) != 60_000 || len(blocked.Broadcast) != 0 ||
			len(blocked.Frames[0].Payload) != 2 || blocked.Frames[0].Payload[1] != wire.ErrCodeItemReuseDelay {
			t.Fatalf("timer refusal changed state or lost the notice: %+v", blocked)
		}
	}
	clock.now = clock.now.Add(60 * time.Second)
	result := rt.HandleItemUse(testDivision, c, revive)
	if len(result.Frames) == 0 || len(result.Frames[0].Payload) == 0 || result.Frames[0].Payload[0] != 1 {
		t.Fatalf("revive refused at expiry: %+v", result)
	}
	row, _ := inventoryRowAt(c, 23)
	if row.Summon.CurrentHP != 30 || row.Summon.CurrentMP != 60 || row.Summon.Summoned {
		t.Fatalf("revive did not restore partial vitals: %+v", row.Summon)
	}
	useSummonerFixture(t, rt, c, 26, attack)
}

/*
==================
TestFellowCanWearExpansionGear
==================
*/
func TestFellowCanWearExpansionGear(t *testing.T) {
	rt, _, owner, _ := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, owner, "COS_PET2_PRO_BEAR_A_090", 90)
	rt.AttackPetExpansion = true
	base := rt.petEffectiveMaxHP(owner.ActiveCOS, owner)
	item := companion.D.Gear[9].Items[0]
	grantGear(t, rt, owner, item.ID)
	row, _ := bagItem(owner, item.Codename)
	train(rt, owner, petTrainingEquip, uint8(row.Slot))
	if owner.ActiveCOS.Training.Gear[0].RefObjID != item.ID ||
		rt.petEffectiveMaxHP(owner.ActiveCOS, owner) != (base*145+50)/100 {
		t.Fatal("Fellow did not receive ordinary D10 gear HP")
	}
	rt.setCombatPetWorld(owner, instance.Pack(flagWarWorldDefinition, 1))
	if got := rt.petEffectiveMaxHP(owner.ActiveCOS, owner); got != base {
		t.Fatalf("restricted Fellow max=%d, want %d", got, base)
	}
}
