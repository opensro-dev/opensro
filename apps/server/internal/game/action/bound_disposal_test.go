/*
===========================================================================

bound_disposal_test.go - port-only ownership and settlement regressions

===========================================================================
*/
package action

import (
	"encoding/json"
	"strconv"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const boundTestSupply = "ITEM_MALL_HP_SUPERSET_4_BAG"

/*
================
boundFixtureRow
================
*/
func boundFixtureRow(rt *Runtime, c *domain.Character, account bool) {
	rt.HonorWallet = &recordingWallet{balance: 45}
	refs := rt.deps.ItemReferences().(staticItemSource)
	ref := *refs["ITEM_ETC_HP_POTION_01"]
	ref.Codename = boundTestSupply
	refs[boundTestSupply] = &ref
	c.MissionInventory = []domain.InventoryRow{{Slot: 14, Codename: ref.Codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(), CharacterBound: true, AccountSupply: account, StackCount: 12, VarianceBits: "0"}}
}

/*
================
readDisposal
================
*/
func readDisposal(t *testing.T, rt *Runtime, c *enterworld.Character) uint64 {
	t.Helper()
	var p shopProjection
	if err := json.Unmarshal(rt.shopCatalog(testDivision, c, 17).Payload, &p); err != nil {
		t.Fatal(err)
	}
	if len(p.SaleQuotes) != 1 || p.SaleQuotes[0].Price != "0" || !p.SaleQuotes[0].NoBuyback {
		t.Fatalf("missing zero quote %+v", p.SaleQuotes)
	}
	key, err := strconv.ParseUint(p.SaleQuotes[0].Disposal, 10, 64)
	if err != nil || key == 0 {
		t.Fatal("missing confirmation")
	}
	return key
}

/*
================
TestBoundMerchantDisposal
================
*/
func TestBoundMerchantDisposal(t *testing.T) {
	rt, c := merchantFixture(t)
	boundFixtureRow(rt, c, false)
	gold := goldOf(c)
	q := wire.ItemMoveRequest{MovementType: 9, NpcGID: 17, SourceSlot: 14, Quantity: 5}
	first := readDisposal(t, rt, c)
	for _, token := range []uint64{0, first + 1} {
		q.Disposal = token
		if trade(t, rt, c, q).Frames[0].Payload[0] == 1 {
			t.Fatal("unconfirmed destruction")
		}
	}
	q.Disposal = first
	c.MissionInventory[0].StackCount++
	if trade(t, rt, c, q).Frames[0].Payload[0] == 1 {
		t.Fatal("stale quantity")
	}
	q.Disposal = readDisposal(t, rt, c)
	if trade(t, rt, c, q).Frames[0].Payload[0] != 1 || c.MissionInventory[0].StackCount != 8 {
		t.Fatal("partial disposal failed")
	}
	if trade(t, rt, c, q).Frames[0].Payload[0] == 1 {
		t.Fatal("replayed destruction")
	}
	q.Quantity = 8
	q.Disposal = readDisposal(t, rt, c)
	if trade(t, rt, c, q).Frames[0].Payload[0] != 1 || len(c.MissionInventory) != 0 || len(c.Buyback) != 0 || goldOf(c) != gold || rt.HonorWallet.Balance(c) != 45 {
		t.Fatal("settlement changed value or left an item")
	}
}

/*
================
TestBoundRetirementProtection
================
*/
func TestBoundRetirementProtection(t *testing.T) {
	i := inventory.Item{CharacterBound: true, TypeFlags: wire.PackTypeFlags(3, 2, 1, 1), Quantity: 1}
	if !disposalAllowed(nil, i) {
		t.Fatal("unused pet blocked")
	}
	// Owner 2026-12-17: every bound item sells for 0, a trained pet too.
	for _, p := range []*domain.CharacterCOS{{Level: 2}, {Experience: 1}, {Training: domain.PetTraining{BonusPoints: 1}}} {
		i.Summon = p
		if !disposalAllowed(nil, i) {
			t.Fatalf("trained pet %+v blocked", p)
		}
	}
	// Never one whose sale would take something else along.
	for _, p := range []*domain.CharacterCOS{
		{Summoned: true}, {Mounted: true},
		{Container: &domain.COSContainer{Rows: []domain.InventoryRow{{Slot: 0}}}},
		{Fellow: &domain.FellowLoadout{StoredSP: 1}},
	} {
		i.Summon = p
		if disposalAllowed(nil, i) {
			t.Fatalf("unsafe retirement %+v", p)
		}
	}
	i = inventory.Item{CharacterBound: true, Quantity: 1, Codename: "ITEM_MALL_GACHA_CARD", TypeFlags: wire.PackTypeFlags(3, 3, 13, 1)}
	if !disposalAllowed(nil, i) {
		t.Fatal("bound card blocked")
	}
	for _, name := range []string{"ITEM_MALL_GACHA_CARD_WIN", "ITEM_MALL_GACHA_CARD_LOSE"} {
		i.Codename = name
		i.TypeFlags = wire.PackTypeFlags(3, 3, 14, 2)
		i.MagicOptions = []uint64{123, 3}
		c := disposalChallenge{npc: 1}
		q, ok := c.quote(nil, i)
		if !ok || q.Price != "0" || !q.NoBuyback || q.Disposal == "" {
			t.Fatalf("missing destructive quote for %s", name)
		}
		token := c.token(i)
		i.MagicOptions[0]++
		if c.token(i) == token {
			t.Fatal("changed reward accepted stale quote")
		}
	}
}

/*
================
TestBoundRoomBothEndpoints
================
*/
func TestBoundRoomBothEndpoints(t *testing.T) {
	for _, account := range []bool{false, true} {
		rt, c, store := storageFixture(t)
		boundFixtureRow(rt, c, account)
		if c.ID <= 0 {
			c.ID = 99
		}
		before := goldOf(c)
		d := wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: 14, DestSlot: 3, NpcGID: 17}
		if trade(t, rt, c, d).Frames[0].Payload[0] != 1 || len(store.room.Rows) != 1 {
			t.Fatal("deposit refused")
		}
		if (store.room.Rows[0].WarehouseOwner == domain.WarehouseOwnerKey(testDivision, c.ID)) == account || goldOf(c) >= before {
			t.Fatal("owner or keeping fee")
		}
		other := c.Snapshot()
		other.ID++
		boundFixtureRow(rt, other, account)
		w := wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 3, DestSlot: 15, NpcGID: 17}
		if !account {
			room := store.room
			if rt.storageMutation("another", w.MovementType, w, false)(c.Snapshot(), &room) == nil {
				t.Fatal("same numeric ID in another division borrowed a lock")
			}
		}
		for _, q := range []wire.ItemMoveRequest{w, d, {MovementType: wire.MoveTypeStorage, SourceSlot: 3, DestSlot: 2, Quantity: 12}, {MovementType: wire.MoveTypeStorage, SourceSlot: 2, DestSlot: 3}} {
			copy := store.room
			err := rt.storageMutation(testDivision, q.MovementType, q, false)(other, &copy)
			if account {
				if err != nil {
					t.Fatal(err)
				}
				break
			}
			if err == nil {
				t.Fatal("other character touched lock")
			}
		}
		if trade(t, rt, c, w).Frames[0].Payload[0] != 1 || !c.MissionInventory[0].CharacterBound || c.MissionInventory[0].WarehouseOwner != "" {
			t.Fatal("lost binding on withdrawal")
		}
	}
}

