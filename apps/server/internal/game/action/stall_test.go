/*
===========================================================================

stall_test.go - opening a stall, visiting it, buying from it and from afar

===========================================================================
*/
package action

import (
	"bytes"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/stall"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
stallFixture

The exchange pair in a town; the owner also carries 20 potions in slot
13.
================
*/
func stallFixture(t *testing.T) (*Runtime, *enterworld.Character, *enterworld.Character, map[string][]wire.Frame) {
	t.Helper()
	rt, owner, buyer, pushed := exchangeFixture(t)
	town := int64(0x62a8)
	for _, c := range []*enterworld.Character{owner, buyer} {
		if c.World == nil {
			c.World = &enterworld.CharacterWorld{}
		}
		if c.World.Spawn == nil {
			c.World.Spawn = &enterworld.WorldSpawn{}
		}
		c.World.Spawn.RegionID = &town
	}
	owner.MissionInventory = append(owner.MissionInventory, enterworld.InventoryRow{
		Slot: 13, RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01", TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 20,
	})
	items := rt.deps.(*enterworld.Deps).Items.(staticItemSource)
	potion := *items["ITEM_ETC_HP_POTION_01"]
	potion.NativeFields = potion.NativeFields.With("canTrade", 1)
	items["ITEM_ETC_HP_POTION_01"] = &potion
	rt.StallCategories = map[[4]int64]uint32{{3, 3, 1, 1}: 40}
	return rt, owner, buyer, pushed
}

/*
================
stallEdit
================
*/
func stallEdit(kind uint8, body ...byte) []byte {
	return append([]byte{kind}, body...)
}

/*
================
TestStallOpenValueAndEmptyStall

#4490 U18-08, the open-for-business arm: a value of 2 or more is
refused with the native 0x31 (not the generic invalid-operation
byte, which would print a wrong line on the client), and opening
with nothing on the table opens the stall: the native arm checks
nothing but the value, the server carries no nothing-to-sell
refusal, and the browser client sends this open for an empty
stall too, so the old 0x0C answer was a live divergence (#5747).
================
*/
func TestStallOpenValueAndEmptyStall(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	title := wire.NewWriter(16).WStr("Potions").Payload()
	if out := rt.HandleStallCreate(testDivision, owner, title); !bytes.Equal(out.Frames[0].Payload, []byte{1}) {
		t.Fatalf("create %+v", out.Frames)
	}
	if out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 2, 0)); !bytes.Equal(out.Frames[0].Payload, []byte{2, wire.StallErrBadOpenValue}) {
		t.Fatalf("open value 2 answered %+v, want [02 31]", out.Frames)
	}
	if out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 0)); !bytes.Equal(out.Frames[0].Payload, []byte{1, wire.StallEditOpen, 1, 0}) {
		t.Fatalf("empty open answered %+v, want the open success", out.Frames)
	}
	if s, ok := rt.Stalls.Get(testDivision, owner.Name); !ok || !s.Open {
		t.Fatalf("the empty stall did not open: %+v", s)
	}
}

/*
================
TestStallSellsToAVisitor

The owner opens, puts the whole 20-potion stack up for 300 gold and
opens for business; a visitor sees the offer and buys it: all 20
potions land in the visitor's first empty bag slot, the owner's slot
is empty and 300 gold changes hands.
================
*/
func TestStallSellsToAVisitor(t *testing.T) {
	rt, owner, buyer, pushed := stallFixture(t)
	title := wire.NewWriter(16).WStr("Potions").Payload()
	if out := rt.HandleStallCreate(testDivision, owner, title); !bytes.Equal(out.Frames[0].Payload, []byte{1}) {
		t.Fatalf("create %+v", out.Frames)
	}
	add := stallEdit(wire.StallEditAdd, 0, 13, 20, 0, 0x2c, 1, 0, 0, 0, 0, 0, 0, 0)
	if out := rt.HandleStallEdit(testDivision, owner, add); len(out.Frames) != 1 || out.Frames[0].Payload[0] != 1 {
		t.Fatalf("add %+v", out.Frames)
	}
	if out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 1)); !bytes.Equal(out.Frames[0].Payload, []byte{1, 5, 1, 1}) {
		t.Fatalf("open %+v", out.Frames)
	}
	if out := rt.HandleStallEdit(testDivision, owner, add); out.Frames[0].Payload[0] != 2 {
		t.Fatal("an open stall took a new offer")
	}
	visit := rt.HandleStallVisit(testDivision, buyer, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(owner)).Payload())
	// The visitor's client decodes the listed potion through its own
	// reference table, so the potion's reference comes first.
	if len(visit.Frames) != 2 || !referencesName(visit.Frames[0], stallSlotItem(t, owner, 13)) ||
		visit.Frames[1].Opcode != wire.OpStallVisitResult || visit.Frames[1].Payload[0] != 1 {
		t.Fatalf("visit %+v", visit.Frames)
	}
	lastFrame(t, pushed[owner.Name], wire.OpStallEvent)

	listed := rt.HandleStallNetworkSearch(testDivision, buyer, []byte{0, 0, 40, 0, 0, 0, 0})
	// The page lists another player's potion: its reference comes first.
	if len(listed.Frames) != 2 || !referencesName(listed.Frames[0], stallSlotItem(t, owner, 13)) {
		t.Fatalf("network search frames %+v", listed.Frames)
	}
	if p := listed.Frames[1].Payload; p[0] != 1 || p[1] != 1 || p[2] != 1 {
		t.Fatalf("network search % X", p)
	}
	// A potion has no degree: a third-degree search does not list it.
	if p := rt.HandleStallNetworkSearch(testDivision, buyer, []byte{0, 0, 40, 0, 0, 0, 3}).Frames[0].Payload; p[1] != 0 {
		t.Fatalf("degree search % X", p)
	}

	if out := rt.HandleStallBuy(testDivision, buyer, []byte{0}); !bytes.Equal(out.Frames[0].Payload, []byte{1, 0}) {
		t.Fatalf("buy %+v", out.Frames)
	}
	if goldOf(buyer) != 4700 || goldOf(owner) != 5300 {
		t.Fatalf("gold %d / %d", goldOf(buyer), goldOf(owner))
	}
	if len(buyer.MissionInventory) != 1 || buyer.MissionInventory[0].Slot != 13 || buyer.MissionInventory[0].StackCount != 20 {
		t.Fatalf("buyer bag %+v", buyer.MissionInventory)
	}
	for _, row := range owner.MissionInventory {
		if row.Slot == 13 {
			t.Fatalf("owner kept %d potions", row.StackCount)
		}
	}
	sold := lastFrame(t, pushed[owner.Name], wire.OpStallEvent)
	if sold.Payload[0] != wire.StallEventSold || sold.Payload[1] != 0 {
		t.Fatalf("sale event % X", sold.Payload)
	}
}

