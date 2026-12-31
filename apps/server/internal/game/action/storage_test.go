/*
===========================================================================

storage_test.go - warehouse admission, fees and transfers

===========================================================================
*/
package action

import (
	"encoding/binary"
	"math"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
memoryStorage

An in-memory StorageAuthority with the store's detached-copy contract.
================
*/
type memoryStorage struct {
	room domain.AccountStorage
}

func (m *memoryStorage) AccountStorage(*domain.Character) (domain.AccountStorage, error) {
	return m.room, nil
}

func (m *memoryStorage) TransactStorage(character *domain.Character, mutate func(*domain.Character, *domain.AccountStorage) error) (domain.AccountStorage, error) {
	next := character.Snapshot()
	room := m.room
	room.Rows = append([]domain.InventoryRow(nil), m.room.Rows...)
	if err := mutate(next, &room); err != nil {
		return m.room, err
	}
	m.room = room
	character.MissionInventory = next.MissionInventory
	character.Gold = next.Gold
	return room, nil
}

/*
================
potionRow

The bag row holding the fixture's HP potions.
================
*/
func potionRow(t *testing.T, c *enterworld.Character) enterworld.InventoryRow {
	t.Helper()
	for _, row := range c.MissionInventory {
		if row.Codename == "ITEM_ETC_HP_POTION_01" && row.Slot >= 13 {
			return row
		}
	}
	t.Fatal("fixture has no bag potion")
	return enterworld.InventoryRow{}
}

/*
================
storageFixture

The merchant fixture's NPC turned into a warehouse keeper, with the room
opened through the client's own request (0x7338 storage); the potion is
storable with a one-gold keeping fee.
================
*/
func storageFixture(t *testing.T) (*Runtime, *enterworld.Character, *memoryStorage) {
	t.Helper()
	rt, c := merchantFixture(t)
	potion := rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_HP_POTION_01"]
	potion.NativeFields = potion.NativeFields.With("canBorrow", 255).With("keepingFee", 1)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagStorage
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 14, RefObjID: 3630,
		Codename: "ITEM_ETC_HP_POTION_01", TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 30, VarianceBits: "0"})
	authority := &memoryStorage{room: domain.NewAccountStorage()}
	rt.ConfigureStorage(authority)
	openStorageRoom(t, rt, c, 17)
	return rt, c, authority
}

/*
================
openStorageRoom

The keeper's storage function, opened as the talk menu's warehouse row
does.
================
*/
func openStorageRoom(t *testing.T, rt *Runtime, c *enterworld.Character, gid uint32) {
	t.Helper()
	rt.Selected.Set(testDivision, c.Name, gid)
	open, refusal := rt.HandleNpcAction(testDivision, c, wire.NewWriter(8).U32(gid).U32(wire.StorageFunctionMask).Payload())
	if refusal != "" || len(open) != 1 || open[0].Opcode != wire.OpNpcInteractionAck {
		t.Fatalf("storage open = %+v / %q", open, refusal)
	}
}

func TestStorageListAndOpenAnswerTheNativeShapes(t *testing.T) {
	rt, c, authority := storageFixture(t)
	authority.room.Gold = 77
	frames, refusal := rt.HandleStorageList(testDivision, c, wire.NewWriter(5).U32(17).U8(0).Payload())
	if refusal != "" || len(frames) != 3 || frames[0].Opcode != opCommerceItemReferences || frames[1].Opcode != wire.OpStorageGold || frames[2].Opcode != wire.OpStorageList {
		t.Fatalf("list = %+v / %q", frames, refusal)
	}
	if frames[2].Payload[0] != domain.StorageDefaultCapacity || frames[2].Payload[1] != 0 {
		t.Fatalf("empty room list = %v", frames[2].Payload)
	}
	open, refusal := rt.HandleNpcAction(testDivision, c, wire.NewWriter(8).U32(17).U32(wire.StorageFunctionMask).Payload())
	if refusal != "" || len(open) != 1 || open[0].Opcode != wire.OpNpcInteractionAck {
		t.Fatalf("open = %+v / %q", open, refusal)
	}
	rt.Selected.Set(testDivision, c.Name, 99)
	if _, refusal := rt.HandleStorageList(testDivision, c, wire.NewWriter(5).U32(17).U8(0).Payload()); refusal == "" {
		t.Fatal("listed a warehouse the player does not have selected")
	}
}