/*
================
TestBoundRulesOff
================
*/
func TestBoundRulesOff(t *testing.T) {
	rt, c := merchantFixture(t)
	boundFixtureRow(rt, c, false)
	rt.HonorWallet = nil
	item := invItemsFromBag(c)[0]
	if rt.personalDeposit(item, domain.WarehouseOwnerKey(testDivision, c.ID)) || len(rt.shopSaleQuotes(testDivision, c, rt.NpcRoster[0])) != 0 {
		t.Fatal("inactive rules relaxed binding")
	}
}

/*
================
TestBoundNightFangAtMerchant
================
*/
func TestBoundNightFangAtMerchant(t *testing.T) {
	rt, c := merchantFixture(t)
	rt.HonorWallet = &recordingWallet{}
	refs := rt.deps.ItemReferences().(staticItemSource)
	ref := *refs["ITEM_ETC_HP_POTION_01"]
	ref.Codename = "ITEM_PET2_SCROLL_ASS_JAGUAR_A"
	ref.RefObjID = 41187
	ref.TypeIDs = [4]int64{3, 2, 1, 1}
	refs[ref.Codename] = &ref
	c.MissionInventory = []domain.InventoryRow{{Slot: 14, Codename: ref.Codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(), CharacterBound: true, StackCount: 1, VarianceBits: "0"}}
	q := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 14, Quantity: 1, Disposal: readDisposal(t, rt, c)}
	gold := goldOf(c)
	if trade(t, rt, c, q).Frames[0].Payload[0] != 1 || len(c.MissionInventory) != 0 || goldOf(c) != gold || len(c.Buyback) != 0 {
		t.Fatal("unused Night Fang cannot be retired safely")
	}
}