/*
================
TestStallAddRefusals

#4490 U18-08: the add's native refusal bytes. A stall slot of 10 or
more, a count that is not the bag stack's whole quantity, a bag item
already offered in this stall, one with no trade permission, a
summoned pet's item, an item inside its rental period and one with
no stall-network group each answer their own byte; a reprice under
the whole quantity answers the count byte too.
================
*/
func TestStallAddRefusals(t *testing.T) {
	// The test's clock, so a rental period can sit either side of now.
	const stallTestNowUnix = 1_800_000_000

	add := func(slot, bagSlot uint8, count uint16) []byte {
		return stallEdit(wire.StallEditAdd, slot, bagSlot, byte(count), byte(count>>8), 0x2c, 1, 0, 0, 0, 0, 0, 0, 0)
	}
	create := func(t *testing.T) (*Runtime, *enterworld.Character) {
		t.Helper()
		rt, owner, _, _ := stallFixture(t)
		rt.Now = func() time.Time { return time.Unix(stallTestNowUnix, 0) }
		rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
		return rt, owner
	}
	refused := func(t *testing.T, rt *Runtime, owner *enterworld.Character, payload []byte, code uint8) {
		t.Helper()
		out := rt.HandleStallEdit(testDivision, owner, payload)
		if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{2, code}) {
			t.Fatalf("edit answered %+v, want the refusal [2 %#x]", out.Frames, code)
		}
	}

	for _, tc := range []struct {
		name    string
		payload []byte
		code    uint8
	}{
		{"stall slot ten", add(10, 13, 20), wire.StallErrBadSlot},
		{"stall slot max", add(255, 13, 20), wire.StallErrBadSlot},
		{"partial count", add(0, 13, 5), wire.StallErrBadCount},
		{"zero count", add(0, 13, 0), wire.StallErrBadCount},
		{"padded count", add(0, 13, 21), wire.StallErrBadCount},
		{"empty bag slot", add(0, 30, 1), wire.StallErrBadBagSlot},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, owner := create(t)
			refused(t, rt, owner, tc.payload, tc.code)
		})
	}

	t.Run("already offered", func(t *testing.T) {
		rt, owner := create(t)
		if out := rt.HandleStallEdit(testDivision, owner, add(0, 13, 20)); out.Frames[0].Payload[0] != 1 {
			t.Fatalf("first add %+v", out.Frames)
		}
		refused(t, rt, owner, add(1, 13, 20), wire.StallErrAlreadyOffered)
	})

	t.Run("not tradeable", func(t *testing.T) {
		rt, owner := create(t)
		items := rt.deps.(*enterworld.Deps).Items.(staticItemSource)
		potion := *items["ITEM_ETC_HP_POTION_01"]
		potion.NativeFields = potion.NativeFields.With("canTrade", 0)
		items["ITEM_ETC_HP_POTION_01"] = &potion
		refused(t, rt, owner, add(0, 13, 20), wire.StallErrNotTradeable)
	})

	t.Run("summoned pet item", func(t *testing.T) {
		rt, owner := create(t)
		for i := range owner.MissionInventory {
			if owner.MissionInventory[i].Slot == 13 {
				owner.MissionInventory[i].Summon = &domain.CharacterCOS{Summoned: true}
			}
		}
		refused(t, rt, owner, add(0, 13, 20), wire.StallErrSummonedPet)
	})

	t.Run("rental period", func(t *testing.T) {
		rt, owner := create(t)
		for i := range owner.MissionInventory {
			if owner.MissionInventory[i].Slot == 13 {
				owner.MissionInventory[i].RentExpiresUnix = stallTestNowUnix + 3600
			}
		}
		refused(t, rt, owner, add(0, 13, 20), wire.StallErrPeriodRunning)
	})

	// Natively only a running period refuses: a rental that ran out
	// during the session falls through to the trade judgment.
	t.Run("rental period over", func(t *testing.T) {
		rt, owner := create(t)
		for i := range owner.MissionInventory {
			if owner.MissionInventory[i].Slot == 13 {
				owner.MissionInventory[i].RentExpiresUnix = stallTestNowUnix - 1
			}
		}
		if out := rt.HandleStallEdit(testDivision, owner, add(0, 13, 20)); len(out.Frames) != 1 || out.Frames[0].Payload[0] != 1 {
			t.Fatalf("an expired rental answered %+v, want the add accepted", out.Frames)
		}
	})

	// The native order: an already-offered item is refused before its
	// count is read, and the count before the price.
	t.Run("already offered before the count", func(t *testing.T) {
		rt, owner := create(t)
		if out := rt.HandleStallEdit(testDivision, owner, add(0, 13, 20)); out.Frames[0].Payload[0] != 1 {
			t.Fatalf("first add %+v", out.Frames)
		}
		refused(t, rt, owner, add(1, 13, 5), wire.StallErrAlreadyOffered)
	})
	t.Run("count before the price", func(t *testing.T) {
		rt, owner := create(t)
		over := stallAddOfferAt(0, 13, rt.stallPriceLimit()+1, rt.RaisedGoldCaps)
		over[4] = 5 // the u16 count's low byte: a partial stack
		refused(t, rt, owner, over, wire.StallErrBadCount)
	})

	t.Run("no network group", func(t *testing.T) {
		rt, owner := create(t)
		rt.StallCategories = nil
		refused(t, rt, owner, add(0, 13, 20), wire.StallErrNoNetworkGroup)
	})

	t.Run("modify under the whole quantity", func(t *testing.T) {
		rt, owner := create(t)
		if out := rt.HandleStallEdit(testDivision, owner, add(0, 13, 20)); out.Frames[0].Payload[0] != 1 {
			t.Fatalf("add %+v", out.Frames)
		}
		modify := stallEdit(wire.StallEditModify, 0, 5, 0, 0x2c, 1, 0, 0, 0)
		refused(t, rt, owner, modify, wire.StallErrBadCount)
	})
}

