/*
===========================================================================

tradedelivery_order_test.go - a run's delivery does not depend on the
order its goods are sold in

The Trade Festival's observer (servermission/tradefestival) on the real
caravan stars (Runtime.TradeDeliveryTier, caravanTierRows): a cargo of
several goods, of equal or different values, sold stack by stack and
half-stack by half-stack in every order, counts once when the whole
cargo is five stars and never otherwise, with SRO_TRADE_TIERS off and
on. The shipped v1.150 trade goods share one price and one stack cap,
so the equal-value cargo is the one play meets; the different-value
cargo guards the rule against data where they differ.

===========================================================================
*/
package action

import (
	"encoding/json"
	"math"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/tradefestival"
)

const (
	// orderGoodStack is a full stack of the fixture's goods (maxStack).
	orderGoodStack = 40
	// orderCheapGood, orderPeerGood and orderDearGood are the fixture's
	// good, one of the same value and one worth twice as much.
	orderCheapGood = "ITEM_ETC_TRADE_WC_01"
	orderPeerGood  = "ITEM_ETC_TRADE_WC_02"
	orderDearGood  = "ITEM_ETC_TRADE_WC_03"
	// orderGoldBasis is the native cargo value's level gold basis.
	orderGoldBasis = 28
	// orderNativeSlots is the native case's transport bag (the smallest
	// ordinary transport's 32 slots).
	orderNativeSlots = 32
)

/*
================
orderObjectives

An active trade-delivery mission of five stars that never expires.
================
*/
type orderObjectives struct{}

func (orderObjectives) Objective() *servermission.Objective {
	return &servermission.Objective{Instance: 1, Kind: tradefestival.Kind, Target: 50, ExpiresAtMs: math.MaxInt64,
		Params: json.RawMessage(`{"stars":5}`)}
}

func (orderObjectives) Generation() int64 { return 0 }

/*
================
orderDoor

Counts the contributions queued.
================
*/
type orderDoor struct{ queued int }

func (d *orderDoor) AppendServerMissionContributionInDoor(string, domain.ServerMissionContribution) int64 {
	d.queued++
	return int64(d.queued)
}

/*
================
orderLevels

The fixture's levels with a cargo gold basis at every level, so the
native units tier rates the cargo.
================
*/
type orderLevels struct{ enterworld.LevelDataSource }

func (orderLevels) WithdrawalGoldBasis(int64) (int64, bool) {
	return orderGoldBasis, true
}

/*
================
orderPermutations

Every order of n stacks.
================
*/
func orderPermutations(n int) [][]int {
	if n == 0 {
		return [][]int{{}}
	}
	var out [][]int
	for _, rest := range orderPermutations(n - 1) {
		for at := 0; at <= len(rest); at++ {
			order := append(append(append([]int{}, rest[:at]...), n-1), rest[at:]...)
			out = append(out, order)
		}
	}
	return out
}

/*
================
orderFixture

traderFixture with two more goods (one of the same value, one worth
twice as much) and a transport bag of capacity slots.
================
*/
func orderFixture(t *testing.T, tiers bool, capacity uint8) (*Runtime, *enterworld.Character) {
	t.Helper()
	rt, c := traderFixture(t, false)
	rt.TradeTiers = tiers
	source := rt.deps.ItemReferences().(cosTestItemSource)
	for codename, price := range map[string]float64{orderPeerGood: 101, orderDearGood: 202} {
		source.staticItemSource[codename] = &enterworld.ItemRef{RefObjID: 2152, Codename: codename, TypeIDs: [4]int64{3, 3, 8, 1},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"price": price, "sellPrice": price / 2, "maxStack": orderGoodStack, "canSell": 1})}
	}
	c.ActiveCOS.Container.Capacity = capacity
	// The native cargo value reads the transport's own bag size.
	source.characters[c.ActiveCOS.Codename].InventoryCapacity = capacity
	deps := rt.deps.(*enterworld.Deps)
	deps.Levels = orderLevels{deps.Levels}
	return rt, c
}

/*
================
deliverInOrder

Loads a run and sells the cargo's stacks in order, each in two halves:
the number of contributions queued.
================
*/
func deliverInOrder(rt *Runtime, c *enterworld.Character, cargo []string, order []int) int {
	door := &orderDoor{}
	observer := &tradefestival.Observer{Division: testDivision, Door: door, Objectives: orderObjectives{}, Tiers: rt}
	c.TradeDelivery = nil
	observer.LoadedInDoor(testDivision, c, 0)
	for _, stack := range order {
		for half := 0; half < 2; half++ {
			observer.SoldInDoor(testDivision, c, domain.TradeDeliveryGoods{Codename: cargo[stack], Count: orderGoodStack / 2}, 1)
		}
	}
	return door.queued
}

