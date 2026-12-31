/*
===========================================================================

itemmall_honor_test.go - an Honor Shop good bought in the Item Mall

Port-only, custom (owner 2026-12-11, itemmall_honor.go). A relisted
package costs its Activity Honor and gold in the buyer's own door and no
silk: it lands bound to its buyer, the mall frame carries the new honor
balance, and a short balance of either refuses and moves nothing. The
Gacha Card's daily cap counts mall buys as it counts the Honor Shop's.
The Honor Shop's window leaves out a tab its withholding emptied, and
the other tabs keep their indexes.

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/json"
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The fixture's goods, prices and balances.
const (
	mallHonorCard      = "ITEM_MALL_GACHA_CARD"
	mallHonorTicket    = "ITEM_MALL_TEST_TICKET"
	mallHonorCardPrice = 8
	mallHonorTicketHon = 5
	mallHonorTicketGld = 300
	mallHonorBalance   = 100
	mallHonorGold      = 1000
	mallHonorSilk      = 70
	mallHonorCardLimit = 3
)

/*
================
mallHonorFixture

A mall selling a Gacha Card for honor alone at slot 0 and a ticket for
honor and gold at slot 1, both relisted from the Honor Shop, and a buyer
with honor, gold and silk.
================
*/
func mallHonorFixture(t *testing.T) (*Runtime, *enterworld.Character, *recordingWallet, *mallTestAuthority) {
	t.Helper()
	c := testCharacter()
	gold := int64(mallHonorGold)
	c.Gold = &gold
	c.MissionInventory = nil
	refs := testItems()
	stack := enterworld.NewNativeFields(map[string]float64{"maxStack": 50})
	refs[mallHonorCard] = &enterworld.ItemRef{RefObjID: 40101, Codename: mallHonorCard, TypeIDs: [4]int64{3, 3, 14, 1}, NativeFields: stack}
	refs[mallHonorTicket] = &enterworld.ItemRef{RefObjID: 40102, Codename: mallHonorTicket, TypeIDs: [4]int64{3, 3, 14, 1}, NativeFields: stack}
	rt, _ := newTestRuntime(c, refs)
	wallet := &recordingWallet{balance: mallHonorBalance}
	rt.HonorWallet = wallet
	// The store knows the live record only (store.MallBalance): the
	// purchase must read the balance through it, never a snapshot.
	authority := &mallTestAuthority{balance: domain.MallBalance{Silk: mallHonorSilk}, known: c}
	rt.mallAuthority = authority
	rt.MallHonorPrices = map[string]commerce.MallHonorPrice{
		mallHonorCard:   {Honor: mallHonorCardPrice},
		mallHonorTicket: {Honor: mallHonorTicketHon, Gold: mallHonorTicketGld},
	}
	offer := func(slot uint8, ref *enterworld.ItemRef, honor, gold uint64) commerce.MallPackage {
		return commerce.MallPackage{MallAddress: commerce.MallAddress{Group: 852, Shop: 2, Tab: 3, Slot: slot},
			PackageID: 200 + uint32(slot), PurchaseLimit: 5, HonorPrice: honor, GoldPrice: gold,
			Contents: []commerce.Content{{Ref: ref, Stack: 1, Data: 1}}}
	}
	rt.mallCatalog = &commerce.MallCatalog{Offers: []commerce.MallPackage{
		offer(0, refs[mallHonorCard], mallHonorCardPrice, 0),
		offer(1, refs[mallHonorTicket], mallHonorTicketHon, mallHonorTicketGld),
	}}
	return rt, c, wallet, authority
}

/*
================
buyMallSlot
================
*/
func buyMallSlot(t *testing.T, rt *Runtime, c *enterworld.Character, slot uint8) OpResult {
	t.Helper()
	q := wire.MallPurchase{Group: 852, Shop: 2, Tab: 3, Slot: slot, Package: 200 + uint32(slot), Quantity: 1}
	payload, err := q.Encode()
	if err != nil {
		t.Fatal(err)
	}
	return rt.HandleItemMove(testDivision, c, payload)
}

