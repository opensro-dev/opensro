/*
===========================================================================

activity_honor_test.go - the action runtime under Activity Honor

Port-only (SRO_ACTIVITY_HONOR). With a wallet, an honor purchase checks and
debits the permanent currency inside its own door, never through the
native camp spend; with an entitlement source, a scene going
live reconciles the honor buffs. Without either (native), neither path
runs.

===========================================================================
*/
package action

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
recordingWallet

An in-door wallet that remembers whether its debit ran while the
purchase's goods were already on the record (inside the door, before
it closed).
================
*/
type recordingWallet struct {
	balance     uint64
	spent       uint64
	goodsInDoor bool
	refuse      bool
	// bySource is today's spend per ledger source (the daily caps).
	bySource map[string]uint64
	// altSpent is what the account's other characters spent today.
	altSpent map[string]uint64
}

func (w *recordingWallet) Balance(*domain.Character) uint64 { return w.balance }

func (w *recordingWallet) SpendInDoor(c *domain.Character, cost uint64, source, _ string) bool {
	if w.refuse || w.balance < cost {
		return false
	}
	w.goodsInDoor = len(c.MissionInventory) == 1
	w.balance -= cost
	w.spent += cost
	if w.bySource == nil {
		w.bySource = map[string]uint64{}
	}
	w.bySource[source] += cost
	return true
}

func (w *recordingWallet) SpentToday(_ *domain.Character, source string) (uint64, error) {
	return w.bySource[source], nil
}

func (w *recordingWallet) AccountSpentToday(_ *domain.Character, source string) (uint64, error) {
	return w.bySource[source] + w.altSpent[source], nil
}

/*
================
TestActivityHonorShopDebitsInsideTheDoor

A short permanent balance refuses with the native 0xD4 and changes
nothing; a sufficient one buys: the goods, the gold and the honor move
in the one door, the native spend is never called, and the buyer is
told the new balance.
================
*/
func TestActivityHonorShopDebitsInsideTheDoor(t *testing.T) {
	rt, c := merchantFixture(t)
	gold := int64(1000)
	c.Gold = &gold
	c.MissionInventory = nil
	offer := rt.Commerce.Tabs[1][0]
	offer.Price = 400
	offer.HonorPrice = 70
	rt.Commerce.Tabs[1][0] = offer

	wallet := &recordingWallet{}
	rt.HonorWallet = wallet
	rt.HonorPoints = func(string, *domain.Character) uint32 { return uint32(wallet.balance) }
	rt.SpendHonorPointsInDoor = func(string, *domain.Character, uint32) (uint32, []domain.TrainingCampMemberRecord, bool) {
		t.Fatal("the activity shop called the native in-door spend")
		return 0, nil, false
	}

	wallet.balance = 30
	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}
	res := trade(t, rt, c, buy)
	if len(res.Frames) != 1 || len(res.Frames[0].Payload) != 2 || res.Frames[0].Payload[1] != wire.ErrCodeNotEnoughHonor {
		t.Fatalf("short balance response = %+v, want {2, 0xD4}", res.Frames)
	}
	if goldOf(c) != 1000 || wallet.balance != 30 || len(c.MissionInventory) != 0 || wallet.spent != 0 {
		t.Fatalf("a refused purchase moved state: gold=%d honor=%d inv=%d", goldOf(c), wallet.balance, len(c.MissionInventory))
	}

	wallet.balance = 100
	wallet.refuse = true
	trade(t, rt, c, buy)
	if wallet.spent != 0 || goldOf(c) != 1000 || len(c.MissionInventory) != 0 {
		t.Fatal("wallet refusal delivered goods or charged gold")
	}
	wallet.refuse = false
	res = trade(t, rt, c, buy)
	if goldOf(c) != 600 || wallet.balance != 30 || len(c.MissionInventory) != 1 || wallet.spent != 70 {
		t.Fatalf("settled: gold=%d honor=%d inv=%d spent=%d, want 600/30/1/70", goldOf(c), wallet.balance, len(c.MissionInventory), wallet.spent)
	}
	if wallet.goodsInDoor {
		t.Fatal("delivered goods before the wallet accepted the debit")
	}
	notified := false
	for _, frame := range res.Frames {
		if frame.Opcode == wire.NotificationFrame("").Opcode {
			notified = true
		}
	}
	if !notified {
		t.Fatal("the buyer was not told the new balance")
	}
}

