/*
===========================================================================

townxlpotions_test.go - buying X-Large potions at a town potion merchant

===========================================================================
*/
package action

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
townPotionFixture

A store-backed runtime whose commerce catalogue is the shipped one plus
the environment's goods, composed the way the GameWorld wiring composes
them, with a shop NPC standing on one non-Hotan potion tab that holds
both a small-grade potion and (when the switch is on) the X-Large pair.
Returns the runtime and that tab's X-Large slots (negative when off).
================
*/
func townPotionFixture(t *testing.T, xl string) (*doorRuntime, int, int) {
	t.Helper()
	clientdata.RequireGameData(t)
	t.Setenv(commerce.EnvShopExtraGoods, "off")
	t.Setenv(commerce.EnvTownXLPotions, xl)
	seed := testCharacter()
	setGold(seed, 100000)
	d := openDoorRuntime(t, filepath.Join(t.TempDir(), "authority"), seed)
	d.rt.deps.(*enterworld.Deps).Items = shippedItems(t)
	extra, err := commerce.ExtraGoodsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	xlGoods, err := commerce.TownXLPotionGoodsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if err := d.rt.ConfigureCommerce(gamedatatest.TextdataDir(t), append(extra, xlGoods...)); err != nil {
		t.Fatal(err)
	}
	// Prefer a tab that natively stocks the smallest potion and gains XL
	// (Jangan / Constantinople). Hotan's tab stocks XL natively but no
	// smallest potion, so it never matches the small+xl predicate.
	tabID, hpSlot, mpSlot := int32(0), -1, -1
	for id, offers := range d.rt.Commerce.Tabs {
		codes := map[string]int{}
		for _, offer := range offers {
			if offer.Ref != nil {
				codes[offer.Ref.Codename] = int(offer.Slot)
			}
		}
		_, small := codes["ITEM_ETC_HP_POTION_01"]
		_, large := codes["ITEM_ETC_HP_POTION_03"]
		if hp, hasXL := codes["ITEM_ETC_HP_POTION_05"]; small && hasXL {
			tabID, hpSlot = id, hp
			if mp, ok := codes["ITEM_ETC_MP_POTION_05"]; ok {
				mpSlot = mp
			}
			break
		}
		if small && !large && tabID == 0 {
			tabID = id
		}
	}
	if tabID == 0 {
		t.Fatal("the shipped catalogue has no starting-town potion tab")
	}
	spawn := simulation.SeedWorldState(d.character).Spawn
	d.rt.NpcSpawn.Enabled = true
	d.rt.NpcRoster = []simulation.NpcDef{{ObjectID: 17, RefObjID: 100, TalkFlags: simulation.NpcTalkFlagShop, AuthoredSpawn: true, Spawn: spawn, NpcTalkStoreGroups: []simulation.NpcTalkStoreGroup{{StoreGroupID: 100, Tabs: []simulation.NpcTalkStoreTab{{TabID: tabID}}}}}}
	d.rt.Selected.Set(testDivision, d.character.Name, 17)
	d.rt.Selected.OpenFunction(testDivision, d.character.Name, 17)
	return d, hpSlot, mpSlot
}

/*
================
TestBuyingXLPotionsAtTownRoundTrips

With the switch on (owner 2026-12-03; Jangan precedent #2771): the
X-Large pair buys at a non-Hotan potion merchant for Hotan's 900 each,
the stacks grow in one row, the gold stays debited across a restart, and
the potions are still in the bag when the character comes back.
================
*/
func TestBuyingXLPotionsAtTownRoundTrips(t *testing.T) {
	d, hpSlot, mpSlot := townPotionFixture(t, "on")
	if hpSlot < 0 || mpSlot < 0 {
		t.Fatalf("X-Large slots = %d, %d; want both shelved", hpSlot, mpSlot)
	}
	buy := func(slot, quantity int) OpResult {
		return trade(t, d.rt, d.character, wire.ItemMoveRequest{
			MovementType: 8, NpcGID: 17, ShopSlot: uint8(slot), Quantity: uint16(quantity),
		})
	}
	if r := buy(hpSlot, 2); len(r.Frames) == 0 || r.Frames[0].Opcode != 14 {
		t.Fatalf("HP purchase answered %+v", r.Frames)
	}
	if r := buy(mpSlot, 1); len(r.Frames) == 0 || r.Frames[0].Opcode != 14 {
		t.Fatalf("MP purchase answered %+v", r.Frames)
	}
	if r := buy(hpSlot, 1); len(r.Frames) == 0 || r.Frames[0].Opcode != 14 {
		t.Fatalf("second HP purchase answered %+v", r.Frames)
	}
	const wantGold = 100000 - 4*900
	if goldOf(d.character) != wantGold {
		t.Fatalf("gold = %d, want %d after four potions at 900", goldOf(d.character), wantGold)
	}
	hp := bagRowByCodename(d.character, "ITEM_ETC_HP_POTION_05")
	mp := bagRowByCodename(d.character, "ITEM_ETC_MP_POTION_05")
	if hp == nil || hp.StackCount != 3 || mp == nil || mp.StackCount != 1 {
		t.Fatalf("bag rows: HP %+v, MP %+v; want stacks of 3 and 1", hp, mp)
	}

	back := d.reboot(t)
	if goldOf(back.character) != wantGold {
		t.Fatalf("gold after restart = %d, want %d", goldOf(back.character), wantGold)
	}
	hp = bagRowByCodename(back.character, "ITEM_ETC_HP_POTION_05")
	mp = bagRowByCodename(back.character, "ITEM_ETC_MP_POTION_05")
	if hp == nil || hp.StackCount != 3 || mp == nil || mp.StackCount != 1 {
		t.Fatalf("bag rows after restart: HP %+v, MP %+v; want stacks of 3 and 1", hp, mp)
	}
}