/*
================
mallHonorBought

Whether the result answers a purchase, and the honor the mall frame in
it carries.
================
*/
func mallHonorBought(t *testing.T, result OpResult) (bool, *uint64) {
	t.Helper()
	var honor *uint64
	bought := false
	for _, frame := range result.Frames {
		bought = bought || frame.Opcode == wire.OpItemMoveResponse && len(frame.Payload) > 0 && frame.Payload[0] == 1
		if frame.Opcode != opMallCatalog {
			continue
		}
		var projection mallProjection
		if err := json.Unmarshal(frame.Payload, &projection); err != nil {
			t.Fatal(err)
		}
		honor = projection.Honor
		// The honor goods ride their own list; the silk list a tab
		// predating them reads never holds one.
		if len(projection.HonorOffers) != 2 || len(projection.Offers) != 0 {
			t.Fatalf("offers %d silk, %d honor; want 0 and 2", len(projection.Offers), len(projection.HonorOffers))
		}
	}
	return bought, honor
}

/*
================
TestMallHonorGoodCostsHonorAndGoldNotSilk
================
*/
func TestMallHonorGoodCostsHonorAndGoldNotSilk(t *testing.T) {
	rt, c, wallet, authority := mallHonorFixture(t)
	bought, honor := mallHonorBought(t, buyMallSlot(t, rt, c, 1))
	if !bought {
		t.Fatal("the ticket was not bought")
	}
	if wallet.balance != mallHonorBalance-mallHonorTicketHon || goldOf(c) != mallHonorGold-mallHonorTicketGld {
		t.Fatalf("honor %d gold %d, want %d and %d", wallet.balance, goldOf(c), mallHonorBalance-mallHonorTicketHon, mallHonorGold-mallHonorTicketGld)
	}
	if authority.calls != 0 || authority.balance.Silk != mallHonorSilk {
		t.Fatalf("silk moved: %d store calls, silk %d", authority.calls, authority.balance.Silk)
	}
	if honor == nil || *honor != wallet.balance {
		t.Fatalf("mall frame honor = %v, want %d", honor, wallet.balance)
	}
	if len(c.MissionInventory) != 1 || !c.MissionInventory[0].CharacterBound {
		t.Fatalf("delivery %+v, want one row bound to its buyer", c.MissionInventory)
	}
}

/*
================
TestMallHonorGoodShortBalanceMovesNothing
================
*/
func TestMallHonorGoodShortBalanceMovesNothing(t *testing.T) {
	for _, tc := range []struct {
		name  string
		honor uint64
		gold  int64
		code  uint8
	}{
		{"honor short", mallHonorTicketHon - 1, mallHonorGold, wire.ErrCodeNotEnoughHonor},
		{"gold short", mallHonorBalance, mallHonorTicketGld - 1, wire.ErrCodeNotEnoughGold},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, wallet, _ := mallHonorFixture(t)
			wallet.balance = tc.honor
			gold := tc.gold
			c.Gold = &gold
			result := buyMallSlot(t, rt, c, 1)
			if bought, _ := mallHonorBought(t, result); bought {
				t.Fatal("a short balance bought")
			}
			want := failureResult(tc.code)
			if len(result.Frames) == 0 || !bytes.Equal(result.Frames[0].Payload, want.Frames[0].Payload) {
				t.Fatalf("refusal %+v, want code %#x", result.Frames, tc.code)
			}
			if wallet.spent != 0 || goldOf(c) != uint64(tc.gold) || len(c.MissionInventory) != 0 {
				t.Fatalf("state moved: spent %d gold %d rows %d", wallet.spent, goldOf(c), len(c.MissionInventory))
			}
		})
	}
}

/*
================
TestMallHonorRejectedDebitKeepsBagAndGold
================
*/
func TestMallHonorRejectedDebitKeepsBagAndGold(t *testing.T) {
	rt, c, wallet, _ := mallHonorFixture(t)
	wallet.refuse = true
	if bought, _ := mallHonorBought(t, buyMallSlot(t, rt, c, 1)); bought || wallet.spent != 0 || goldOf(c) != mallHonorGold || len(c.MissionInventory) != 0 {
		t.Fatal("wallet refusal delivered goods or charged gold")
	}
}