func TestStorageDepositChargesTheKeepingFeeAndWithdrawReturns(t *testing.T) {
	rt, c, authority := storageFixture(t)
	row := potionRow(t, c)
	slot, stack := uint8(row.Slot), row.StackCount
	gold := goldOf(c)
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 3, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 || authority.room.Rows[0].Slot != 3 {
		t.Fatalf("deposit = %+v, room %+v", r, authority.room)
	}
	if goldOf(c) != gold-uint64(stack) {
		t.Fatalf("keeping fee: gold %d, want %d", goldOf(c), gold-uint64(stack))
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 3, DestSlot: slot, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 0 || len(c.MissionInventory) == 0 {
		t.Fatalf("withdraw = %+v, room %+v", r, authority.room)
	}
}

/*
================
TestStorageDepositZeroFeeStillCostsOne

A row whose KeepingFee is 0 still pays the native floor: both deposit
handlers clamp the fee to [1, 10,000,000] (#5707).
================
*/
func TestStorageDepositZeroFeeStillCostsOne(t *testing.T) {
	rt, c, authority := storageFixture(t)
	potion := rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_HP_POTION_01"]
	potion.NativeFields = potion.NativeFields.With("keepingFee", 0)
	slot := uint8(potionRow(t, c).Slot)
	gold := goldOf(c)
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 3, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 {
		t.Fatalf("deposit = %+v, room %+v", r, authority.room)
	}
	if goldOf(c) != gold-1 {
		t.Fatalf("zero-fee deposit: gold %d, want %d (the floor is 1)", goldOf(c), gold-1)
	}
}

/*
================
TestStorageDepositFeeCapsAtTenMillion

The same clamp's other end: 30 pieces at 1,000,000 a piece would be
30,000,000 raw, but the charge is 10,000,000, and the gold test sees
the clamped fee, so a 20,000,000 purse can pay it (#5707).
================
*/
func TestStorageDepositFeeCapsAtTenMillion(t *testing.T) {
	rt, c, authority := storageFixture(t)
	potion := rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_HP_POTION_01"]
	potion.NativeFields = potion.NativeFields.With("keepingFee", 1_000_000)
	slot := uint8(potionRow(t, c).Slot)
	*c.Gold = 20_000_000
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 3, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 {
		t.Fatalf("deposit = %+v, room %+v", r, authority.room)
	}
	if goldOf(c) != 10_000_000 {
		t.Fatalf("capped fee: gold %d, want 10000000 left of 20000000", goldOf(c))
	}
}

/*
================
TestGuildStorageDepositChargesHalfTruncated

The guild room halves the fee and drops the fraction: five pieces at
5 a piece are 25 whole, 12 at the guild door (#5707).
================
*/
func TestGuildStorageDepositChargesHalfTruncated(t *testing.T) {
	rt, a, _, refs := boundPetGuildFixture(t)
	refs.staticItemSource["GUILD_FEE_CASE"] = &enterworld.ItemRef{
		Codename: "GUILD_FEE_CASE", RefObjID: 13011, TypeIDs: [4]int64{3, 3, 1, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{
			"canBorrow": 0x40, "canTrade": 1, "keepingFee": 5}),
	}
	a.MissionInventory = append(a.MissionInventory, enterworld.InventoryRow{
		Slot: 24, RefObjID: 13011, Codename: "GUILD_FEE_CASE",
		TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 5})
	openBoundPetGuildWarehouse(t, rt, a)
	gold := goldOf(a)
	res := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 24, DestSlot: 0, NpcGID: guildManagerGid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 || bagRowByCodename(a, "GUILD_FEE_CASE") != nil {
		t.Fatalf("guild deposit = %+v, want the row stored", res.Frames)
	}
	if goldOf(a) != gold-12 {
		t.Fatalf("guild fee: gold %d, want %d (half of 25, truncated)", goldOf(a), gold-12)
	}
}

/*
================
TestGuildStorageDepositZeroFeeStillCostsOne

The [1, 10,000,000] clamp binds the guild door too: a zero-fee row
pays 1 there as well (#5707).
================
*/
func TestGuildStorageDepositZeroFeeStillCostsOne(t *testing.T) {
	rt, a, _, refs := boundPetGuildFixture(t)
	refs.staticItemSource["GUILD_FEE_ZERO"] = &enterworld.ItemRef{
		Codename: "GUILD_FEE_ZERO", RefObjID: 13012, TypeIDs: [4]int64{3, 3, 1, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{
			"canBorrow": 0x40, "canTrade": 1, "keepingFee": 0}),
	}
	a.MissionInventory = append(a.MissionInventory, enterworld.InventoryRow{
		Slot: 24, RefObjID: 13012, Codename: "GUILD_FEE_ZERO",
		TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 5})
	openBoundPetGuildWarehouse(t, rt, a)
	gold := goldOf(a)
	res := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 24, DestSlot: 0, NpcGID: guildManagerGid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 || bagRowByCodename(a, "GUILD_FEE_ZERO") != nil {
		t.Fatalf("guild deposit = %+v, want the row stored", res.Frames)
	}
	if goldOf(a) != gold-1 {
		t.Fatalf("guild zero-fee deposit: gold %d, want %d (the floor is 1)", goldOf(a), gold-1)
	}
}

func TestStorageRefusesUnstorableItemsAndOverdrafts(t *testing.T) {
	rt, c, authority := storageFixture(t)
	potion := rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_HP_POTION_01"]
	potion.NativeFields = potion.NativeFields.With("canBorrow", 0)
	slot := uint8(potionRow(t, c).Slot)
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 0, NpcGID: 17})
	if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != errCodeInvalidStorageTarget || len(authority.room.Rows) != 0 {
		t.Fatalf("unstorable deposit = %v", r.Frames[0].Payload)
	}
	gold := goldOf(c)
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldDeposit, GoldAmount: 300})
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != 300 || goldOf(c) != gold-300 {
		t.Fatalf("gold deposit = %+v room %d", r, authority.room.Gold)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldWithdraw, GoldAmount: 301})
	if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != wire.ErrCodeNotEnoughGold || authority.room.Gold != 300 {
		t.Fatalf("overdraft = %v room %d", r.Frames[0].Payload, authority.room.Gold)
	}
}

