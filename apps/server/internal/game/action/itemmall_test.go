/*
===========================================================================

itemmall_test.go - mall handler admission and atomic delivery boundaries

Persistence concurrency and SQL binding are tested in store. These tests
exercise the actual 706D dispatch and catalogue-address trust boundary.

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"reflect"
	"testing"
)

/*
================
mallTestAuthority
================
*/
type mallTestAuthority struct {
	balance domain.MallBalance
	// The live record the store knows: set, the fake refuses any other
	// record (a snapshot) as the store does ("mall: unknown character").
	known         *domain.Character
	calls         int
	fail          bool
	history       []domain.SilkHistoryRow
	historyTotal  uint32
	received      []domain.SilkHistoryRow
	receivedTotal uint32
}

/*
================
MallBalance
================
*/
func (a *mallTestAuthority) MallBalance(c *domain.Character) (domain.MallBalance, error) {
	if a.known != nil && c != a.known {
		return domain.MallBalance{}, errors.New("mall: unknown character")
	}
	return a.balance, nil
}

/*
================
PurchaseMall
================
*/
func (a *mallTestAuthority) PurchaseMall(c *domain.Character, cost domain.MallBalance, grant func(rows []domain.InventoryRow, earnedOnly bool) ([]domain.InventoryRow, error)) (domain.MallBalance, error) {
	a.calls++
	if uint64(cost.Silk) > uint64(a.balance.Silk)+uint64(a.balance.EarnedSilk) || cost.GiftSilk > a.balance.GiftSilk || cost.Points > a.balance.Points {
		return a.balance, domain.MallInsufficientCurrency{}
	}
	// The fake decides earnedOnly the way the store does (earned first,
	// silk alone): the handler's bound marking is what is under test here.
	earnedOnly := cost.Silk > 0 && cost.GiftSilk == 0 && cost.Points == 0 && cost.Silk <= a.balance.EarnedSilk
	rows, err := grant(c.Snapshot().MissionInventory, earnedOnly)
	if err != nil {
		return a.balance, err
	}
	if a.fail {
		return a.balance, errors.New("durable commit failed")
	}
	earnedTaken := min(cost.Silk, a.balance.EarnedSilk)
	a.balance.EarnedSilk -= earnedTaken
	a.balance.Silk -= cost.Silk - earnedTaken
	a.balance.GiftSilk -= cost.GiftSilk
	a.balance.Points -= cost.Points
	c.MissionInventory = rows
	return a.balance, nil
}

/*
================
SilkHistory
================
*/
func (a *mallTestAuthority) SilkHistory(*domain.Character, int, int) ([]domain.SilkHistoryRow, uint32, error) {
	return a.history, a.historyTotal, nil
}

/*
================
SilkReceived
================
*/
func (a *mallTestAuthority) SilkReceived(*domain.Character, int, int) ([]domain.SilkHistoryRow, uint32, error) {
	return a.received, a.receivedTotal, nil
}

/*
================
mallFixture
================
*/
func mallFixture() (*Runtime, *enterworld.Character, *mallTestAuthority, wire.MallPurchase) {
	c := testCharacter()
	refs := testItems()
	rt, _ := newTestRuntime(c, refs)
	authority := &mallTestAuthority{balance: domain.MallBalance{Silk: 100, GiftSilk: 20, Points: 10}}
	rt.mallAuthority = authority
	rt.mallCatalog = &commerce.MallCatalog{Offers: []commerce.MallPackage{{MallAddress: commerce.MallAddress{Group: 852, Shop: 2, Tab: 3, Slot: 4}, PackageID: 100, CurrencyMask: 22, Silk: 30, GiftSilk: 2, AllowsPoints: true, PurchaseLimit: 5, Contents: []commerce.Content{{Ref: refs["ITEM_ETC_HP_POTION_01"], Stack: 50, Data: 10}}}}}
	q := wire.MallPurchase{Group: 852, Shop: 2, Tab: 3, Slot: 4, Package: 100, Quantity: 2, Points: 5}
	return rt, c, authority, q
}

