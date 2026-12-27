/*
===========================================================================

fellow_evolution_test.go - stable admission and the saved evolution change

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

func TestFellowEvolutionAtStable(t *testing.T) {
	for _, test := range []struct {
		name    string
		change  func(*Runtime, *enterworld.Character)
		choice  uint8
		success bool
	}{
		{name: "eligible", success: true},
		{name: "flag off", change: func(rt *Runtime, _ *enterworld.Character) { rt.FellowEvolution = false }},
		{name: "stable not selected", change: func(rt *Runtime, c *enterworld.Character) { rt.Selected.Set(testDivision, c.Name, 0) }},
		{name: "summoned", change: func(_ *Runtime, c *enterworld.Character) { c.MissionInventory[1].Summon.Summoned = true }},
		{name: "dead", change: func(_ *Runtime, c *enterworld.Character) { c.MissionInventory[1].Summon.CurrentHP = 0 }},
		{name: "insufficient gold", change: func(_ *Runtime, c *enterworld.Character) { setGold(c, fellowEvolutionGold-1) }},
		{name: "unavailable choice", choice: 1},
		{name: "invalid choice index", choice: 3},
	} {
		t.Run(test.name, func(t *testing.T) {
			rt, c, refs := stableFixture(t)
			rt.FellowEvolution = true
			level := int64(2)
			c.Level = &level
			setGold(c, fellowEvolutionGold+22)
			const (
				potion = "ITEM_MALL_PET2_SYS_EVOLUTION"
				scroll = "ITEM_PET2_SCROLL_PRO_EVOLUTION_A"
				family = "COS_PET2_PRO_EVOLUTION_A"
			)
			refs.staticItemSource[potion] = &enterworld.ItemRef{Codename: potion, RefObjID: 38900,
				TypeIDs: [4]int64{3, 3, 15, 30}, Country: 3,
				NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1}), ParamDescriptions: [20]string{scroll}}
			refs.staticItemSource[scroll] = &enterworld.ItemRef{Codename: scroll, RefObjID: 38370,
				TypeIDs: [4]int64{3, 2, 1, 1}, AssociatedCharacterCodename: family + "_001"}
			refs.staticItemSource["ITEM_COS_P_FLUTE"] = &enterworld.ItemRef{Codename: "ITEM_COS_P_FLUTE", RefObjID: 100,
				TypeIDs: [4]int64{3, 2, 1, 1}, AssociatedCharacterCodename: "COS_P_WOLF_001"}
			refs.characters["COS_P_WOLF_002"] = &enterworld.CharacterRef{Codename: "COS_P_WOLF_002", RefObjID: 101, TidWord: 0x18c6, Level: 2, MaxHP: 500}
			refs.characters[family+"_001"] = &enterworld.CharacterRef{Codename: family + "_001", RefObjID: 38713, TidWord: 0x18c6, Level: 1, MaxHP: 500, NextCodename: family + "_002"}
			refs.characters[family+"_002"] = &enterworld.CharacterRef{Codename: family + "_002", RefObjID: 45000, TidWord: 0x18c6, Level: 2, MaxHP: 500}
			potionRef := refs.staticItemSource[potion]
			c.MissionInventory = []domain.InventoryRow{
				{Slot: 22, Codename: potion, RefObjID: potionRef.RefObjID, TypeFlags: potionRef.TypeFlags(), StackCount: 2},
				{Slot: 23, Codename: "ITEM_COS_P_FLUTE", RefObjID: 100, TypeFlags: wire.PackTypeFlags(3, 2, 1, 1), StackCount: 1,
					RecordID: 789, Summon: &domain.CharacterCOS{Codename: "COS_P_WOLF_002", RefObjID: 101, Level: 2, Name: "Silver", CurrentHP: 200, StateFlags: 1, Experience: 19, Satiety: 6000}},
			}
			if test.change != nil {
				test.change(rt, c)
			}
			initialGold := goldOf(c)
			before := c.MissionInventory[1]
			result := rt.HandleItemUse(testDivision, c, wire.NewWriter(5).U8(22).U16(potionRef.TypeFlags()).U8(23).U8(test.choice).Payload())
			if !test.success {
				if goldOf(c) != initialGold || c.MissionInventory[0].StackCount != 2 || c.MissionInventory[1].Summon != before.Summon {
					t.Fatalf("refusal changed inventory or balance: %+v", result)
				}
				return
			}
			if goldOf(c) != 22 || c.MissionInventory[0].StackCount != 1 || len(result.Frames) < 4 {
				t.Fatalf("failed to commit evolution: balance=%d frames=%+v", goldOf(c), result)
			}
			if result.Frames[0].Opcode != opCommerceItemReferences {
				t.Fatalf("the evolved scroll was not named first: %+v", result.Frames)
			}
			now := c.MissionInventory[1]
			if now.RecordID != before.RecordID || now.Slot != before.Slot || now.Codename != scroll ||
				now.Summon.Codename != family+"_002" || now.Summon.Name != "Silver" || now.Summon.Level != 2 ||
				now.Summon.Experience != 0 || now.Summon.Satiety != 6000 || now.Summon.CurrentHP != 200 {
				t.Fatalf("evolution changed identity or retained the wrong state: %+v %+v", now, now.Summon)
			}
		})
	}
}