/*
================
stallAddOfferAt

An 0x71A8 kind 2 add of the whole twenty-potion stack at one price;
wide writes the port-only u64 price, false the native u32.
================
*/
func stallAddOfferAt(slot, bagSlot uint8, price uint64, wide bool) []byte {
	w := wire.NewWriter(24).U8(wire.StallEditAdd).U8(slot).U8(bagSlot).U16(20)
	if wide {
		w.U64(price)
	} else {
		w.U32(uint32(price))
	}
	return w.U32(0).U8(0).Payload()
}

/*
================
stallAddOffer

The fixture's slot-13 potions offered in the first stall slot.
================
*/
func stallAddOffer(price uint64, wide bool) []byte {
	return stallAddOfferAt(0, 13, price, wide)
}

/*
================
stallModifyOffer

An 0x71A8 kind 1 modify of the first offer's price; wide writes the
port-only u64 price, false the native u32.
================
*/
func stallModifyOffer(price uint64, wide bool) []byte {
	w := wire.NewWriter(16).U8(wire.StallEditModify).U8(0).U16(20)
	if wide {
		w.U64(price)
	} else {
		w.U32(uint32(price))
	}
	return w.U8(0).Payload()
}

/*
================
stallU64

The little-endian u64 at at.
================
*/
func stallU64(p []byte, at int) uint64 {
	return uint64(p[at]) | uint64(p[at+1])<<8 | uint64(p[at+2])<<16 | uint64(p[at+3])<<24 |
		uint64(p[at+4])<<32 | uint64(p[at+5])<<40 | uint64(p[at+6])<<48 | uint64(p[at+7])<<56
}

/*
================
TestStallOfferPriceCaps

Off, the native 1,000,000,000 price is the ceiling and the native u32
offer wire is used. On, a 10,000,000,000 price is accepted and stored, and
one above it is refused.
================
*/
func TestStallOfferPriceCaps(t *testing.T) {
	for _, tc := range []struct {
		name    string
		on      bool
		wide    bool
		price   uint64
		refused bool
	}{
		{"off native ceiling", false, false, NativeStallPriceLimit, false},
		{"off above native", false, false, NativeStallPriceLimit + 1, true},
		{"on native u32 wire", true, false, NativeStallPriceLimit, false},
		{"on ten billion", true, true, RaisedStallPriceLimit, false},
		{"on above raised", true, true, RaisedStallPriceLimit + 1, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, owner, _, _ := stallFixture(t)
			rt.RaisedGoldCaps = tc.on
			rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
			out := rt.HandleStallEdit(testDivision, owner, stallAddOffer(tc.price, tc.wide))
			p := out.Frames[0].Payload
			if tc.refused {
				if len(p) != 2 || p[0] != 2 || p[1] != wire.StallErrBadPrice {
					t.Fatalf("price %d answered % X, want a bad-price refusal", tc.price, p)
				}
				if s, _ := rt.Stalls.Get(testDivision, owner.Name); s.Slots[0] != nil {
					t.Fatalf("refused price %d was stored", tc.price)
				}
				return
			}
			if p[0] != 1 {
				t.Fatalf("price %d answered % X, want success", tc.price, p)
			}
			s, _ := rt.Stalls.Get(testDivision, owner.Name)
			if s.Slots[0] == nil || s.Slots[0].Price != tc.price {
				t.Fatalf("stored offer %+v, want price %d", s.Slots[0], tc.price)
			}
		})
	}
}