/*
================
TestMallNativePurchaseDispatch
================
*/
func TestMallNativePurchaseDispatch(t *testing.T) {
	rt, c, authority, q := mallFixture()
	payload, err := q.Encode()
	if err != nil {
		t.Fatal(err)
	}
	result := rt.HandleItemMove(testDivision, c, payload)
	if len(result.Frames) != 3 || result.Frames[0].Opcode != 14 || result.Frames[1].Opcode != opMallCatalog || result.Frames[2].Opcode != wire.OpItemMoveResponse {
		t.Fatalf("unexpected purchase frames: %+v", result)
	}
	want := domain.MallBalance{Silk: 45, GiftSilk: 16, Points: 5}
	if authority.balance != want {
		t.Fatalf("wrong debit: %+v", authority.balance)
	}
	var projection mallProjection
	if err := json.Unmarshal(result.Frames[1].Payload, &projection); err != nil {
		t.Fatal(err)
	}
	if projection.MallBalance != want || len(projection.Items) != 1 || projection.Items[0].Slot != 13 {
		t.Fatalf("wrong committed projection: %+v", projection)
	}
	item, ok := inventory.New(invItemsFromBag(c), domain.DefaultInventorySize).At(13)
	if !ok || item.Quantity != 20 {
		t.Fatalf("lost authored package quantity: %+v", item)
	}
	wantReply := []byte{1, 0x18, 0x54, 3, 2, 3, 4, 1, 13, 2, 0}
	if !bytes.Equal(result.Frames[2].Payload, wantReply) {
		t.Fatalf("wrong native ack: %x", result.Frames[2].Payload)
	}
}

/*
================
TestMallSilkHistoryLists

A shipped client's period-only inquiry gets the version-1 Buying list
frame (no list key, the key set its decoder pins); a listed inquiry
gets version 2 echoing the list - uses for "buy", credits for the
Obtained list's "receive" (#3916). An unknown list is refused.
================
*/
func TestMallSilkHistoryLists(t *testing.T) {
	rt, c, authority, _ := mallFixture()
	authority.history = []domain.SilkHistoryRow{{AtMs: 2_000, Charged: 30}}
	authority.historyTotal = 30
	authority.received = []domain.SilkHistoryRow{{AtMs: 3_000, Charged: 500}}
	authority.receivedTotal = 500

	shipped := rt.HandleMallSilkHistory(testDivision, c, []byte(`{"period":1}`))
	if len(shipped.Frames) != 1 || shipped.Frames[0].Opcode != opMallSilkHistory {
		t.Fatalf("unexpected shipped answer: %+v", shipped)
	}
	if bytes.Contains(shipped.Frames[0].Payload, []byte(`"list"`)) {
		t.Fatalf("version-1 frame grew a list key: %s", shipped.Frames[0].Payload)
	}
	var answer mallSilkHistoryProjection
	if err := json.Unmarshal(shipped.Frames[0].Payload, &answer); err != nil {
		t.Fatal(err)
	}
	if answer.Version != mallSilkHistoryVersionShipped || answer.Period != 1 || answer.Total != 30 ||
		len(answer.Rows) != 1 || answer.Rows[0].At != 2 || answer.Rows[0].Charged != 30 {
		t.Fatalf("wrong shipped answer: %+v", answer)
	}

	for list, want := range map[string]struct {
		at      int64
		charged uint32
		total   uint32
	}{mallSilkListBuy: {2, 30, 30}, mallSilkListReceive: {3, 500, 500}} {
		result := rt.HandleMallSilkHistory(testDivision, c, []byte(`{"period":0,"list":"`+list+`"}`))
		if len(result.Frames) != 1 || result.Frames[0].Opcode != opMallSilkHistory {
			t.Fatalf("unexpected %s answer: %+v", list, result)
		}
		answer = mallSilkHistoryProjection{}
		if err := json.Unmarshal(result.Frames[0].Payload, &answer); err != nil {
			t.Fatal(err)
		}
		if answer.Version != mallSilkHistoryVersionListed || answer.List != list || answer.Total != want.total ||
			len(answer.Rows) != 1 || answer.Rows[0].At != want.at || answer.Rows[0].Charged != want.charged {
			t.Fatalf("wrong %s answer: %+v", list, answer)
		}
	}

	refused := rt.HandleMallSilkHistory(testDivision, c, []byte(`{"period":0,"list":"bogus"}`))
	if len(refused.Frames) != 1 || refused.Frames[0].Opcode == opMallSilkHistory {
		t.Fatalf("unknown list answered: %+v", refused)
	}
}