/*
================
cargoGoods

The cargo as one entry per good with its whole count.
================
*/
func cargoGoods(cargo []string) []domain.TradeDeliveryGoods {
	var run domain.TradeDeliveryRun
	for _, good := range cargo {
		run.Add(good, orderGoodStack)
	}
	return run.Goods
}

/*
================
TestDeliveryDoesNotDependOnTheSaleOrder
================
*/
func TestDeliveryDoesNotDependOnTheSaleOrder(t *testing.T) {
	cargos := map[string][]string{
		"one good":             {orderCheapGood, orderCheapGood, orderCheapGood, orderCheapGood},
		"equal values":         {orderCheapGood, orderPeerGood, orderCheapGood, orderPeerGood},
		"different values":     {orderCheapGood, orderDearGood, orderCheapGood, orderDearGood},
		"short of a full load": {orderCheapGood, orderPeerGood, orderCheapGood},
	}
	// Five stars under SRO_TRADE_TIERS: a full load of goods of one
	// value. Natively the tier reads goods units only (not their value):
	// four stacks are far below five stars here, so none counts
	// (TestNativeDeliveryReachesFiveStars loads a native five).
	for _, tiers := range []bool{false, true} {
		for name, cargo := range cargos {
			rt, c := orderFixture(t, tiers, 4)
			whole := rt.TradeDeliveryTier(c, cargoGoods(cargo))
			want := 0
			if whole >= 5 {
				want = 1
			}
			for _, order := range orderPermutations(len(cargo)) {
				if got := deliverInOrder(rt, c, cargo, order); got != want {
					t.Fatalf("tiers=%v %s sold in order %v: %d contributions, want %d (whole cargo %d stars)", tiers, name, order, got, want, whole)
				}
			}
			if !tiers {
				continue
			}
			wantWhole := map[string]uint8{"one good": 5, "equal values": 5, "different values": 4, "short of a full load": 4}[name]
			if whole != wantWhole {
				t.Fatalf("tiers on: %s is %d stars, want %d", name, whole, wantWhole)
			}
		}
	}
}

/*
================
TestNativeDeliveryReachesFiveStars

With SRO_TRADE_TIERS off the native units tier decides: a cargo large
enough for its transport is five stars whatever its goods' values, and
counts once in the orders tried; one stack fewer, below five stars,
counts in none.
================
*/
func TestNativeDeliveryReachesFiveStars(t *testing.T) {
	rt, c := orderFixture(t, false, orderNativeSlots)
	goods := []string{orderCheapGood, orderDearGood}
	var cargo []string
	for rt.TradeDeliveryTier(c, cargoGoods(cargo)) < 5 {
		if len(cargo) == orderNativeSlots {
			t.Fatal("fixture: no native cargo reaches five stars on this transport")
		}
		cargo = append(cargo, goods[len(cargo)%len(goods)])
	}
	if len(cargo) < 3 {
		t.Fatalf("fixture: %d stacks already reach five stars; the orders would prove nothing", len(cargo))
	}
	short := cargo[:len(cargo)-1]
	if tier := rt.TradeDeliveryTier(c, cargoGoods(short)); tier >= 5 {
		t.Fatalf("fixture: %d stacks are already %d stars", len(short), tier)
	}
	for _, order := range [][]int{ascending(len(cargo)), descending(len(cargo))} {
		if got := deliverInOrder(rt, c, cargo, order); got != 1 {
			t.Fatalf("native five-star cargo of %d stacks sold in order %v: %d contributions", len(cargo), order, got)
		}
	}
	for _, order := range [][]int{ascending(len(short)), descending(len(short))} {
		if got := deliverInOrder(rt, c, short, order); got != 0 {
			t.Fatalf("native cargo below five stars (%d stacks) sold in order %v: %d contributions", len(short), order, got)
		}
	}
}

/*
================
ascending and descending

The stack orders first to last and last to first.
================
*/
func ascending(n int) []int {
	out := make([]int, n)
	for i := range out {
		out[i] = i
	}
	return out
}

func descending(n int) []int {
	out := ascending(n)
	for i, j := 0, n-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out
}