/*
================
TestStallModifyAnswerUsesShardWidth

A raised shard answers every modify with the u64 price even when the
request itself was the native u32 one; a native shard keeps u32. The
answer is broadcast, so a mismatched width would break every visitor's
decode as well as the owner's.
================
*/
func TestStallModifyAnswerUsesShardWidth(t *testing.T) {
	for _, tc := range []struct {
		name        string
		on          bool
		requestWide bool
		answerWide  bool
		price       uint64
	}{
		{"off native", false, false, false, NativeStallPriceLimit},
		{"on native request", true, false, true, NativeStallPriceLimit},
		{"on wide request", true, true, true, RaisedStallPriceLimit},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, owner, _, _ := stallFixture(t)
			rt.RaisedGoldCaps = tc.on
			rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
			if p := rt.HandleStallEdit(testDivision, owner, stallAddOffer(NativeStallPriceLimit, tc.on)).Frames[0].Payload; p[0] != 1 {
				t.Fatalf("add % X", p)
			}
			price := tc.price
			out := rt.HandleStallEdit(testDivision, owner, stallModifyOffer(price, tc.requestWide))
			p := out.Frames[0].Payload
			priceWidth := 4
			if tc.answerWide {
				priceWidth = 8
			}
			if p[0] != 1 || p[1] != wire.StallEditModify || len(p) != 6+priceWidth {
				t.Fatalf("modify answered % X, want success and a %d-byte price", p, priceWidth)
			}
			got := uint64(0)
			if tc.answerWide {
				got = stallU64(p, 5)
			} else {
				got = uint64(p[5]) | uint64(p[6])<<8 | uint64(p[7])<<16 | uint64(p[8])<<24
			}
			if got != price {
				t.Fatalf("answer price %d, want %d (% X)", got, price, p)
			}
			if s, _ := rt.Stalls.Get(testDivision, owner.Name); s.Slots[0] == nil || s.Slots[0].Price != price {
				t.Fatalf("stored offer %+v, want price %d", s.Slots[0], price)
			}
		})
	}
}

/*
================
TestStallTenBillionSalePaysCommission

A raised shard's networked ten-billion offer sells end to end: the buyer
pays the price, the owner gains it less the network commission, and the
sold notice carries the remaining offer in the raised u64 width.
================
*/
func TestStallTenBillionSalePaysCommission(t *testing.T) {
	rt, owner, buyer, pushed := stallFixture(t)
	rt.RaisedGoldCaps = true
	for _, row := range owner.MissionInventory {
		if row.Slot == 13 {
			second := row
			second.Slot = 14
			owner.MissionInventory = append(owner.MissionInventory, second)
			break
		}
	}
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	for _, offer := range []struct{ slot, bagSlot uint8 }{{0, 13}, {1, 14}} {
		if p := rt.HandleStallEdit(testDivision, owner,
			stallAddOfferAt(offer.slot, offer.bagSlot, RaisedStallPriceLimit, true)).Frames[0].Payload; p[0] != 1 {
			t.Fatalf("add slot %d % X", offer.slot, p)
		}
	}
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 1))
	setGold(buyer, RaisedStallPriceLimit)
	setGold(owner, 0)
	s, _ := rt.Stalls.Get(testDivision, owner.Name)
	gid := enterworld.ObjectIDForCharacter(owner)
	buy := wire.NewWriter(24).U32(gid).U8(0).U64(RaisedStallPriceLimit).U16(20).U8(0).U64(s.Slots[0].Serial).Payload()
	if out := rt.HandleStallNetworkBuy(testDivision, buyer, buy); !bytes.Equal(out.Frames[0].Payload, []byte{1}) {
		t.Fatalf("network buy %+v", out.Frames)
	}
	if goldOf(buyer) != 0 || goldOf(owner) != RaisedStallPriceLimit-stallCommission(RaisedStallPriceLimit) {
		t.Fatalf("gold buyer %d owner %d, want 0/%d", goldOf(buyer), goldOf(owner),
			RaisedStallPriceLimit-stallCommission(RaisedStallPriceLimit))
	}
	sold := lastFrame(t, pushed[owner.Name], wire.OpStallEvent)
	if sold.Payload[0] != wire.StallEventNetworkSold || sold.Payload[1] != 0 {
		t.Fatalf("sold event % X", sold.Payload)
	}
	// The remaining slot-1 offer is the notice's last one, so its u64 price
	// sits just before the 0xFF end marker.
	if got := stallU64(sold.Payload, len(sold.Payload)-9); got != RaisedStallPriceLimit {
		t.Fatalf("sold notice price %d, want %d (% X)", got, RaisedStallPriceLimit, sold.Payload)
	}
}

