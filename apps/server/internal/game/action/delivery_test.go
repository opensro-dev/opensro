package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"testing"
)

type testDeliveryWallet struct{ recordingWallet }

func (w *testDeliveryWallet) CreditDeliveryInDoor(_ *domain.Character, r domain.DeliveryResult) bool {
	if w.refuse {
		return false
	}
	w.balance += r.Honor
	return true
}

func TestDeliverySwitch(t *testing.T) {
	t.Setenv(EnvTradeTiers, "on")
	t.Setenv(EnvTradeDelivery, "")
	if TradeDeliveryFromEnv() {
		t.Fatal("delivery enabled by default")
	}
	t.Setenv(EnvTradeDelivery, "on")
	if !TradeDeliveryFromEnv() {
		t.Fatal("configured delivery disabled")
	}
	t.Setenv(EnvTradeTiers, "off")
	if TradeDeliveryFromEnv() {
		t.Fatal("delivery without trade pricing")
	}
}

func TestDeliveryTrip(t *testing.T) {
	rt, c := traderFixture(t, false)
	c.AccountID = "merchant"
	rt.TradeTiers = true
	rt.TradeDelivery = true
	rt.tradeOrigins = map[uint32]tradeTown{2151: townDonwhang}
	wallet := &testDeliveryWallet{}
	rt.HonorWallet = wallet
	pool := domain.TradeRewardPool{}
	rt.deps.(*enterworld.Deps).UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&pool)
	}
	ref, _ := rt.deps.ItemReferences().ItemRefByCodename(c.MissionInventory[1].Codename)
	rt.Commerce.Tabs[1] = []commerce.Offer{{Slot: 2, Ref: ref, Price: 101, Stack: 40}}
	before := *c.Gold
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopBuy, NpcGID: 17, ShopSlot: 2, Quantity: 3, CosGID: c.ActiveCOS.GID})
	cost := uint64(before - *c.Gold)
	if pool.Deliveries == nil || cost == 0 {
		t.Fatalf("missing receipt after cost %d, rows %+v", cost, c.ActiveCOS.Container.Rows)
	}
	account := (*pool.Deliveries)[c.AccountID]
	account.Progress = domain.DeliveryBasis - cost
	(*pool.Deliveries)[c.AccountID] = account
	rt.NpcRoster[0].Codename = "NPC_CH_SPECIAL"
	rt.Commerce.Tabs[1] = nil
	sale := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopSell, CosGID: c.ActiveCOS.GID, NpcGID: 17, SourceSlot: 0, Quantity: 3}
	wallet.refuse = true
	trade(t, rt, c, sale)
	if len(c.ActiveCOS.Container.Rows) != 1 || *c.Gold != before-int64(cost) {
		t.Fatalf("before %d cost %d after %d rows %d account %+v pool %+v", before, cost, *c.Gold, len(c.ActiveCOS.Container.Rows), account, *pool.Deliveries)
	}
	wallet.refuse = false
	trade(t, rt, c, sale)
	if wallet.balance != 1 || len(c.ActiveCOS.Container.Rows) != 0 || uint64(*c.Gold-before) < cost*3/4 {
		t.Fatalf("wallet %d, before %d after %d, receipts %+v", wallet.balance, before, *c.Gold, *pool.Deliveries)
	}
	trade(t, rt, c, sale)
	if wallet.balance != 1 {
		t.Fatal("replayed sale paid twice")
	}
}