/*
================
TestBoundGoldCheckoutSeparatesOldCopies
================
*/
func TestBoundGoldCheckoutSeparatesOldCopies(t *testing.T) {
	rt, c, wallet, _ := mallHonorFixture(t)
	refs := rt.deps.ItemReferences().(staticItemSource)
	ref := *refs["ITEM_ETC_HP_POTION_01"]
	ref.Codename = boundTestSupply
	ref.NativeFields = ref.NativeFields.With("maxStack", 2000)
	refs[boundTestSupply] = &ref
	c.MissionInventory = []domain.InventoryRow{{Slot: 14, Codename: ref.Codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(), CharacterBound: true, StackCount: 12, VarianceBits: "0"}}
	p := &rt.mallCatalog.Offers[1]
	p.Count = 1000
	p.Contents = []commerce.Content{{Ref: &ref, Stack: 2000, Data: 1000}}
	rt.mallCatalog.PriceAccessGoods()
	if !p.AccountSupply || p.HonorPrice != 0 {
		t.Fatal("wrong gold offer")
	}
	req := wire.MallPurchase{Group: 852, Shop: 2, Tab: 3, Slot: 1, Package: p.PackageID, Quantity: 1}
	payload, err := req.Encode()
	if err != nil {
		t.Fatal(err)
	}
	rt.HandleItemMove(testDivision, c, payload)
	if len(c.MissionInventory) != 2 || goldOf(c) != mallHonorGold-mallHonorTicketGld || wallet.balance != mallHonorBalance {
		t.Fatalf("wrong settlement %+v", c.MissionInventory)
	}
	for _, r := range c.MissionInventory {
		if !r.CharacterBound || (r.Slot == 14 && (r.AccountSupply || r.StackCount != 12)) || (r.Slot != 14 && (!r.AccountSupply || r.StackCount != 1000)) {
			t.Fatalf("purchase changed origin %+v", r)
		}
	}
}

/*
================
TestBoundGuildBothSwapDirections
================
*/
func TestBoundGuildBothSwapDirections(t *testing.T) {
	rt, c, _, refs := boundPetGuildFixture(t)
	loadPetAndDismiss(t, rt, c, refs, 20)
	pet := bagRowByCodename(c, "SUMMON_PICKUP")
	if pet == nil {
		t.Fatal("missing test pet")
	}
	room := domain.NewAccountStorage()
	q := wire.ItemMoveRequest{SourceSlot: 0, DestSlot: uint8(pet.Slot)}
	if rt.guildTransferAllowed(c, &room, wire.MoveTypeStorageWithdraw, q) {
		t.Fatal("withdrawal could deposit a pet with bound cargo")
	}
	legacy := *pet
	legacy.Slot = 0
	room.Rows = []domain.InventoryRow{legacy}
	q.SourceSlot, q.DestSlot = uint8(pet.Slot), 0
	pet.Summon = nil
	if rt.guildTransferAllowed(c, &room, wire.MoveTypeStorageDeposit, q) {
		t.Fatal("deposit could withdraw a pet with bound cargo")
	}
	room.Rows = nil
	if !rt.guildTransferAllowed(c, &room, wire.MoveTypeStorageDeposit, q) {
		t.Fatal("ordinary deposit refused")
	}
	pet.ForgeBound = true
	q.SourceSlot, q.DestSlot = 0, uint8(pet.Slot)
	if rt.guildTransferAllowed(c, &room, wire.MoveTypeStorageWithdraw, q) {
		t.Fatal("withdrawal could deposit a forged item")
	}
}

