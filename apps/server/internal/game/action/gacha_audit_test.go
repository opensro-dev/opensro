/*
===========================================================================
gacha_audit_test.go - exercise real grants, plays and exchanges
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"testing"
)

func watchCards(rt *Runtime) *[]domain.GachaEvent {
	var events []domain.GachaEvent
	rt.NoteGachaInDoor = func(c *domain.Character, e domain.GachaEvent) uint64 {
		if e.CardID == 0 {
			e.CardID = domain.ItemRecordBase + uint64(len(events))
		}
		events = append(events, e)
		return e.CardID
	}
	return &events
}

func TestGachaAuditMixedBag(t *testing.T) {
	rt, c, _ := gachaFixture(t)
	events := watchCards(rt)
	// Leave the untagged ticket in slot 13 alone during a multi-card grant.
	if _, err := rt.GrantAttendanceReward(testDivision, c, []inventory.ItemAmount{{Codename: gacha.CardCodename, Count: 3}}); err != nil {
		t.Fatal(err)
	}
	if len(*events) != 3 || len(c.MissionInventory) != 4 {
		t.Fatalf("grants %+v bag %+v", *events, c.MissionInventory)
	}
	rows := rowsFromInvItems(invItemsFromBag(c))
	for _, row := range rows {
		if row.Slot == 13 && row.RecordID != 0 {
			t.Fatal("guessed the legacy source")
		}
		if row.Slot != 13 && row.RecordID < domain.ItemRecordBase {
			t.Fatal("missing card ID after inventory projection")
		}
	}
	for i, e := range *events {
		if e.Stage != domain.GachaIssue || e.Source != "attendance" || e.CardID != domain.ItemRecordBase+uint64(i) {
			t.Fatalf("bad grant %+v", e)
		}
	}
}

func TestGachaAuditTargetOutcomeAndRedemption(t *testing.T) {
	for _, draw := range []uint32{0, 9999} {
		rt, c, request := gachaFixture(t)
		events := watchCards(rt)
		rt.issueGachaCards(c, nil, c.MissionInventory, "jewel-box")
		id := c.MissionInventory[0].RecordID
		rt.GachaRoll = func() (uint32, error) { return draw, nil }
		if _, why := rt.HandleGachaRoll(testDivision, c, request); why != "" {
			t.Fatal(why)
		}
		if c.MissionInventory[0].RecordID != id || id == 0 || len(*events) != 2 {
			t.Fatalf("lost identity %+v", *events)
		}
		if _, why := rt.HandleGachaRoll(testDivision, c, request); why == "" {
			t.Fatal("accepted replay")
		}
		if _, skip, err := rt.redeemGachaVoucher(c, boundGachaCardSlot); skip || err != nil {
			t.Fatalf("redeem %v", err)
		}
		if _, skip, _ := rt.redeemGachaVoucher(c, boundGachaCardSlot); !skip {
			t.Fatal("redeemed twice")
		}
		if len(*events) != 3 {
			t.Fatalf("duplicate %+v", *events)
		}
		r, x := (*events)[1], (*events)[2]
		if r.CardID != id || x.CardID != id || r.EntryID != 1 || r.TargetRef != 11459 || r.Target == "" || r.WinChance != GachaWinChance(5000) || r.Won != (draw == 0) {
			t.Fatalf("roll %+v", r)
		}
		if x.Stage != domain.GachaRedeem || x.Won != r.Won || r.Reward == "" || r.Reward != x.Reward || x.RewardRef != r.RewardRef || x.Quantity != r.Quantity || x.Quantity != 1 || (r.TargetRef == r.RewardRef) != r.Won {
			t.Fatalf("events %+v", *events)
		}
	}
}

func TestGachaAuditJewelBoxBatch(t *testing.T) {
	c := testCharacter()
	rt := sookChristmasRuntime(t, c, true)
	rt.GachaEarnSources = true
	events := watchCards(rt)
	rt.DropRoll = func() (uint32, error) { return 32767, nil }
	c.MissionInventory = []domain.InventoryRow{halloweenBoxRow(20, 3)}
	if _, err := rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename); err != nil {
		t.Fatal(err)
	}
	if len(*events) != 3 || len(c.MissionInventory) != 3 {
		t.Fatalf("events %+v bag %+v", *events, c.MissionInventory)
	}
	for i, e := range *events {
		if e.Source != "jewel-box" || e.CardID != domain.ItemRecordBase+uint64(i) {
			t.Fatalf("event %+v", e)
		}
	}
}

/*
================
TestGachaAuditGroundSource

Keep the boss on the drop even when another character picks up the card.
================
*/
func TestGachaAuditGroundSource(t *testing.T) {
	rt, c, target := uniqueKillFixture(t, "MOB_CH_TIGERWOMAN", 20, 3, 90)
	events := watchCards(rt)
	rt.ReserveGachaDropInDoor = func() uint64 { return domain.ItemRecordBase }
	rt.issueGroundGacha(c, grounditem.Item{Codename: gacha.CardCodename})
	if len(*events) != 0 {
		t.Fatal("attributed an old ground item")
	}
	drop := rt.addRewardGround(testDivision, c, &target, grounditem.Item{UniqueGacha: true, Codename: gacha.CardCodename, StackCount: 1})
	rt.issueGroundGacha(testCharacter(), drop)
	if len(*events) != 2 {
		t.Fatalf("events %+v", *events)
	}
	wantDrop := domain.GachaEvent{
		CardID: domain.ItemRecordBase, Stage: domain.GachaDrop, Source: domain.GachaUnique,
		TargetRef: target.Ref.RefObjID, Target: target.Ref.Codename,
	}
	wantIssue := domain.GachaEvent{CardID: wantDrop.CardID, Stage: domain.GachaIssue, Source: domain.GachaUnique}
	if (*events)[0] != wantDrop || (*events)[1] != wantIssue {
		t.Fatalf("events %+v", *events)
	}
}