/*
================
TestMallHonorCardCountsTheDailyCap
================
*/
func TestMallHonorCardCountsTheDailyCap(t *testing.T) {
	rt, c, wallet, _ := mallHonorFixture(t)
	for i := 0; i < mallHonorCardLimit; i++ {
		if bought, _ := mallHonorBought(t, buyMallSlot(t, rt, c, 0)); !bought {
			t.Fatalf("card %d refused under the cap", i+1)
		}
	}
	if got := wallet.bySource[commerce.HonorShopSource(mallHonorCard)]; got != mallHonorCardLimit*mallHonorCardPrice {
		t.Fatalf("spends by source = %v, want %d under the card's own", wallet.bySource, mallHonorCardLimit*mallHonorCardPrice)
	}
	result := buyMallSlot(t, rt, c, 0)
	want := wire.StatusNotificationFrame(fmt.Sprintf(honorCapAccountNotice, mallHonorCardLimit, "Gacha Cards"))
	noticed := false
	for _, frame := range result.Frames {
		noticed = noticed || frame.Opcode == want.Opcode && bytes.Equal(frame.Payload, want.Payload)
	}
	if !noticed || wallet.spent != mallHonorCardLimit*mallHonorCardPrice {
		t.Fatalf("the fourth card: frames %+v, spent %d", result.Frames, wallet.spent)
	}
	// The mall's own dialog names the cap: a full-screen mall hides the
	// status line in the message log.
	limit := failureResult(wire.ErrCodeHonorDailyLimit).Frames[0]
	if len(result.Frames) == 0 || result.Frames[0].Opcode != limit.Opcode || !bytes.Equal(result.Frames[0].Payload, limit.Payload) {
		t.Fatalf("the fourth card answered %+v, want the daily-limit refusal first", result.Frames)
	}
}

/*
================
TestShopTabsLeaveOutAnEmptiedTab
================
*/
func TestShopTabsLeaveOutAnEmptiedTab(t *testing.T) {
	rt, _ := merchantFixture(t)
	npc := simulation.NpcDef{NpcTalkStoreGroups: []simulation.NpcTalkStoreGroup{{Tabs: []simulation.NpcTalkStoreTab{
		{TabID: 2, LabelSymbol: "SN_TAB_TWO"},
		{TabID: 1, LabelSymbol: "SN_TAB_ONE"},
	}}}}
	if got := rt.shopTabs(npc); len(got) != 2 {
		t.Fatalf("tabs %+v, want both before any withholding", got)
	}
	rt.Commerce.Tabs[2] = []commerce.Offer{{Ref: rt.Commerce.Tabs[1][0].Ref, CharacterBound: true}}
	rt.Commerce.WithholdEarnedGoods(map[string]bool{rt.Commerce.Tabs[1][0].Ref.Codename: true})
	got := rt.shopTabs(npc)
	if len(got) != 1 || got[0].Index != 1 || got[0].LabelSymbol != "SN_TAB_ONE" {
		t.Fatalf("tabs %+v, want the second alone, still at index 1", got)
	}
}

/*
================
TestMallHonorPackageCountsItsRowsTogether

The review of #6253: a package of two card rows checked each row against
the same day's total, so two such packages bought four cards on a
three-card cap. The rows of one cap are summed before the check.
================
*/
func TestMallHonorPackageCountsItsRowsTogether(t *testing.T) {
	rt, c, wallet, _ := mallHonorFixture(t)
	offer := &rt.mallCatalog.Offers[0]
	offer.Contents = append(offer.Contents, offer.Contents[0])
	offer.HonorPrice *= 2
	if bought, _ := mallHonorBought(t, buyMallSlot(t, rt, c, 0)); !bought {
		t.Fatal("the first two cards were refused under the cap")
	}
	if bought, _ := mallHonorBought(t, buyMallSlot(t, rt, c, 0)); bought {
		t.Fatalf("bought four cards on a %d-card cap, honor spent %d", mallHonorCardLimit, wallet.spent)
	}
}