/*
================
TestBoundGoldDragonFlagDisposal
================
*/
func TestBoundGoldDragonFlagDisposal(t *testing.T) {
	for _, sex := range []string{"M", "F"} {
		rt, c := merchantFixture(t)
		rt.HonorWallet = &recordingWallet{balance: 45}
		refs := rt.deps.ItemReferences().(staticItemSource)
		ref := *refs["ITEM_ETC_HP_POTION_01"]
		ref.Codename = "ITEM_ETC_E060529_GOLDDRAGONFLAG_" + sex
		ref.TypeIDs = [4]int64{3, 1, 13, 4}
		refs[ref.Codename] = &ref
		c.MissionInventory = []domain.InventoryRow{{Slot: 14, Codename: ref.Codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(), CharacterBound: true, StackCount: 1, VarianceBits: "0", MagicOptions: []uint64{8589934824, 8589934825}}}
		gold := goldOf(c)
		q := wire.ItemMoveRequest{MovementType: 9, NpcGID: 17, SourceSlot: 14, Quantity: 1}
		if trade(t, rt, c, q).Frames[0].Payload[0] == 1 {
			t.Fatal("ordinary sale destroyed flag")
		}
		q.Disposal = readDisposal(t, rt, c)
		if trade(t, rt, c, q).Frames[0].Payload[0] != 1 || len(c.MissionInventory) != 0 || goldOf(c) != gold {
			t.Fatal("confirmed disposal must remove just the bound flag for zero gold")
		}
	}
	i := inventory.Item{CharacterBound: true, Quantity: 1, Codename: "ITEM_ETC_E060529_GOLDDRAGONFLAG_M", TypeFlags: wire.PackTypeFlags(3, 1, 13, 4), MagicOptions: []uint64{3<<32 | 233, 3<<32 | 232}}
	if !disposalAllowed(nil, i) {
		t.Fatal("stock winter pair")
	}
	// Owner 2026-12-17: enhanced or re-rolled, a bound copy still sells for 0.
	i.Plus = 1
	i.MagicOptions[1] = 3<<32 | 234
	if !disposalAllowed(nil, i) {
		t.Fatal("enhanced flag blocked")
	}
}

func TestBoundStatRecallExit(t *testing.T) {
	i := inventory.Item{CharacterBound: true, Codename: commerce.StatResetScrollItem, TypeFlags: wire.PackTypeFlags(3, 3, 13, 13), Quantity: 1}
	if boundKind(i) != discardSupply {
		t.Fatal("unwanted rebuild scroll stuck")
	}
	i.Quantity++
	if boundKind(i) != "" {
		t.Fatal("discarded stack")
	}
}

/*
================
TestBoundSummonScrollsAllDisposable

Every monster summon item a player can hold bound is disposable at a
merchant, the party scrolls and Pandora's Box included: the reward and attendance tiers pay
them bound, and their 1-, 2- and 5-person siblings were already listed.
================
*/
func TestBoundSummonScrollsAllDisposable(t *testing.T) {
	for _, codename := range []string{
		"ITEM_ETC_E050729_SUMMON_ONE_SCROLL", "ITEM_ETC_E050729_SUMMON_TWO_SCROLL", "ITEM_ETC_E050729_SUMMON_SCROLL",
		PartySummonScrollItem, PartySummonScrollAttendanceItem, PandoraBoxItem,
	} {
		i := inventory.Item{CharacterBound: true, Codename: codename, Quantity: 3}
		if boundKind(i) != discardSupply || !disposalAllowed(nil, i) {
			t.Errorf("bound %s cannot be disposed", codename)
		}
	}
}

