package action

import (
	"math"
	"path/filepath"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"testing"
)

const (
	deliveryTestCap     = 3
	deliveryTestTimeout = 10 * time.Second
)

type testDeliveryWallet struct{ recordingWallet }

func (w *testDeliveryWallet) DeliveryRoom(*domain.Character) (uint64, error) {
	return math.MaxInt64, nil
}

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

/*
================
TestDeliveryCapOnTheRealStore

The caps are read from the honor ledger, whose lock the sale's door holds: a
read inside the door would hang the server. Two deliveries meet a cap of 3;
the second pays no honor and still sells.
================
*/
func TestDeliveryCapOnTheRealStore(t *testing.T) {
	rt, seed := traderFixture(t, false)
	seed.AccountID = "merchant"
	authority, err := store.Open(filepath.Join(t.TempDir(), "authority"), store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	if err := authority.CreateCharacter(testDivision, seed.AccountID, seed); err != nil {
		t.Fatal(err)
	}
	c := authority.Characters().CharactersForDivision(testDivision)[0]
	config, err := honor.ConfigFromEnv(func(name string) string {
		return map[string]string{honor.EnvEnabled: "on", honor.EnvCaps: "trade-delivery=3"}[name]
	})
	if err != nil {
		t.Fatal(err)
	}
	lookup := func(int64) *domain.Character { return c }
	engine, err := honor.Open(honor.Deps{Division: testDivision, Store: authority, Character: lookup, Now: time.Now}, config)
	if err != nil {
		t.Fatal(err)
	}
	rt.HonorWallet = engine
	rt.TradeTiers, rt.TradeDelivery = true, true
	rt.deps.(*enterworld.Deps).UpdateTrade = authority.UpdateTrade

	for _, want := range []domain.DeliveryResult{{Honor: deliveryTestCap, Capped: true}, {Capped: true}} {
		s := &commerceSettlement{rt: rt, c: c, q: wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell}}
		s.delivery = domain.DeliveryResult{Honor: 20, Serial: uint64(time.Now().UnixNano())}
		done := make(chan bool, 1)
		go func() {
			done <- s.readDeliveryRoom(c) && rt.deps.SettleTrade([]*domain.Character{c}, "delivery", func(*domain.TradeRewardPool) bool {
				return s.commitDeliveryHonor()
			})
		}()
		select {
		case ok := <-done:
			if !ok || s.delivery.Honor != want.Honor || s.delivery.Capped != want.Capped {
				t.Fatalf("sale %v, delivery %+v, want %+v", ok, s.delivery, want)
			}
		case <-time.After(deliveryTestTimeout):
			t.Fatal("the sale hung on the store lock")
		}
	}
	if balance := engine.Balance(c); balance != deliveryTestCap {
		t.Fatalf("balance %d, want %d", balance, deliveryTestCap)
	}
}