/*
================
TestMallForgedPurchasesCannotMutate
================
*/
func TestMallForgedPurchasesCannotMutate(t *testing.T) {
	for _, kind := range []string{"group", "shop", "tab", "slot", "package", "quantity", "points", "point-policy", "silk-overflow", "gift-overflow", "funds", "full", "commit", "extra-bytes", "truncated", "zero-quantity", "deleted", "unbound"} {
		t.Run(kind, func(t *testing.T) {
			rt, c, authority, q := mallFixture()
			switch kind {
			case "group":
				q.Group++
			case "shop":
				q.Shop++
			case "tab":
				q.Tab++
			case "slot":
				q.Slot++
			case "package":
				q.Package++
			case "quantity":
				q.Quantity = math.MaxUint16
			case "points":
				q.Points = math.MaxUint32
			case "point-policy":
				rt.mallCatalog.Offers[0].AllowsPoints = false
			case "silk-overflow":
				rt.mallCatalog.Offers[0].Silk = math.MaxUint32
			case "gift-overflow":
				rt.mallCatalog.Offers[0].GiftSilk = math.MaxUint32
			case "funds":
				authority.balance.Silk = 1
			case "commit":
				authority.fail = true
			case "full":
				for slot := int64(inventory.EquipmentSlotEnd); slot < int64(domain.DefaultInventorySize); slot++ {
					if slot == 20 {
						continue
					}
					row := c.MissionInventory[0]
					row.Slot = slot
					c.MissionInventory = append(c.MissionInventory, row)
				}
			case "deleted":
				c.DeletePending = true
			}
			before := c.Snapshot()
			balance := authority.balance
			payload, err := q.Encode()
			if err != nil {
				t.Fatal(err)
			}
			switch kind {
			case "extra-bytes":
				payload = append(payload, 0)
			case "truncated":
				payload = payload[:len(payload)-1]
			case "zero-quantity":
				payload[6] = 0
				payload[7] = 0
			case "unbound":
				c = nil
			}
			result := rt.HandleItemMove(testDivision, c, payload)
			if len(result.Frames) != 1 || result.Frames[0].Payload[0] != 2 {
				t.Fatalf("forged purchase accepted: %+v", result)
			}
			if kind == "full" && result.Frames[0].Payload[1] != wire.ErrCodeStorageFull {
				t.Fatal("full bag lost its native refusal code")
			}
			if kind == "funds" && result.Frames[0].Payload[1] != wire.ErrCodeMallInsufficientCurrency {
				t.Fatal("insufficient currency lost its native refusal code")
			}
			if authority.balance != balance || c != nil && !reflect.DeepEqual(before.MissionInventory, c.MissionInventory) {
				t.Fatal("refusal mutated currency or inventory")
			}
		})
	}
}

/*
================
TestMallMonkeyDeliveryStaysCharacterBound
================
*/
func TestMallMonkeyDeliveryStaysCharacterBound(t *testing.T) {
	for _, earned := range []uint32{0, 100} {
		c := testCharacter()
		c.MissionInventory = nil
		refs := testItems()
		ref := &enterworld.ItemRef{Codename: domain.BasicPickupScroll, RefObjID: 7489, TypeIDs: [4]int64{3, 2, 1, 2}}
		refs[ref.Codename] = ref
		rt, _ := newTestRuntime(c, refs)
		rt.MallEarnedTradable = true
		rt.mallAuthority = &mallTestAuthority{balance: domain.MallBalance{Silk: 700, EarnedSilk: earned}}
		rt.mallCatalog = &commerce.MallCatalog{Offers: []commerce.MallPackage{{
			MallAddress: commerce.MallAddress{Group: 852, Shop: 2, Tab: 3, Slot: 4},
			PackageID:   100, HonorPrice: 15, ItemIDs: []uint32{7489},
			Contents: []commerce.Content{{Ref: ref, Stack: 1, Data: 1}},
		}}}
		rt.mallCatalog.PriceAccessGoods()
		q := wire.MallPurchase{Group: 852, Shop: 2, Tab: 3, Slot: 4, Package: rt.mallCatalog.Offers[0].PackageID, Quantity: 1}
		payload, err := q.Encode()
		if err != nil {
			t.Fatal(err)
		}
		result := rt.HandleItemMove(testDivision, c, payload)
		if len(c.MissionInventory) != 1 || !c.MissionInventory[0].CharacterBound || c.MissionInventory[0].RewardSale {
			t.Fatalf("unprotected delivery for %d Earned Silk: %+v", earned, c.MissionInventory)
		}
		var projection mallProjection
		if len(result.Frames) < 2 || json.Unmarshal(result.Frames[1].Payload, &projection) != nil || len(projection.AccessOffers) != 1 || !projection.AccessOffers[0].StarterSilk || projection.AccessOffers[0].EarnedDays != 28 {
			t.Fatalf("wrong timed purchase projection: %+v", projection.AccessOffers)
		}
	}
}