/*
================
TestEveryBoundItemSellsForNothing

Owner 2026-12-17: every character-bound item sells to an NPC for 0 gold,
whatever it is; only a Magic Cube, trade goods and a GM-forged item stay
out. An unbound item that a merchant buys never takes the disposal path
(TestUnsellableItemDisposal covers one that has no other way out).
================
*/
func TestEveryBoundItemSellsForNothing(t *testing.T) {
	for _, i := range []inventory.Item{
		{CharacterBound: true, Quantity: 1, Codename: "ITEM_CH_SWORD_11_A", TypeFlags: wire.PackTypeFlags(3, 1, 6, 2), Plus: 9},
		{CharacterBound: true, Quantity: 5, Codename: "ITEM_ETC_ANY_QUEST_REWARD", TypeFlags: wire.PackTypeFlags(3, 3, 3, 1)},
		{CharacterBound: true, Quantity: 1, Codename: "ITEM_MALL_INVENTORY_ADDITION", TypeFlags: wire.PackTypeFlags(3, 3, 13, 1)},
		{CharacterBound: true, Quantity: 1, Codename: "ITEM_RENTED", TypeFlags: wire.PackTypeFlags(3, 1, 6, 2), RentExpiresUnix: 1},
	} {
		c := disposalChallenge{npc: 1}
		if q, ok := c.quote(nil, i); !ok || q.Price != "0" || q.Disposal == "" {
			t.Errorf("bound %s has no 0-gold quote", i.Codename)
		}
	}
	for _, i := range []inventory.Item{
		{Quantity: 1, Codename: "ITEM_CH_SWORD_11_A", TypeFlags: wire.PackTypeFlags(3, 1, 6, 2)},
		{CharacterBound: true, Quantity: 1, ForgeBound: true, TypeFlags: wire.PackTypeFlags(3, 1, 6, 2)},
		{CharacterBound: true, Quantity: 1, TradeOwner: "trader", TypeFlags: wire.PackTypeFlags(3, 3, 3, 1)},
	} {
		if disposalAllowed(nil, i) {
			t.Errorf("%+v took the disposal path", i)
		}
	}
}

/*
================
TestBoundSealStaffDisposal

BR-261216-2303-DE31: a bound Magic Pang staff (an enhanced degree-9
Seal of Moon weapon with magic options and its one Market sale left)
had no disposal quote. Owner 2026-12-17: every bound item sells for 0
gold. The confirmed disposal removes it and pays nothing; an ordinary
sale never destroys it.
================
*/
func TestBoundSealStaffDisposal(t *testing.T) {
	rt, c := merchantFixture(t)
	rt.HonorWallet = &recordingWallet{balance: 45}
	refs := rt.deps.ItemReferences().(staticItemSource)
	ref := *refs["ITEM_CH_SWORD_01_A_RARE"]
	ref.Codename = "ITEM_EU_STAFF_09_SET_A_RARE"
	refs[ref.Codename] = &ref
	c.MissionInventory = []domain.InventoryRow{{Slot: 14, Codename: ref.Codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(),
		CharacterBound: true, RewardSale: true, StackCount: 1, Plus: 3, VarianceBits: "0", MagicOptions: []uint64{8589934824, 8589934825}}}
	gold := goldOf(c)
	q := wire.ItemMoveRequest{MovementType: 9, NpcGID: 17, SourceSlot: 14, Quantity: 1}
	if trade(t, rt, c, q).Frames[0].Payload[0] == 1 {
		t.Fatal("ordinary sale destroyed the staff")
	}
	q.Disposal = readDisposal(t, rt, c)
	if trade(t, rt, c, q).Frames[0].Payload[0] != 1 || len(c.MissionInventory) != 0 || goldOf(c) != gold {
		t.Fatal("confirmed disposal must remove the bound staff for zero gold")
	}
}

/*
================
unsellableFixture

A merchant's customer holding one unbound item whose row forbids both
sale and drop.
================
*/
func unsellableFixture(t *testing.T, codename string, typeIDs [4]int64) (*Runtime, *enterworld.Character, wire.ItemMoveRequest) {
	t.Helper()
	rt, c := merchantFixture(t)
	rt.HonorWallet = &recordingWallet{balance: 45}
	refs := rt.deps.ItemReferences().(staticItemSource)
	ref := *refs["ITEM_ETC_HP_POTION_01"]
	ref.Codename, ref.TypeIDs, ref.CanDrop = codename, typeIDs, false
	ref.NativeFields = ref.NativeFields.With("canSell", 0)
	refs[codename] = &ref
	c.MissionInventory = []domain.InventoryRow{{Slot: 14, Codename: codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(), StackCount: 1, VarianceBits: "0"}}
	return rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 14, Quantity: 1}
}