/*
================
TestStorageGoldZeroAmountRefuses

No amount is the original's own warehouse refusal in both directions
(0x1829); asking for more than either side holds keeps the gold
refusal (0x180F) (#4490 U6-16).
================
*/
func TestStorageGoldZeroAmountRefuses(t *testing.T) {
	rt, c, authority := storageFixture(t)
	gold := goldOf(c)

	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldDeposit, GoldAmount: 0})
	if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != wire.ErrCodePositiveNumberOnly {
		t.Fatalf("deposit of nothing = %v, want [02 29]", r.Frames[0].Payload)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldWithdraw, GoldAmount: 0})
	if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != wire.ErrCodePositiveNumberOnly {
		t.Fatalf("withdrawal of nothing = %v, want [02 29]", r.Frames[0].Payload)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldDeposit, GoldAmount: uint64(gold + 1)})
	if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != wire.ErrCodeNotEnoughGold {
		t.Fatalf("deposit past the purse = %v, want [02 0f]", r.Frames[0].Payload)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldWithdraw, GoldAmount: 1})
	if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != wire.ErrCodeNotEnoughGold {
		t.Fatalf("withdrawal from an empty warehouse = %v, want [02 0f]", r.Frames[0].Payload)
	}
	if authority.room.Gold != 0 || goldOf(c) != gold {
		t.Fatalf("the refusals moved gold: room %d, purse %d (was %d)", authority.room.Gold, goldOf(c), gold)
	}
}