func TestMallStyleDelivery(t *testing.T) {
	t.Setenv(commerce.EnvStyleShop, "on")
	c := testCharacter()
	c.MissionInventory = nil
	refs := testItems()
	ref := &enterworld.ItemRef{Codename: enterworld.SkinChangeScrollCodename, RefObjID: 3829, TypeIDs: [4]int64{3, 3, 13, 9}}
	refs[ref.Codename] = ref
	rt, _ := newTestRuntime(c, refs)
	rt.MallEarnedTradable = true
	rt.mallAuthority = &mallTestAuthority{balance: domain.MallBalance{EarnedSilk: 150}}
	rt.mallCatalog = &commerce.MallCatalog{Offers: []commerce.MallPackage{{
		MallAddress: commerce.MallAddress{Group: 852, Shop: 2, Tab: 3, Slot: 4}, PurchaseLimit: 1,
		PackageID: 100, ItemIDs: []uint32{3829}, Contents: []commerce.Content{{Ref: ref, Stack: 1, Data: 1}},
	}}}
	ShapeMall(rt.mallCatalog, refs, MallRules{})
	q := wire.MallPurchase{Group: 852, Shop: 2, Tab: 3, Slot: 4, Package: rt.mallCatalog.Offers[0].PackageID, Quantity: 1}
	payload, err := q.Encode()
	if err != nil {
		t.Fatal(err)
	}
	result := rt.HandleItemMove(testDivision, c, payload)
	if len(c.MissionInventory) != 1 || !c.MissionInventory[0].CharacterBound || c.MissionInventory[0].RewardSale || c.MissionInventory[0].EarnedBought {
		t.Fatalf("unsafe style checkout %+v %+v", c.MissionInventory, result)
	}
}

/*
================
TestMallSilkPetDelivery

A pet's silk copy comes out sealed even when earned silk alone pays on a
shard that lets earned purchases be traded, and costs its silk.
================
*/
func TestMallSilkPetDelivery(t *testing.T) {
	const petSilk, petID, petPackage = 500, 23313, 100
	c := testCharacter()
	c.MissionInventory = nil
	refs := testItems()
	ref := &enterworld.ItemRef{Codename: "ITEM_COS_P_BROWNIE_SCROLL", RefObjID: petID, TypeIDs: [4]int64{3, 2, 1, 2}}
	refs[ref.Codename] = ref
	rt, _ := newTestRuntime(c, refs)
	rt.MallEarnedTradable = true
	rt.mallAuthority = &mallTestAuthority{balance: domain.MallBalance{EarnedSilk: petSilk}}
	address := commerce.MallAddress{Group: 852, Shop: 2, Tab: 3, Slot: 4}
	rt.mallCatalog = &commerce.MallCatalog{Offers: []commerce.MallPackage{{
		MallAddress: address, PurchaseLimit: 1, Silk: petSilk, CurrencyMask: 2, AccountBound: true,
		PackageID: petPackage, ItemIDs: []uint32{petID}, Contents: []commerce.Content{{Ref: ref, Stack: 1}},
	}}}
	q := wire.MallPurchase{Group: address.Group, Shop: address.Shop, Tab: address.Tab, Slot: address.Slot, Package: petPackage, Quantity: 1}
	payload, err := q.Encode()
	if err != nil {
		t.Fatal(err)
	}
	result := rt.HandleItemMove(testDivision, c, payload)
	if len(c.MissionInventory) != 1 {
		t.Fatalf("no pet delivered: %+v", result)
	}
	silk, _, _ := splitHonorOffers(rt.mallCatalog.Offers)
	if len(silk) != 1 || !silk[0].AccountBound || !silk[0].StyleBound {
		t.Fatalf("an older tab would call the pet tradable: %+v", silk)
	}
	row := c.MissionInventory[0]
	if row.ForgeBound || !row.CharacterBound || !row.AccountSupply || row.EarnedBought {
		t.Fatalf("the silk pet is not account-bound: %+v", row)
	}
	if rt.Tradeable(row.Codename, row.ForgeBound || row.CharacterBound, row.EarnedBought, nil) {
		t.Fatal("the silk pet can be traded")
	}
	retireSilkPet(t, ref, row)
}