/*
================
TestStallNetworkListsTenBillion

With the switch on, the network row carries the full ten-billion price in
its native u64 field.
================
*/
func TestStallNetworkListsTenBillion(t *testing.T) {
	rt, owner, buyer, _ := stallFixture(t)
	rt.RaisedGoldCaps = true
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	if p := rt.HandleStallEdit(testDivision, owner, stallAddOffer(RaisedStallPriceLimit, true)).Frames[0].Payload; p[0] != 1 {
		t.Fatalf("add % X", p)
	}
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 1))
	listed := rt.HandleStallNetworkSearch(testDivision, buyer, []byte{0, 0, 40, 0, 0, 0, 0})
	p := listed.Frames[len(listed.Frames)-1].Payload
	// The row ends with the u64 price and then its u64 serial.
	priceAt := len(p) - 16
	price := uint64(p[priceAt]) | uint64(p[priceAt+1])<<8 | uint64(p[priceAt+2])<<16 |
		uint64(p[priceAt+3])<<24 | uint64(p[priceAt+4])<<32 | uint64(p[priceAt+5])<<40 |
		uint64(p[priceAt+6])<<48 | uint64(p[priceAt+7])<<56
	if price != RaisedStallPriceLimit {
		t.Fatalf("network price %d, want %d (frame % X)", price, RaisedStallPriceLimit, p)
	}
}

/*
================
TestStallNetworkSaleTakesCommission

A networked offer bought from afar pays the owner its price less 1%.
================
*/
func TestStallNetworkSaleTakesCommission(t *testing.T) {
	rt, owner, buyer, _ := stallFixture(t)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditAdd, 0, 13, 20, 0, 0xe8, 3, 0, 0, 0, 0, 0, 0, 0))
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 1))
	s, _ := rt.Stalls.Get(testDivision, owner.Name)
	gid := enterworld.ObjectIDForCharacter(owner)
	stale := wire.NewWriter(24).U32(gid).U8(0).U64(1000).U16(20).U8(0).U64(s.Slots[0].Serial + 1).Payload()
	if out := rt.HandleStallNetworkBuy(testDivision, buyer, stale); !bytes.Equal(out.Frames[0].Payload, []byte{2, wire.StallErrNetworkStale}) {
		t.Fatalf("a stale row answered %+v", out.Frames)
	}
	buy := wire.NewWriter(24).U32(gid).U8(0).U64(1000).U16(20).U8(0).U64(s.Slots[0].Serial).Payload()
	if out := rt.HandleStallNetworkBuy(testDivision, buyer, buy); !bytes.Equal(out.Frames[0].Payload, []byte{1}) {
		t.Fatalf("network buy %+v", out.Frames)
	}
	if goldOf(buyer) != 4000 || goldOf(owner) != 5990 {
		t.Fatalf("gold %d / %d", goldOf(buyer), goldOf(owner))
	}
}

/*
================
TestStallNetworkDegreeIsTheItemsDegree

A non-equipment item's degree is its class (reference server): a class-3 expendable
lists under a third-degree search, not a first-degree one.
================
*/
func TestStallNetworkDegreeIsTheItemsDegree(t *testing.T) {
	rt, owner, buyer, _ := stallFixture(t)
	items := rt.deps.(*enterworld.Deps).Items.(staticItemSource)
	stone := *items["ITEM_ETC_HP_POTION_01"]
	stone.NativeFields = stone.NativeFields.With("itemClass", 3)
	items["ITEM_ETC_HP_POTION_01"] = &stone
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Stones").Payload())
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditAdd, 0, 13, 20, 0, 0x2c, 1, 0, 0, 0, 0, 0, 0, 0))
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 1))
	for _, c := range []struct {
		degree, rows byte
	}{{3, 1}, {1, 0}} {
		p := rt.HandleStallNetworkSearch(testDivision, buyer, []byte{0, 0, 40, 0, 0, 0, c.degree})
		if got := p.Frames[len(p.Frames)-1].Payload; got[1] != c.rows {
			t.Errorf("degree %d search % X, want %d rows", c.degree, got, c.rows)
		}
	}
}