/*
================
TestStorageGoldDepositCaps

Off, one deposit moves at most the native 100,000,000. On, a
1,000,000,000 deposit is accepted and one above the raised cap is
refused. A shard's configured value replaces both: a 2,000,000,000
deposit is accepted under it and one above it is refused. The guild
warehouse shares storageMutation, so it shares this.
================
*/
func TestStorageGoldDepositCaps(t *testing.T) {
	for _, tc := range []struct {
		name     string
		on       bool
		limit    uint64
		amount   uint64
		accepted bool
	}{
		{"off native ceiling", false, 0, 100_000_000, true},
		{"off above native", false, 0, 100_000_001, false},
		// A wide deposit a native client never sends meets the native cap.
		{"off wide refused", false, 0, 5_000_000_000, false},
		{"on one billion", true, 0, 1_000_000_000, true},
		{"on wide ten billion", true, 0, 10_000_000_000, true},
		{"on above raised", true, 0, 10_000_000_001, false},
		{"configured two billion", false, 2_000_000_000, 2_000_000_000, true},
		{"configured above refused", false, 2_000_000_000, 2_000_000_001, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, authority := storageFixture(t)
			rt.RaisedGoldCaps = tc.on
			rt.StorageGoldDepositLimit = tc.limit
			setGold(c, 20_000_000_000)
			// The payload is written by hand, native u32 or the wide u64
			// above it, so the server must refuse a larger amount on its own.
			r := rt.HandleItemMove(testDivision, c, goldDepositPayload(tc.amount))
			accepted := r.Frames[0].Payload[0] == 1
			if accepted != tc.accepted {
				t.Fatalf("deposit %d answered % X, want accepted=%v", tc.amount, r.Frames[0].Payload, tc.accepted)
			}
			if tc.accepted && authority.room.Gold != int64(tc.amount) {
				t.Fatalf("room gold %d, want %d", authority.room.Gold, tc.amount)
			}
			if !tc.accepted && authority.room.Gold != 0 {
				t.Fatalf("refused deposit changed the room to %d", authority.room.Gold)
			}
		})
	}
}

/*
================
goldDepositPayload

A 0x706D warehouse gold deposit: the native u32 amount, or the port's wide
u64 (wire.WideGoldMove) when the amount does not fit.
================
*/
func goldDepositPayload(amount uint64) []byte {
	out := []byte{wire.MoveTypeStorageGoldDeposit}
	width := 4
	if amount > math.MaxUint32 {
		width = 8
	}
	for i := 0; i < width; i++ {
		out = append(out, byte(amount>>(8*i)))
	}
	return out
}

/*
================
TestStorageGoldWithdrawsAboveTheRaisedCap

Withdrawals carry no cap beyond the stored balance: under the widest
configured deposit cap, 2,000,000,000 goes in and comes back out in
single moves.
================
*/
func TestStorageGoldWithdrawsAboveTheRaisedCap(t *testing.T) {
	rt, c, authority := storageFixture(t)
	rt.StorageGoldDepositLimit = MaxStorageGoldDepositLimit
	setGold(c, 2_000_000_000)
	move := func(kind byte, amount uint32) []byte {
		return []byte{kind, byte(amount), byte(amount >> 8), byte(amount >> 16), byte(amount >> 24)}
	}
	r := rt.HandleItemMove(testDivision, c, move(wire.MoveTypeStorageGoldDeposit, 2_000_000_000))
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != 2_000_000_000 {
		t.Fatalf("deposit = % X room %d", r.Frames[0].Payload, authority.room.Gold)
	}
	r = rt.HandleItemMove(testDivision, c, move(wire.MoveTypeStorageGoldWithdraw, 2_000_000_000))
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != 0 || goldOf(c) != 2_000_000_000 {
		t.Fatalf("withdraw = % X room %d gold %d", r.Frames[0].Payload, authority.room.Gold, goldOf(c))
	}
}