/*
================
TestUnsellableItemDisposal

BR-261223-0834-B3C3: the two EXP helpers every character starts with can
be neither sold nor dropped, so they held two bag slots for good. The
confirmed disposal removes one for 0 gold; an ordinary sale never does.
================
*/
func TestUnsellableItemDisposal(t *testing.T) {
	for _, codename := range []string{"ITEM_ETC_E060118_60EXP_HELP", "ITEM_ETC_E060118_100EXP_HELP"} {
		rt, c, q := unsellableFixture(t, codename, [4]int64{3, 3, 13, 4})
		gold := goldOf(c)
		if trade(t, rt, c, q).Frames[0].Payload[0] == 1 {
			t.Fatalf("%s: an unconfirmed sale destroyed it", codename)
		}
		q.Disposal = readDisposal(t, rt, c)
		result := trade(t, rt, c, q)
		if result.Frames[0].Payload[0] != 1 || len(c.MissionInventory) != 0 {
			t.Fatalf("%s: the confirmed disposal left it in the bag", codename)
		}
		if goldOf(c) != gold || len(c.Buyback) != 0 {
			t.Fatalf("%s: the disposal paid gold or kept a buyback", codename)
		}
		last := result.Frames[len(result.Frames)-1]
		if last.Opcode != rt.shopCatalog(testDivision, c, q.NpcGID).Opcode {
			t.Fatalf("%s: the disposal ended without the new catalogue", codename)
		}
	}
}

/*
================
TestUnsellableItemsKeptOut

Quest items of either class, and items with a way out of their own, get
no disposal; neither does any item while the bound rules are off.
================
*/
func TestUnsellableItemsKeptOut(t *testing.T) {
	for codename, typeIDs := range map[string][4]int64{
		"ITEM_QNO_AR_006_01": {3, 3, 9, 0}, "ITEM_QNO_CH_HWAN_1_4_04": {3, 3, 13, 1},
	} {
		rt, c, _ := unsellableFixture(t, codename, typeIDs)
		if quotes := rt.shopSaleQuotes(testDivision, c, rt.NpcRoster[0]); len(quotes) != 0 {
			t.Errorf("quest item %s was offered for disposal: %+v", codename, quotes)
		}
	}
	rt, c, _ := unsellableFixture(t, "ITEM_ETC_E060118_60EXP_HELP", [4]int64{3, 3, 13, 4})
	ref := rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_E060118_60EXP_HELP"]
	item := invItemsFromBag(c)[0]
	ref.CanDrop = true
	if disposalAllowed(ref, item) {
		t.Error("a droppable item took the disposal path")
	}
	ref.CanDrop = false
	rental, loaded := item, item
	rental.RentExpiresUnix, loaded.Summon = 1, &domain.CharacterCOS{Level: 1}
	if disposalAllowed(ref, rental) || disposalAllowed(ref, loaded) || !disposalAllowed(ref, item) {
		t.Error("only the plain item may take the disposal path")
	}
	rt.HonorWallet = nil
	if quotes := rt.shopSaleQuotes(testDivision, c, rt.NpcRoster[0]); len(quotes) != 0 {
		t.Errorf("inactive rules offered a disposal: %+v", quotes)
	}
}

/*
================
TestUnsellableItemNeedsExactZeroPermission

Only a CanSell of exactly 0 says a merchant refuses the item. A missing
or malformed value offers no disposal, and one that turns malformed after
the quote stops the confirmed removal too.
================
*/
func TestUnsellableItemNeedsExactZeroPermission(t *testing.T) {
	const codename = "ITEM_ETC_E060118_60EXP_HELP"
	malformed := map[string]func(*enterworld.ItemRef){
		"missing":  func(ref *enterworld.ItemRef) { ref.NativeFields = ref.NativeFields.Without("canSell") },
		"empty":    func(ref *enterworld.ItemRef) { ref.NativeFields = "" },
		"negative": func(ref *enterworld.ItemRef) { ref.NativeFields = ref.NativeFields.With("canSell", -1) },
		"wide":     func(ref *enterworld.ItemRef) { ref.NativeFields = ref.NativeFields.With("canSell", 256) },
		"fraction": func(ref *enterworld.ItemRef) { ref.NativeFields = ref.NativeFields.With("canSell", 1.5) },
	}
	for name, spoil := range malformed {
		rt, c, q := unsellableFixture(t, codename, [4]int64{3, 3, 13, 4})
		ref := rt.deps.ItemReferences().(staticItemSource)[codename]
		q.Disposal = readDisposal(t, rt, c)
		spoil(ref)
		if trade(t, rt, c, q).Frames[0].Payload[0] == 1 || len(c.MissionInventory) != 1 {
			t.Errorf("%s: a confirmed disposal removed the item", name)
		}
		if quotes := rt.shopSaleQuotes(testDivision, c, rt.NpcRoster[0]); len(quotes) != 0 {
			t.Errorf("%s: offered %+v", name, quotes)
		}
	}
}
