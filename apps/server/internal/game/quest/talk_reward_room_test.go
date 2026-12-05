/*
===========================================================================

talk_reward_room_test.go - the finisher talk's bag-full line

With the goals met, the talk tests the reward's room before it
may say 'done': no room once the hand-in's removals are out says
the quest's inventory-full line at the talk's start instead.

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
)

// actionRoomTester is the item lane's room test over the test item
// fakes, built the way the test runtime builds the planner.
func actionRoomTester() func(*enterworld.Character, []inventory.ItemAmount, []inventory.ItemAmount) bool {
	return action.NewRuntime(&enterworld.Deps{Items: fakeItems{}}, nil).QuestRewardRoom
}

// talkRoomTestDef is a talk-objective completion at NPC_QTEST_END
// paying one potion, with authored done and bag-full lines.
func talkRoomTestDef(refID uint32, fullSymbol string) *Definition {
	return &Definition{
		RefID: refID, Codename: "QTEST_TALK_ROOM", Objective: ObjectiveTalk,
		StartNpcCodename: "NPC_QTEST_START", EndNpcCodename: "NPC_QTEST_END", CountryByte: 3,
		TitleSymbol: "SN_QTEST_TALK_ROOM", CompletePromptSymbol: "SN_TALK_QTEST_ROOM_DONE",
		InventoryFullSymbol: fullSymbol,
		RewardItems:         []RewardItemLead{{ItemCodename: "ITEM_ETC_MP_POTION_01", Count: 1}},
	}
}

// fullBagWith is a bag with every place held: the named item in
// the first place, filler elsewhere.
func fullBagWith(c *enterworld.Character, codename string, refID uint32) []enterworld.InventoryRow {
	rows := []enterworld.InventoryRow{{Slot: int64(inventory.EquipmentSlotEnd), RefObjID: refID, Codename: codename, StackCount: 1}}
	for slot := inventory.EquipmentSlotEnd + 1; slot < inventory.BagEnd(c); slot++ {
		rows = append(rows, enterworld.InventoryRow{Slot: int64(slot), Codename: "ITEM_FILLER", StackCount: 1})
	}
	return rows
}

func TestCompletionTalkSaysBagFullWhenTheRewardHasNoRoom(t *testing.T) {
	def := talkRoomTestDef(992001, "SN_TALK_QTEST_ROOM_FULL")
	// A hand-built definition set: the talk projection reads no
	// shipped quest, and the shared fixture's shipped tutorial rows
	// refuse to load where no game-data bundle is generated (CI).
	rt := &Runtime{Defs: &Definitions{
		ordered:    []*Definition{def},
		byCodename: map[string]*Definition{def.Codename: def},
		byRefID:    map[uint32]*Definition{def.RefID: def},
	}}
	c := questCharacter()
	c.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(def, 0)}

	room := func(_ *enterworld.Character, _, _ []inventory.ItemAmount) bool { return true }
	rt.RewardRoom = room
	options := rt.OptionsForNpc(c, "NPC_QTEST_END")
	if len(options) != 1 || !options[0].Complete || options[0].PromptSymbol != def.CompletePromptSymbol {
		t.Fatalf("with room the talk offered %+v, want the completion", options)
	}
	rt.RewardRoom = func(_ *enterworld.Character, _, _ []inventory.ItemAmount) bool { return false }
	options = rt.OptionsForNpc(c, "NPC_QTEST_END")
	if len(options) != 1 || options[0].Complete || !options[0].Informational || options[0].PromptSymbol != def.InventoryFullSymbol {
		t.Fatalf("without room the talk offered %+v, want the bag-full line", options)
	}
	// A quest carrying no bag-full line keeps its completion row
	// whatever the room: there is no line to say instead.
	def.InventoryFullSymbol = ""
	options = rt.OptionsForNpc(c, "NPC_QTEST_END")
	if len(options) != 1 || !options[0].Complete {
		t.Fatalf("without a bag-full line the talk offered %+v, want the completion", options)
	}
}

func TestRewardRoomTestCountsTheHandInsRemovals(t *testing.T) {
	// The room predicate alone: it consults no definition set, and
	// the shared fixture needs a generated bundle (see above).
	rt := &Runtime{RewardRoom: actionRoomTester()}
	c := questCharacter()
	def := &Definition{
		RefID: 992002, Codename: "QTEST_ROOM_COLLECT", Objective: ObjectiveCollect,
		CollectItemCodename: "ITEM_QNO_CH_CHEF_1", CollectItemRefID: 2201, CollectCount: 1,
		InventoryFullSymbol: "SN_TALK_QTEST_ROOM_FULL",
		RewardItems:         []RewardItemLead{{ItemCodename: "ITEM_ETC_MP_POTION_01", Count: 1}},
	}
	record := BuildActiveQuestRecord(def, 0)
	// A full bag whose only collect item the hand-in takes: the
	// reward fits in the place the removal frees.
	c.MissionInventory = fullBagWith(c, "ITEM_QNO_CH_CHEF_1", 2201)
	if !rt.rewardFitsAfterHandIn(c, def, record) {
		t.Fatal("the reward was refused though the hand-in frees its place")
	}
	// Two stacks of reward (51 potions over a 50 stack) no longer
	// fit in the one freed place.
	def.RewardItems[0].Count = 51
	if rt.rewardFitsAfterHandIn(c, def, record) {
		t.Fatal("two reward stacks fitted in one freed place")
	}
	// A completion moving no items always fits, full bag or not.
	plain := talkRoomTestDef(992003, "SN_TALK_QTEST_ROOM_FULL")
	plain.RewardItems = nil
	if !rt.rewardFitsAfterHandIn(c, plain, BuildActiveQuestRecord(plain, 0)) {
		t.Fatal("an itemless completion read as having no room")
	}
}