/*
================
TestStorageGoldWithdrawsARaisedDepositInOneMove

Under the raised caps a 10,000,000,000 deposit goes in in one wide move,
and the same amount comes back out in one wide withdrawal, echoed wide
(#6112: the u32 withdrawal stopped at 4,294,967,295).
================
*/
func TestStorageGoldWithdrawsARaisedDepositInOneMove(t *testing.T) {
	rt, c, authority := storageFixture(t)
	rt.RaisedGoldCaps = true
	setGold(c, 10_000_000_000)
	const amount = 10_000_000_000
	r := rt.HandleItemMove(testDivision, c, goldDepositPayload(amount))
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != amount {
		t.Fatalf("deposit = % X room %d", r.Frames[0].Payload, authority.room.Gold)
	}
	withdraw := goldDepositPayload(amount)
	withdraw[0] = wire.MoveTypeStorageGoldWithdraw
	r = rt.HandleItemMove(testDivision, c, withdraw)
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != 0 || goldOf(c) != amount {
		t.Fatalf("withdraw = % X room %d gold %d", r.Frames[0].Payload, authority.room.Gold, goldOf(c))
	}
	echo := r.Frames[0].Payload
	if len(echo) != 10 || echo[1] != wire.MoveTypeStorageGoldWithdraw || binary.LittleEndian.Uint64(echo[2:]) != amount {
		t.Fatalf("withdraw echo % X, want [1][0B][u64 %d]", echo, uint64(amount))
	}
}

/*
================
TestStorageFollowsTheNpcRangeAndFunctionState

The room list takes the hit-range gate and answers too far; moves need
the storage function an in-range request opened, as trades do.
================
*/
func TestStorageFollowsTheNpcRangeAndFunctionState(t *testing.T) {
	rt, c, authority := storageFixture(t)
	slot := uint8(potionRow(t, c).Slot)
	// No warehouse open (the window's close ended it): the deposit is refused.
	rt.closeStorageSession(testDivision, c.Name)
	rt.Selected.Set(testDivision, c.Name, 17)
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 0, NpcGID: 17})
	if r.Frames[0].Payload[0] != 2 || len(authority.room.Rows) != 0 {
		t.Fatalf("deposit before the room opened = %+v", r)
	}
	moveMerchantAway(rt, npcHitRange+10)
	frames, refusal := rt.HandleStorageList(testDivision, c, wire.NewWriter(5).U32(17).U8(0).Payload())
	if refusal == "" || len(frames) != 1 || frames[0].Opcode != wire.OpNpcInteractionAck ||
		string(frames[0].Payload) != string([]byte{2, hitRangeTooFar}) {
		t.Fatalf("far list = %+v / %q", frames, refusal)
	}
}

