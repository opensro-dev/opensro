/*
===========================================================================

fellow_loadout_test.go - owned Fellow transactions and world-guarded gear

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

func TestFellowLoadoutTransactions(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 100, attackPetBand)
	rt.FellowLoadout = true
	stable, _, _ := stableFixture(t)
	rt.NpcSpawn, rt.NpcRoster = stable.NpcSpawn, stable.NpcRoster
	rt.Selected.Set(testDivision, c.Name, stableNpcGid)
	makeTrainedPet(rt, c, "COS_PET2_ASS_BIRD_A_090", 90)
	items := rt.deps.ItemReferences().(cosTestItemSource)
	pet := c.ActiveCOS
	const skill = "P2SKILL_ASS_70_A"
	rt.deps.SkillData().(staticSkillSource)[777] = enterworld.SkillRow{ID: 777, Codename: skill}
	add := func(slot byte, id uint32, code string, tid [4]int64, role, level int64) {
		ref := &enterworld.ItemRef{RefObjID: id, Codename: code, TypeIDs: tid,
			ReqQuadTypes: [4]int64{1}, ReqQuadValues: [4]int64{level},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"reqGender": float64(role), "varianceIntMax24c": 10})}
		items.staticItemSource[code] = ref
		c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{
			Slot: int64(slot), RefObjID: id, Codename: code, StackCount: 1, TypeFlags: ref.TypeFlags(),
			RecordID: uint64(id), Durability: 37, CharacterBound: true,
		})
	}
	add(21, 10001, "ITEM_PET2_EQUIP_ATT_TATTOO_A_001", [4]int64{3, 1, 15, 7}, 3, 1)
	add(22, 10002, "ITEM_PET2_EQUIP_ATT_TATTOO_B_001", [4]int64{3, 1, 15, 7}, 3, 1)
	add(23, 10003, "ITEM_PET2_EQUIP_PRO_CLAW_DEF", [4]int64{3, 1, 15, 1}, 4, 1)
	add(24, 10004, "ITEM_PET2_ASS_70_A", [4]int64{3, 3, 15, 31}, 3, 70)
	add(25, 10005, fellowRemovalRondo, [4]int64{3, 3, 11, 6}, 0, 1)
	items.staticItemSource["ITEM_PET2_ASS_70_A"].AssociatedSkillCodename = skill
	send := func(op, pos, bag byte) OpResult {
		t.Helper()
		return rt.HandleCosCommand(testDivision, c, wire.NewWriter(fellowLoadoutCommandSize).
			U32(pet.GID).U8(fellowLoadoutTag).U8(op).U8(pos).U8(bag).Payload())
	}
	if len(send(fellowQuery, 0, 0).Frames) != 1 {
		t.Fatal("query refused a valid Fellow")
	}
	send(fellowEquip, 0, 23)
	if _, ok := bagItem(c, "ITEM_PET2_EQUIP_PRO_CLAW_DEF"); !ok {
		t.Fatal("wrong role consumed its equipment")
	}
	send(fellowEquip, 6, 21)
	send(fellowEquip, 7, 22)
	live := c.CompanionByGID(pet.GID)
	if live.Fellow == nil || live.Fellow.Equipment[6] == nil || live.Fellow.Equipment[7] == nil {
		t.Fatal("both tattoo positions must equip independently")
	}
	send(fellowUnequip, 6, 0)
	restored, ok := bagItem(c, "ITEM_PET2_EQUIP_ATT_TATTOO_A_001")
	if !ok || restored.RecordID != 10001 || restored.Durability != 37 || !restored.CharacterBound {
		t.Fatalf("equipment identity changed: %+v", restored)
	}
	send(fellowReady, 3, 24)
	if _, ok := bagItem(c, "ITEM_PET2_ASS_70_A"); !ok {
		t.Fatal("locked slot consumed a book")
	}
	send(fellowReady, 2, 24)
	if got := c.CompanionByGID(pet.GID).Fellow.Readied[2]; got != "ITEM_PET2_ASS_70_A" {
		t.Fatalf("book not installed: %q", got)
	}
	send(fellowToggle, 2, 0)
	if _, ok := rt.fellowSkill(c.CompanionByGID(pet.GID), 2); ok {
		t.Fatal("disabled readied skill can still cast")
	}
	send(fellowToggle, 2, 0)
	if _, ok := rt.fellowSkill(c.CompanionByGID(pet.GID), 2); !ok {
		t.Fatal("enabled readied skill cannot cast")
	}
	send(fellowForget, 2, 25)
	if c.CompanionByGID(pet.GID).Fellow.Readied[2] != "" {
		t.Fatal("Removal Rondo left the skill installed")
	}
}