/*
================
TestStallCreateStopsAWalkingHost

BR thread "Stall Jackson": a host opening a stall on the move kept
walking with the stall up. The original admits the stall and stops the
host first: the walk settles at the live point, the stop (B2F5) reaches
the host and its viewers ahead of the create answer, and the pending
attack command is gone.
================
*/
func TestStallCreateStopsAWalkingHost(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	key := simulation.WorldKey(testDivision, owner.Name)
	now := rt.Now().UnixMilli()
	before := rt.Worlds.Update(key,
		func() simulation.WorldState { return simulation.SeedWorldState(owner) },
		func(w *simulation.WorldState) {
			from := w.Spawn
			w.Spawn.X += 200
			w.MoveSegment = &simulation.MoveSegment{From: from, StartedAtMs: now - 2000, ArrivesAtMs: now + 2000}
		})
	want := before.LiveSpawnAt(now)
	rt.setCombatIntent(basicAttackIntent{DivisionID: testDivision, CharacterName: owner.Name, TargetGid: 7})

	out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	if len(out.Frames) < 2 || out.Frames[0].Opcode != wire.OpObjectSourceCorrection || out.Frames[1].Opcode != wire.OpStallCreateResult ||
		!bytes.Equal(out.Frames[1].Payload, []byte{1}) {
		t.Fatalf("create frames %+v, want the stop then a successful create", out.Frames)
	}
	for name, frames := range map[string][]wire.Frame{"host": out.Frames, "viewers": out.Broadcast} {
		stop, ok := findCorrection(frames)
		if !ok || stop.Gid != enterworld.ObjectIDForCharacter(owner) || stop.Position.X != float32(want.X) || stop.Position.Z != float32(want.Z) {
			t.Fatalf("%s stop %+v (%v), want %+v", name, stop, ok, want)
		}
	}
	after := rt.Worlds.Snapshot(key, func() simulation.WorldState { panic("lost world") })
	if after.MovingAt(rt.Now().UnixMilli()) || after.Spawn.X != want.X || after.Spawn.Z != want.Z {
		t.Fatalf("host still walking with the stall up: %+v, want standing at %+v", after, want)
	}
	rt.basicAttackIntentsMu.Lock()
	_, pending := rt.basicAttackIntents[key]
	rt.basicAttackIntentsMu.Unlock()
	if pending {
		t.Fatal("the host's pending attack survived the stall opening")
	}
}

/*
================
TestStallFullRefusalKeepsTheNativeWord

#2357: an offer added to a stall whose slots are all taken is refused
with the native word 0x30 (result 0x3C30, proven in the native stall
module). No row of the client's stall notice category names 0x30, so
the refusal prints nothing, as it does natively. The 0x18 market-full
row sent for a while (#2414) is a row the native server never sends
here; this test pins the native word so the silence is not "fixed"
into a wrong line again.
================
*/
func TestStallFullRefusalKeepsTheNativeWord(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	if wire.StallErrStallFull != 0x30 {
		t.Fatalf("stall-full refusal byte %#x, want 0x30 (the native full-stall word)", wire.StallErrStallFull)
	}
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	// Eleven offerable stacks: the fixture's slot 13 plus slots 21..30
	// (slot 20 holds the fixture's sword); the stall takes ten.
	for slot := uint8(21); slot <= 30; slot++ {
		owner.MissionInventory = append(owner.MissionInventory, enterworld.InventoryRow{
			Slot: int64(slot), RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01", TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 20,
		})
	}
	for _, bag := range append([]uint8{13}, 21, 22, 23, 24, 25, 26, 27, 28, 29) {
		out := rt.HandleStallEdit(testDivision, owner, stallAddOfferAt(0, bag, 5, false))
		if p := out.Frames[0].Payload; len(p) == 0 || p[0] != 1 {
			t.Fatalf("add from bag %d answered % X, want success", bag, p)
		}
	}
	s, _ := rt.Stalls.Get(testDivision, owner.Name)
	stored := 0
	for _, offer := range s.Slots {
		if offer != nil {
			stored++
		}
	}
	if stored != 10 {
		t.Fatalf("stall holds %d offers, want 10", stored)
	}
	out := rt.HandleStallEdit(testDivision, owner, stallAddOfferAt(0, 30, 5, false))
	p := out.Frames[0].Payload
	if len(p) != 2 || p[0] != 2 || p[1] != 0x30 {
		t.Fatalf("eleventh offer answered % X, want the native full-stall refusal [2 0x30]", p)
	}
}

/*
================
TestStallNoStallRefusalKeepsTheNativeByte

#2357: closing, editing or visiting with no stall in play is refused
with result byte 0x2A (result 0x3C2A), the native no-stall answer on
all three lanes. No row of the client's stall notice category names
0x2A, so the refusal prints nothing, as it does natively; the byte is
pinned so the silence is not "fixed" into a wrong line.
================
*/
func TestStallNoStallRefusalKeepsTheNativeByte(t *testing.T) {
	if stallErrNotHost != 0x2A {
		t.Fatalf("no-stall refusal byte %#x, want 0x2a (the native no-stall word)", stallErrNotHost)
	}
	rt, owner, buyer, _ := stallFixture(t)
	refusal := func(name string, out OpResult, opcode uint16) {
		t.Helper()
		if len(out.Frames) != 1 || out.Frames[0].Opcode != opcode {
			t.Fatalf("%s answered %+v, want one %#x answer", name, out.Frames, opcode)
		}
		if p := out.Frames[0].Payload; len(p) != 2 || p[0] != 2 || p[1] != 0x2A {
			t.Fatalf("%s answered % X, want the native no-stall refusal [2 0x2a]", name, p)
		}
	}
	refusal("close", rt.HandleStallClose(testDivision, buyer, nil), wire.OpStallCloseResult)
	refusal("edit", rt.HandleStallEdit(testDivision, buyer, stallEdit(wire.StallEditOpen, 1, 1)), wire.OpStallEditResult)
	refusal("visit", rt.HandleStallVisit(testDivision, buyer,
		wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(owner)).Payload()), wire.OpStallVisitResult)
}