/*
================
honorShopBalance

The honorPoints field of the last shop catalogue in frames, and whether
one was sent.
================
*/
func honorShopBalance(t *testing.T, frames []wire.Frame) (*uint64, bool) {
	t.Helper()
	var balance *uint64
	sent := false
	for _, frame := range frames {
		if frame.Opcode != opShopCatalog {
			continue
		}
		var p shopProjection
		if err := json.Unmarshal(frame.Payload, &p); err != nil {
			t.Fatal(err)
		}
		balance, sent = p.HonorPoints, true
	}
	return balance, sent
}

/*
================
TestActivityHonorShopShowsTheBalance

An honor shop's catalogue carries the buyer's permanent balance only
under Activity Honor, and a purchase sends the shop again with the new
balance; natively, and for a shop with no honor offer, the field is
absent.
================
*/
func TestActivityHonorShopShowsTheBalance(t *testing.T) {
	rt, c := merchantFixture(t)
	gold := int64(1000)
	c.Gold = &gold
	c.MissionInventory = nil
	offer := rt.Commerce.Tabs[1][0]
	offer.Price, offer.HonorPrice = 400, 70
	rt.Commerce.Tabs[1][0] = offer

	if balance, _ := honorShopBalance(t, []wire.Frame{rt.shopCatalog(testDivision, c, 17)}); balance != nil {
		t.Fatalf("the native catalogue carried honorPoints %d", *balance)
	}

	wallet := &recordingWallet{balance: 100}
	rt.HonorWallet = wallet
	if balance, _ := honorShopBalance(t, []wire.Frame{rt.shopCatalog(testDivision, c, 17)}); balance == nil || *balance != 100 {
		t.Fatalf("honorPoints = %v, want 100", balance)
	}

	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}
	balance, sent := honorShopBalance(t, trade(t, rt, c, buy).Frames)
	if !sent || balance == nil || *balance != 30 {
		t.Fatalf("after the purchase: catalogue sent=%v honorPoints=%v, want the shop again with 30", sent, balance)
	}

	// An honor-only offer (the Devil's Spirit goods' shape since #5860)
	// sends the balance too.
	honorOnly := offer
	honorOnly.Price, honorOnly.Currency, honorOnly.HonorPrice = 60, commerce.PaymentHonor, 0
	rt.Commerce.Tabs[1][0] = honorOnly
	if balance, _ := honorShopBalance(t, []wire.Frame{rt.shopCatalog(testDivision, c, 17)}); balance == nil || *balance != 30 {
		t.Fatalf("honor-only offer: honorPoints = %v, want 30", balance)
	}

	offer.HonorPrice = 0
	rt.Commerce.Tabs[1][0] = offer
	if balance, _ := honorShopBalance(t, []wire.Frame{rt.shopCatalog(testDivision, c, 17)}); balance != nil {
		t.Fatalf("a shop with no honor offer carried honorPoints %d", *balance)
	}
}

/*
================
TestSceneReconcilesActivityHonorBuffsOnlyWhenOn

A scene going live reconciles the honor buffs against the activity grant
when the entitlement source is set, and does nothing natively.
================
*/
func TestSceneReconcilesActivityHonorBuffsOnlyWhenOn(t *testing.T) {
	rt, _, char, _ := newPvpPair(t)
	skills := rt.deps.SkillData().(staticSkillSource)
	for _, code := range []string{"SKILL_TC_COPPER_BUFF_01", "SKILL_TC_SILVER_BUFF_01", "SKILL_TC_GOLD_BUFF_01", "SKILL_TC_CROWN_BUFF_01"} {
		row := shippedOffense(t, code)
		skills[row.ID] = row
	}
	count := func() int {
		n := 0
		for _, e := range rt.effects.Snapshot(testDivision, char.Name) {
			if isHonorBuffSkillID(e.SkillID) {
				n++
			}
		}
		return n
	}

	rt.syncSceneHonorBuffs(testDivision, char)
	if got := count(); got != 0 {
		t.Fatalf("the native scene reconciled %d honor buffs", got)
	}

	grant := domain.HonorTierGold
	rt.HonorBuffRank = func(string, int64) uint8 { return grant }
	rt.syncSceneHonorBuffs(testDivision, char)
	if got := count(); got != 3 {
		t.Fatalf("a Gold grant carries %d honor buffs, want 3", got)
	}
	grant = domain.HonorTierNone
	rt.syncSceneHonorBuffs(testDivision, char)
	if got := count(); got != 0 {
		t.Fatalf("a revoked grant kept %d honor buffs past the arrival", got)
	}
}