/*
================
TestWarehouseTicketOpensTheRoomAnywhere

A spent ticket selects the player's own gid with the storage function
open: the list, the open and a deposit name that gid far from any keeper,
and a new selection ends the session.
================
*/
func TestWarehouseTicketOpensTheRoomAnywhere(t *testing.T) {
	rt, c, authority := storageFixture(t)
	moveMerchantAway(rt, npcHitRange+10)
	ticket := &enterworld.ItemRef{RefObjID: 3788, Codename: "ITEM_MALL_WAREHOUSE_TICKET", Country: 3,
		TypeIDs: [4]int64{3, 3, 13, 10}, ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "maxStack": 50})}
	rt.deps.ItemReferences().(staticItemSource)[ticket.Codename] = ticket
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 25, RefObjID: ticket.RefObjID,
		Codename: ticket.Codename, TypeFlags: ticket.TypeFlags(), StackCount: 2})
	self := enterworld.ObjectIDForCharacter(c)
	use := rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(25).U16(ticket.TypeFlags()).Payload())
	if len(use.Frames) == 0 || use.Frames[0].Opcode != wire.OpItemUseResponse || use.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("ticket use = %+v", use.Frames)
	}
	frames, refusal := rt.HandleStorageList(testDivision, c, wire.NewWriter(5).U32(self).U8(0).Payload())
	if refusal != "" || len(frames) != 3 || frames[2].Opcode != wire.OpStorageList {
		t.Fatalf("remote list = %+v / %q", frames, refusal)
	}
	open, refusal := rt.HandleNpcAction(testDivision, c, wire.NewWriter(8).U32(self).U32(wire.StorageFunctionMask).Payload())
	if refusal != "" || len(open) != 1 || open[0].Opcode != wire.OpNpcInteractionAck {
		t.Fatalf("remote open = %+v / %q", open, refusal)
	}
	slot := uint8(potionRow(t, c).Slot)
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 0, NpcGID: self})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 {
		t.Fatalf("remote deposit = %+v", r)
	}
	// A new selection leaves the ticket's room open (native reads the
	// warehouse-open record); the window's close ends it.
	rt.Selected.Set(testDivision, c.Name, 17)
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 0, DestSlot: slot, NpcGID: self})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 0 {
		t.Fatalf("withdraw after a new selection = %+v", r)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 0, NpcGID: self})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 {
		t.Fatalf("deposit back = %+v", r)
	}
	if out := rt.HandleTargetRelease(testDivision, c, wire.NewWriter(4).U32(17).Payload()); len(out.Frames) == 0 {
		t.Fatalf("release = %+v", out)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 0, DestSlot: slot, NpcGID: self})
	if r.Frames[0].Payload[0] != 2 || len(authority.room.Rows) != 1 {
		t.Fatalf("withdraw after the window closed = %+v", r)
	}
}

/*
================
TestStorageStaysOpenAcrossANewSelection

BR-261011-1342-EE58 ("can not put gold in storage"): the client selects
the keeper again (0x745A) when it is clicked with the window open, which
ended the port's selection-held function state, so every gold move was
refused. Native warehouse moves read the player's own warehouse-open
record (the gold and deposit moves), never the selection.
================
*/
func TestStorageStaysOpenAcrossANewSelection(t *testing.T) {
	rt, c, authority := storageFixture(t)
	gold := goldOf(c)
	// The keeper is clicked again, then something else is selected.
	rt.Selected.Set(testDivision, c.Name, 17)
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldDeposit, GoldAmount: 250})
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != 250 || goldOf(c) != gold-250 {
		t.Fatalf("gold deposit after the keeper was clicked again = %+v room %d", r, authority.room.Gold)
	}
	rt.Selected.Set(testDivision, c.Name, 99)
	slot := uint8(potionRow(t, c).Slot)
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 4, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 {
		t.Fatalf("item deposit with another selection = %+v", r)
	}
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldWithdraw, GoldAmount: 50})
	if r.Frames[0].Payload[0] != 1 || authority.room.Gold != 200 {
		t.Fatalf("gold withdraw with another selection = %+v room %d", r, authority.room.Gold)
	}
	// An item move still names its keeper: another NPC's gid is refused.
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 4, DestSlot: slot, NpcGID: 99})
	if r.Frames[0].Payload[0] != 2 || len(authority.room.Rows) != 1 {
		t.Fatalf("withdraw naming another NPC = %+v", r)
	}
	// Leaving the world ends the session.
	rt.closeStorageSession(testDivision, c.Name)
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageGoldDeposit, GoldAmount: 1})
	if r.Frames[0].Payload[0] != 2 || authority.room.Gold != 200 {
		t.Fatalf("gold deposit with no warehouse open = %+v", r)
	}
}