/*
================
TestStallCreateLeavesAStandingHostAlone

A standing host gets no stop frame: the create answer comes first, as
before.
================
*/
func TestStallCreateLeavesAStandingHostAlone(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	if out.Frames[0].Opcode != wire.OpStallCreateResult || len(out.Broadcast) != 0 {
		t.Fatalf("create frames %+v broadcast %+v, want only the create answer", out.Frames, out.Broadcast)
	}
}

/*
================
stallSilentRefusal

One [2][code] refusal frame on the expected answer opcode.
================
*/
func stallSilentRefusal(t *testing.T, out OpResult, opcode uint16, code uint8) {
	t.Helper()
	if len(out.Frames) != 1 || out.Frames[0].Opcode != opcode {
		t.Fatalf("answered %+v, want one %#x answer", out.Frames, opcode)
	}
	if p := out.Frames[0].Payload; len(p) != 2 || p[0] != 2 || p[1] != code {
		t.Fatalf("answered % X, want the silent refusal [2 %#x]", p, code)
	}
}

/*
================
TestStallBadBagSlotRefusalKeepsTheNativeByte

#2358: an offer drawn from an empty bag slot is refused with word
0x06 (result 0x3C06). Packed address 0x0A06 names no row of the
client's category 0x0A dispatch and no later source words it (the
nearest rows, 0x05 invalid operation and 0x08 invalid price, name
other refusals), so the refusal prints nothing, as it does
natively; the byte is pinned so the silence is not "fixed" into a
wrong line.
================
*/
func TestStallBadBagSlotRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrBadBagSlot != 0x06 {
		t.Fatalf("bad-bag-slot refusal byte %#x, want 0x06 (the native word)", wire.StallErrBadBagSlot)
	}
	rt, owner, _, _ := stallFixture(t)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditAdd, 0, 14, 5, 0, 0x2c, 1, 0, 0, 0, 0, 0, 0, 0))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrBadBagSlot)
}

/*
================
TestStallBadCountRefusalKeepsTheNativeByte

#2358: an offer count of zero (or above the bag stack) is refused
with word 0x07 (result 0x3C07). Packed address 0x0A07 names no row
of the client's category 0x0A dispatch and no later source words
it - 0x12 inventory full is bag space, not a count - so the
refusal prints nothing, as it does natively.
================
*/
func TestStallBadCountRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrBadCount != 0x07 {
		t.Fatalf("bad-count refusal byte %#x, want 0x07 (the native word)", wire.StallErrBadCount)
	}
	rt, owner, _, _ := stallFixture(t)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditAdd, 0, 13, 0, 0, 0x2c, 1, 0, 0, 0, 0, 0, 0, 0))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrBadCount)
}

/*
================
TestStallNameLengthRefusalKeepsTheNativeByte

#2358: a title longer than the stall text cap is refused with
word 0x09 (result 0x3C09), on create and on the title edit.
Packed address 0x0A09 names no row of the client's category 0x0A
dispatch and no later source words it: 0x38 forbids characters in
the name and the later client's NOT_INPUT_FMARKETNAME prompts for
an empty name at its own window - neither is a length refusal,
and the later client's 0x3Cxx switch has no 0x3C09 case. The
refusal prints nothing, as it does natively.
================
*/
func TestStallNameLengthRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrNameLength != 0x09 {
		t.Fatalf("name-length refusal byte %#x, want 0x09 (the native word)", wire.StallErrNameLength)
	}
	rt, owner, _, _ := stallFixture(t)
	long := strings.Repeat("a", stall.TextLimit+1)
	out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr(long).Payload())
	stallSilentRefusal(t, out, wire.OpStallCreateResult, wire.StallErrNameLength)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	out = rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditTitle, wire.NewWriter(8).WStr(long).Payload()...))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrNameLength)
}

/*
================
TestStallCreateChatSanctionReplacesTheTitle

#5746, the native 0x4F0A00 replacement (by way of 0x40B870): a
chat-sanctioned host's typed title never reaches the stall - the stall
opens under the character's name plus one stock phrase. The
unsanctioned host keeps the typed title, and the length check still
judges the typed title: an over-long one refuses even under the
sanction, because the replacement happens after the check.
================
*/
func TestStallCreateChatSanctionReplacesTheTitle(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	payload := wire.NewWriter(16).WStr("Cheap pots here").Payload()
	out := rt.handleStallCreate(testDivision, owner, payload, true)
	if !bytes.Equal(out.Frames[0].Payload, []byte{1}) || out.Frames[1].Opcode != wire.OpStallOpened {
		t.Fatalf("sanctioned create %+v", out.Frames)
	}
	opened, ok := rt.Stalls.Get(testDivision, owner.Name)
	if !ok {
		t.Fatal("the sanctioned stall did not open")
	}
	if opened.Title == "Cheap pots here" || !strings.HasPrefix(opened.Title, owner.Name) {
		t.Fatalf("sanctioned title %q", opened.Title)
	}
	suffix := strings.TrimPrefix(opened.Title, owner.Name)
	stock := false
	for _, phrase := range stallSanctionTitles {
		if suffix == phrase {
			stock = true
		}
	}
	if !stock {
		t.Fatalf("title suffix %q is not one of the stock phrases", suffix)
	}

	rt, owner, _, _ = stallFixture(t)
	out = rt.handleStallCreate(testDivision, owner, payload, false)
	if opened, ok := rt.Stalls.Get(testDivision, owner.Name); !ok || opened.Title != "Cheap pots here" {
		t.Fatalf("unsanctioned create %+v, stall %+v %v", out.Frames, opened, ok)
	}

	rt, owner, _, _ = stallFixture(t)
	long := wire.NewWriter(256).WStr(strings.Repeat("a", stall.TextLimit+1)).Payload()
	out = rt.handleStallCreate(testDivision, owner, long, true)
	stallSilentRefusal(t, out, wire.OpStallCreateResult, wire.StallErrNameLength)
	if _, ok := rt.Stalls.Get(testDivision, owner.Name); ok {
		t.Fatal("an over-long typed title opened under the sanction")
	}
}