/*
================
retireSilkPet

The delivered pet at a merchant of a world without the silk listing: refused
while it is out, ridden or loaded, or sealed by a GM, then taken for nothing.
================
*/
func retireSilkPet(t *testing.T, ref *enterworld.ItemRef, row domain.InventoryRow) {
	t.Helper()
	rt, c := merchantFixture(t)
	rt.HonorWallet = &recordingWallet{}
	rt.deps.ItemReferences().(staticItemSource)[ref.Codename] = ref
	unsafe := []*domain.CharacterCOS{{Summoned: true}, {Mounted: true},
		{Container: &domain.COSContainer{Rows: []domain.InventoryRow{{Slot: 0}}}},
		{Fellow: &domain.FellowLoadout{StoredSP: 1}}}
	for _, pet := range unsafe {
		held := row
		held.Summon = pet
		c.MissionInventory = []domain.InventoryRow{held}
		if item := invItemsFromBag(c)[0]; disposalAllowed(ref, item) {
			t.Fatalf("unsafe retirement %+v", pet)
		}
	}
	forged := row
	forged.ForgeBound = true
	c.MissionInventory = []domain.InventoryRow{forged}
	if disposalAllowed(ref, invItemsFromBag(c)[0]) {
		t.Fatal("a GM-forged pet can be destroyed")
	}
	c.MissionInventory = []domain.InventoryRow{row}
	gold := goldOf(c)
	q := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: uint8(row.Slot), Quantity: 1, Disposal: readDisposal(t, rt, c)}
	if trade(t, rt, c, q).Frames[0].Payload[0] != 1 || len(c.MissionInventory) != 0 || goldOf(c) != gold || len(c.Buyback) != 0 {
		t.Fatal("the silk pet cannot be retired")
	}
}

/*
================
TestSilkCopyStorage

An account-bound copy follows its own row's storage bit, and a merchant
takes the ones that bit keeps out. A Fellow holding skill EXP stays.
================
*/
func TestSilkCopyStorage(t *testing.T) {
	rt, c := merchantFixture(t)
	rt.HonorWallet = &recordingWallet{}
	refs := rt.deps.ItemReferences().(staticItemSource)
	owner := domain.WarehouseOwnerKey(testDivision, c.ID)
	pet, ride := [4]int64{3, 2, 1, 1}, [4]int64{3, 3, 3, 2}
	loaded := &domain.CharacterCOS{Fellow: &domain.FellowLoadout{StoredSP: 1}}
	for _, row := range []struct {
		name   string
		types  [4]int64
		borrow float64
		summon *domain.CharacterCOS
		stored bool
	}{
		{"pet", pet, storableFlag, nil, true},
		{"loaded fellow", pet, storableFlag, loaded, false},
		{"mount", ride, storableFlag, nil, true},
		{"mount without the bit", ride, 0, nil, false},
	} {
		ref := *refs["ITEM_ETC_HP_POTION_01"]
		ref.Codename, ref.TypeIDs = "ITEM_COS_TEST_SCROLL", row.types
		ref.NativeFields = ref.NativeFields.With("canBorrow", row.borrow)
		refs[ref.Codename] = &ref
		item := inventory.Item{Codename: ref.Codename, RefObjID: ref.RefObjID, TypeFlags: ref.TypeFlags(), Quantity: 1,
			CharacterBound: true, AccountSupply: true, Summon: row.summon}
		if got := rt.personalDeposit(item, owner); got != row.stored {
			t.Errorf("%s: stored %v, want %v", row.name, got, row.stored)
		}
		if row.summon == nil && !disposalAllowed(&ref, item) {
			t.Errorf("%s: no way out at a merchant", row.name)
		}
	}
}