/*
================
TestTownSellsNoXLPotionsWithTheSwitchOff

Off is the native non-Hotan shop: no X-Large offer on the starting-town
tab, and a buy aimed at the slot they would have taken refuses without
touching gold or the bag.
================
*/
func TestTownSellsNoXLPotionsWithTheSwitchOff(t *testing.T) {
	d, hpSlot, mpSlot := townPotionFixture(t, "off")
	if hpSlot >= 0 || mpSlot >= 0 {
		t.Fatalf("off shelves the X-Large pair at %d, %d", hpSlot, mpSlot)
	}
	before := goldOf(d.character)
	rows := len(d.character.MissionInventory)
	r := trade(t, d.rt, d.character, wire.ItemMoveRequest{
		MovementType: 8, NpcGID: 17, ShopSlot: 8, Quantity: 1,
	})
	if len(r.Frames) != 1 || r.Frames[0].Payload[0] != 2 {
		t.Fatalf("buying past the authored tab answered %+v", r.Frames)
	}
	if goldOf(d.character) != before || len(d.character.MissionInventory) != rows {
		t.Fatal("a refused purchase changed the character")
	}
}

/*
================
TestTownXLPotionsShelveOnEveryNonHotanTab

With the switch on, every herbalist tab that natively lacks X-Large
stocks the pair; Hotan's tab keeps its native pair alone (no duplicate
extra-goods slots, regardless of other cures on the same tab).
================
*/
func TestTownXLPotionsShelveOnEveryNonHotanTab(t *testing.T) {
	clientdata.RequireGameData(t)
	t.Setenv(commerce.EnvShopExtraGoods, "off")
	t.Setenv(commerce.EnvTownXLPotions, "on")
	seed := testCharacter()
	d := openDoorRuntime(t, filepath.Join(t.TempDir(), "authority"), seed)
	d.rt.deps.(*enterworld.Deps).Items = shippedItems(t)
	xlGoods, err := commerce.TownXLPotionGoodsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if err := d.rt.ConfigureCommerce(gamedatatest.TextdataDir(t), xlGoods); err != nil {
		t.Fatal(err)
	}
	// A later town can have the same inventory as Hotan. Address the
	// five shops by their authored tab names and check each XL slot once.
	for _, tab := range []string{"STORE_CH_POTION_TAB1", "STORE_EU_POTION_TAB1", "STORE_WC_POTION_TAB1", "STORE_CA_POTION_TAB1", "STORE_KT_POTION_TAB1"} {
		counts := map[string]int{}
		for _, offer := range d.rt.Commerce.TabOffers(tab) {
			if offer.Ref != nil {
				counts[offer.Ref.Codename]++
			}
		}
		for _, code := range []string{"ITEM_ETC_HP_POTION_05", "ITEM_ETC_MP_POTION_05"} {
			if counts[code] != 1 {
				t.Errorf("%s lists %s %d times, want one", tab, code, counts[code])
			}
		}
		small, medium := counts["ITEM_ETC_HP_POTION_01"] > 0, counts["ITEM_ETC_HP_POTION_02"] > 0
		switch tab {
		case "STORE_CH_POTION_TAB1", "STORE_EU_POTION_TAB1":
			if !small {
				t.Errorf("%s lost small HP", tab)
			}
		case "STORE_WC_POTION_TAB1", "STORE_CA_POTION_TAB1":
			if small || !medium || counts["ITEM_ETC_HP_POTION_03"] != 1 {
				t.Errorf("%s has the wrong starting tiers", tab)
			}
		case "STORE_KT_POTION_TAB1":
			if small || medium {
				t.Error("unexpected small or medium HP at Hotan")
			}
			for _, code := range []string{"ITEM_ETC_HP_POTION_03", "ITEM_ETC_HP_POTION_04", "ITEM_ETC_MP_POTION_03", "ITEM_ETC_MP_POTION_04"} {
				if counts[code] != 1 {
					t.Errorf("Hotan lists %s %d times", code, counts[code])
				}
			}
		}
	}
}