/*
================
TestStallGreetingRefusalKeepsTheNativeByte

#2358: a greeting longer than the stall text cap is refused with
word 0x0A (result 0x3C0A). Packed address 0x0A0A names no row of
the client's category 0x0A dispatch and no later source words a
refused greeting at all, so the refusal prints nothing, as it
does natively.
================
*/
func TestStallGreetingRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrGreeting != 0x0A {
		t.Fatalf("greeting refusal byte %#x, want 0x0a (the native word)", wire.StallErrGreeting)
	}
	rt, owner, _, _ := stallFixture(t)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	long := strings.Repeat("a", stall.TextLimit+1)
	out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditGreeting, wire.NewWriter(8).WStr(long).Payload()...))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrGreeting)
}

/*
================
TestStallTextCapCountsWideUnits

#5747 (audit U18-08): the title and greeting cap counts the units
the stall reads carry, not characters. Natively the reader's own
string length is compared to 0x40 (title 1..64, else 0x3C09;
greeting up to 64, else 0x3C0A); on this port's wire a read unit
is a wide (UTF-16) unit - the count the wstr carries and the
client's own input clips by - so a character above the BMP counts
two. 33 such characters (66 units, 33 runes) are refused on the
create, the greeting edit and the title edit; 32 (exactly 64
units) pass.
================
*/
func TestStallTextCapCountsWideUnits(t *testing.T) {
	over := strings.Repeat("\U0001F600", 33)
	atCap := strings.Repeat("\U0001F600", 32)
	rt, owner, _, _ := stallFixture(t)
	out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr(over).Payload())
	stallSilentRefusal(t, out, wire.OpStallCreateResult, wire.StallErrNameLength)
	if out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr(atCap).Payload()); !bytes.Equal(out.Frames[0].Payload, []byte{1}) {
		t.Fatalf("a 64-unit title was refused: %+v", out.Frames)
	}
	out = rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditGreeting, wire.NewWriter(8).WStr(over).Payload()...))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrGreeting)
	out = rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditTitle, wire.NewWriter(8).WStr(over).Payload()...))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrNameLength)
}

/*
================
TestStallNotVisitingRefusalKeepsTheNativeByte

#2358: leaving (or buying) with no visit open is refused with
word 0x0F (result 0x3C0F). Packed address 0x0A0F names no row of
the client's category 0x0A dispatch and no later source words it
- 0x15 host left tells a visitor the shop closed; it is not the
visitor's own missing visit - so the refusal prints nothing, as
it does natively.
================
*/
func TestStallNotVisitingRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrNotVisiting != 0x0F {
		t.Fatalf("not-visiting refusal byte %#x, want 0x0f (the native word)", wire.StallErrNotVisiting)
	}
	rt, _, buyer, _ := stallFixture(t)
	out := rt.HandleStallLeave(testDivision, buyer, nil)
	stallSilentRefusal(t, out, wire.OpStallLeaveResult, wire.StallErrNotVisiting)
}

/*
================
TestStallBadSlotRefusalKeepsTheNativeByte

#2358: editing or buying an empty or out-of-range stall slot is
refused with word 0x10 (result 0x3C10). Packed address 0x0A10
names no row of the client's category 0x0A dispatch and no later
source words it, so the refusal prints nothing, as it does
natively.
================
*/
func TestStallBadSlotRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrBadSlot != 0x10 {
		t.Fatalf("bad-slot refusal byte %#x, want 0x10 (the native word)", wire.StallErrBadSlot)
	}
	rt, owner, _, _ := stallFixture(t)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	out := rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditRemove, 0, 0))
	stallSilentRefusal(t, out, wire.OpStallEditResult, wire.StallErrBadSlot)
}

/*
================
TestStallHasStallRefusalKeepsTheNativeByte

#2358: opening a stall while one is already kept is refused with
word 0x14 (result 0x3C14). Packed address 0x0A14 names no row of
the client's category 0x0A dispatch and no later source words
it - 0x0E market closed speaks to visitors, not to a host opening
twice - so the refusal prints nothing, as it does natively.
================
*/
func TestStallHasStallRefusalKeepsTheNativeByte(t *testing.T) {
	if wire.StallErrHasStall != 0x14 {
		t.Fatalf("has-stall refusal byte %#x, want 0x14 (the native word)", wire.StallErrHasStall)
	}
	rt, owner, _, _ := stallFixture(t)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload())
	out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("More potions").Payload())
	stallSilentRefusal(t, out, wire.OpStallCreateResult, wire.StallErrHasStall)
}
