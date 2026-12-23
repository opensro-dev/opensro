package action

import (
	"testing"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
)

const (
	warlockGroup     = 546
	warlockDuration  = 80
	warlockRodKind   = 10
	warlockFinalRate = 275
	warlockCrownRate = 395
)

/*
================
TestWarlockBerserkEquipment

Use the kill path's rank cache, with duplicate learned IDs and a changing
weapon. Crown is a distinct source and survives a weapon switch.
================
*/
func TestWarlockBerserkEquipment(t *testing.T) {
	rt, _, c, _ := newCombatTestRuntime(t, crownMonsterHP)
	skills := rt.deps.SkillData().(staticSkillSource)
	items := rt.deps.ItemReferences().(staticItemSource)
	sword := c.MissionInventory[0]
	rod := *items[sword.Codename]
	rod.Codename = "ITEM_EU_WARLOCK_01_A"
	rod.RefObjID++
	rod.TypeIDs[3] = warlockRodKind
	items[rod.Codename] = &rod
	c.Skills = []uint32{1, 2, 2}
	for i, rate := range []uint32{250, warlockFinalRate} {
		id := uint32(i + 1)
		skills[id] = enterworld.SkillRow{ID: id, Group: warlockGroup, Level: int64(i + 3),
			Reqi: enterworld.SkillReqi{Present: true, Count: 1, Pairs: [5]enterworld.SkillReqiPair{{Kind: 6, Value: warlockRodKind}}},
			PassiveParameters: enterworld.SkillPassiveParameters{
				Pinned: true, BerserkGainPercent: rate,
				Mask:   1 << enterworld.ParameterDotDuration,
				Values: enterworld.SkillParameterValues{enterworld.ParameterDotDuration: warlockDuration},
			},
		}
	}
	// Check both projections after each equipment change.
	check := func(want, duration uint32) {
		t.Helper()
		stats, _, err := combat.PlayerStats(c, combat.Catalogs{Items: rt.deps.ItemReferences(), Skills: skills})
		if err != nil || stats.SkillParameters[enterworld.ParameterDotDuration] != duration {
			t.Fatalf("duration %d, want %d, err=%v", stats.SkillParameters[enterworld.ParameterDotDuration], duration, err)
		}
		if got := rt.berserkGainRate(testDivision, c, false); got != want {
			t.Fatalf("Berserk rate %d, want %d", got, want)
		}
	}
	check(0, 0)
	equipped := sword
	equipped.Codename, equipped.RefObjID, equipped.TypeFlags = rod.Codename, rod.RefObjID, rod.TypeFlags()
	c.MissionInventory[0] = equipped
	check(warlockFinalRate, warlockDuration)
	c.MissionInventory[0].Durability = 0
	check(0, 0)
	c.MissionInventory[0].Durability = 1
	check(warlockFinalRate, warlockDuration)
	rt.effects.Apply(statuseffect.Effect{
		DivisionID: testDivision, CharacterName: c.Name,
		SkillID: HonorBuffCrownSkillID, SkillGroup: HonorBuffCrownSkillID,
		InstanceToken: crownTestToken, State: statuseffect.StateActive,
	})
	check(warlockCrownRate, warlockDuration)
	rt.CrownUniqueGain = true
	if rt.berserkGainRate(testDivision, c, true) != 0 {
		t.Fatal("protected Unique gain scaled")
	}
	c.MissionInventory[0] = sword
	check(berserkCrownGainPercent, 0)
	c.MissionInventory = nil
	check(berserkCrownGainPercent, 0)
}

/*
================
TestWarlockBerserkRoll

Check both sides of each native threshold including signed overflow.
================
*/
func TestWarlockBerserkRoll(t *testing.T) {
	for _, tc := range []struct {
		rate      uint32
		rarity    uint8
		threshold uint32
		points    int
	}{
		{0, crownNormal, 800, 1},
		{berserkCrownGainPercent, crownNormal, 960, 1},
		{warlockFinalRate, crownNormal, 2200, 1},
		{warlockCrownRate, crownNormal, 3160, 1},
		{250, crownUnique, 7192, crownFull},
		{345, crownLateUnique, 4472, crownFull},
		{warlockFinalRate, crownUnique, 10000, crownFull},
		{warlockCrownRate, crownLateUnique, 10000, crownFull},
	} {
		if tc.threshold > 0 && berserkKillAwardWithGainRate(95, 95, tc.rarity, tc.rate, tc.threshold-1) != tc.points {
			t.Errorf("missed below threshold: %+v", tc)
		}
		if tc.threshold < 10000 && berserkKillAwardWithGainRate(95, 95, tc.rarity, tc.rate, tc.threshold) != 0 {
			t.Errorf("awarded at threshold: %+v", tc)
		}
	}
}