/*
================
TestReleasingTheKeeperClosesARoomBehindANewerSelection

The window's close names its keeper even after another selection, or after
that one died and left none. It ends only the room: the newer selection and
its own open function stay. Any other gid ends nothing.
================
*/
func TestReleasingTheKeeperClosesARoomBehindANewerSelection(t *testing.T) {
	const keeper, newer, stranger = 17, 99, 55
	release := func(rt *Runtime, c *enterworld.Character, gid uint32) TargetReleaseOutcome {
		return rt.HandleTargetRelease(testDivision, c, wire.NewWriter(4).U32(gid).Payload())
	}
	for _, selected := range []uint32{newer, 0} {
		rt, c, _ := storageFixture(t)
		rt.Selected.Clear(testDivision, c.Name)
		if selected != 0 {
			rt.Selected.Set(testDivision, c.Name, selected)
			rt.Selected.OpenFunction(testDivision, c.Name, selected)
		}
		release(rt, c, stranger)
		if _, open := rt.storageSession(testDivision, c.Name); !open {
			t.Fatalf("selection %d: a stranger's gid closed the room", selected)
		}
		outcome := release(rt, c, keeper)
		if _, open := rt.storageSession(testDivision, c.Name); open {
			t.Fatalf("selection %d: the room is still open", selected)
		}
		if outcome.Refusal == "" || len(outcome.Frames) != 1 {
			t.Fatalf("selection %d: outcome %+v", selected, outcome)
		}
		if got, _ := rt.Selected.Get(testDivision, c.Name); got != selected || rt.Selected.AnyFunctionOpen(testDivision, c.Name) != (selected != 0) {
			t.Fatalf("selection %d became %d", selected, got)
		}
	}
}

/*
================
TestStorageQuickMovesOntoAStackMergeAsTheDragDoes

The auto-stack quick move (port-only, storageautostack.go) aims a deposit
or a withdrawal at a matching stack. The server needs no new rule: the
client whole transfer (TransferWholeTo, 756A60) merges it.
================
*/
func TestStorageQuickMovesOntoAStackMergeAsTheDragDoes(t *testing.T) {
	rt, c, authority := storageFixture(t)
	potion := rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_HP_POTION_01"]
	potion.NativeFields = potion.NativeFields.With("maxStack", 100)
	row := potionRow(t, c)
	slot := uint8(row.Slot)
	authority.room.Rows = []enterworld.InventoryRow{{Slot: 3, RefObjID: row.RefObjID, Codename: row.Codename,
		TypeFlags: row.TypeFlags, StackCount: 20, VarianceBits: "0"}}
	r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 3, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 || authority.room.Rows[0].StackCount != 20+row.StackCount {
		t.Fatalf("deposit onto the stack = %+v, room %+v", r, authority.room.Rows)
	}
	for _, bag := range c.MissionInventory {
		if bag.Slot == row.Slot {
			t.Fatalf("the merged potions stayed in the bag: %+v", bag)
		}
	}
	// A bag stack of the same potion takes the room's stack back whole.
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: row.Slot, RefObjID: row.RefObjID,
		Codename: row.Codename, TypeFlags: row.TypeFlags, StackCount: 5, VarianceBits: "0"})
	r = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 3, DestSlot: slot, NpcGID: 17})
	if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 0 {
		t.Fatalf("withdraw onto the stack = %+v, room %+v", r, authority.room.Rows)
	}
	for _, bag := range c.MissionInventory {
		if bag.Slot == row.Slot && bag.StackCount != 5+20+row.StackCount {
			t.Fatalf("bag stack %d, want %d", bag.StackCount, 5+20+row.StackCount)
		}
	}
}

/*
================
TestStorageAutoStackFromEnv
================
*/
func TestStorageAutoStackFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "0": false, "on": true, "1": true, "TRUE": true} {
		t.Setenv(EnvStorageAutoStack, value)
		if got := StorageAutoStackFromEnv(); got != want {
			t.Fatalf("%s=%q: %v, want %v", EnvStorageAutoStack, value, got, want)
		}
	}
}
