/*
===========================================================================

character_bound_test.go - the doors of a character-bound copy

Port-only, custom (the wave 1 Earn, Don't Buy rework): an earned copy
marked CharacterBound refuses every door an item can leave its
character by - the trade table, a stall offer, a guild or account
warehouse deposit, a merchant sale, a pet's bag, a player's ground
drop and a death drop. Each refusal is pinned with the door's own
failure code, and each door's unbound control proves the refusal is the
mark, not the item. The alchemy dissolve and stack identity refusals
are pinned in their own packages (item/alchemy, item/inventory).

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// characterBoundSlot is the bag slot every fixture's sword sits in.
const characterBoundSlot = 20

/*
================
characterBoundSword

A character holding the forge test sword at bag slot 20, character-bound
or not; its reference trades, sells and drops natively, so only the
mark can refuse.
================
*/
func characterBoundSword(bound bool) *enterworld.Character {
	c := boundSwordCharacter(false)
	c.MissionInventory[0].CharacterBound = bound
	return c
}

/*
================
TestCharacterBoundRefusedAtTradeStallAndGuildWarehouse
================
*/
func TestCharacterBoundRefusedAtTradeStallAndGuildWarehouse(t *testing.T) {
	for _, bound := range []bool{true, false} {
		c := characterBoundSword(bound)
		rt, _ := newTestRuntime(c, boundDoorItems())
		if _, code := rt.exchangeOfferable(c, characterBoundSlot); bound && code != wire.ExchangeErrCannotTrade || !bound && code != 0 {
			t.Fatalf("bound=%v exchange code = %#x", bound, code)
		}
		if _, code := rt.stallOfferable(testDivision, c, characterBoundSlot); bound && code != wire.StallErrNotTradeable || !bound && code != 0 {
			t.Fatalf("bound=%v stall code = %#x", bound, code)
		}
		res := rt.applyGuildStorageMove(testDivision, c, wire.ItemMoveRequest{
			MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: characterBoundSlot,
		})
		want := wire.ErrCodeInvalidRequest
		if bound {
			want = errCodeInvalidStorageTarget
		}
		if len(res.Frames) != 1 || !bytes.Equal(res.Frames[0].Payload, []byte{2, want}) {
			t.Fatalf("bound=%v guild deposit = %+v, want refusal %#x", bound, res.Frames, want)
		}
	}
}

/*
================
TestCharacterBoundRefusedAtMerchantSale
================
*/
func TestCharacterBoundRefusedAtMerchantSale(t *testing.T) {
	for _, bound := range []bool{true, false} {
		rt, c := merchantFixture(t)
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
			Slot: 13, RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01",
			TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 5, CharacterBound: bound,
		})
		before := goldOf(c)
		r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 13, Quantity: 1})
		if !bound {
			if len(r.Frames) == 0 || r.Frames[0].Payload[0] != 1 || goldOf(c) == before {
				t.Fatalf("unbound sale = %+v gold %d", r.Frames, goldOf(c))
			}
			continue
		}
		if len(r.Frames) != 1 || !bytes.Equal(r.Frames[0].Payload, []byte{2, wire.ErrCodeCannotDealAtShop}) {
			t.Fatalf("bound sale = %+v", r.Frames)
		}
		if goldOf(c) != before || bagCount(c, "ITEM_ETC_HP_POTION_01") == 0 {
			t.Fatal("the refused sale moved gold or items")
		}
	}
}

/*
================
TestCharacterBoundRefusedAtAccountWarehouse

The account warehouse is shared by every character of the account, so
a bound copy never enters it (the client's invalid-target notice, 0x43).
================
*/
func TestCharacterBoundRefusedAtAccountWarehouse(t *testing.T) {
	for _, bound := range []bool{true, false} {
		rt, c, authority := storageFixture(t)
		slot := potionRow(t, c).Slot
		for i := range c.MissionInventory {
			if c.MissionInventory[i].Slot == slot {
				c.MissionInventory[i].CharacterBound = bound
			}
		}
		r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: uint8(slot), DestSlot: 3, NpcGID: 17})
		if !bound {
			if r.Frames[0].Payload[0] != 1 || len(authority.room.Rows) != 1 {
				t.Fatalf("unbound deposit = %v, room %+v", r.Frames[0].Payload, authority.room.Rows)
			}
			continue
		}
		if r.Frames[0].Payload[0] != 2 || r.Frames[0].Payload[1] != errCodeInvalidStorageTarget || len(authority.room.Rows) != 0 {
			t.Fatalf("bound deposit = %v, room %+v", r.Frames[0].Payload, authority.room.Rows)
		}
	}
}

/*
================
TestCharacterBoundRefusedAtPetBag

A bound copy dragged into a summoned pet's bag is refused with the
cannot-enter-the-pet code (0xB1): a pet changes hands with its load.
================
*/
func TestCharacterBoundRefusedAtPetBag(t *testing.T) {
	for _, bound := range []bool{true, false} {
		c := characterBoundSword(bound)
		rt, _ := newTestRuntime(c, boundDoorItems())
		gid, ok := enterworld.CosObjectIDForCharacter(c)
		if !ok {
			t.Fatal("no COS gid for the test character")
		}
		c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 3914, Codename: "COS_T_DHORSE3", CurrentHP: 100, Summoned: true, Container: &domain.COSContainer{Capacity: 4}}
		payload, err := (wire.ItemMoveRequest{MovementType: wire.MoveTypePlayerToCos, CosGID: gid, SourceSlot: characterBoundSlot, DestSlot: 0}).Encode()
		if err != nil {
			t.Fatal(err)
		}
		r := rt.HandleItemMove(testDivision, c, payload)
		refused := len(r.Frames) == 1 && bytes.Equal(r.Frames[0].Payload, []byte{2, wire.ErrCodeCannotEnterCosBag})
		if refused != bound {
			t.Fatalf("bound=%v pet load = %+v", bound, r.Frames)
		}
		if loaded := len(c.ActiveCOS.Container.Rows) == 1; loaded == bound {
			t.Fatalf("bound=%v the pet bag holds %+v", bound, c.ActiveCOS.Container.Rows)
		}
	}
}

/*
================
TestCharacterBoundRefusedAtPlayerDrop
================
*/
func TestCharacterBoundRefusedAtPlayerDrop(t *testing.T) {
	for _, bound := range []bool{true, false} {
		c := characterBoundSword(bound)
		rt, _ := newTestRuntime(c, boundDoorItems())
		r := rt.HandleItemMove(testDivision, c, encodeMove(t, wire.ItemMoveRequest{
			MovementType: wire.MoveTypeGroundDrop, SourceSlot: characterBoundSlot,
		}))
		if !bound {
			if bagCount(c, forgeSwordCodename) != 0 || rt.Ground.Count(testDivision) != 1 {
				t.Fatalf("unbound drop = %+v", r.Frames)
			}
			continue
		}
		if len(r.Frames) != 1 || !bytes.Equal(r.Frames[0].Payload, []byte{2, wire.ErrCodeCannotBeDropped}) {
			t.Fatalf("bound drop = %+v", r.Frames)
		}
		if bagCount(c, forgeSwordCodename) != 1 || rt.Ground.Count(testDivision) != 0 {
			t.Fatal("the refused drop moved the item")
		}
	}
}

/*
================
TestCharacterBoundNeverDropsOnDeath

The death drop picks among the droppable slots only; a bound row's slot
stays occupied but never droppable, so a killer cannot take it.
================
*/
func TestCharacterBoundNeverDropsOnDeath(t *testing.T) {
	for _, bound := range []bool{true, false} {
		c := characterBoundSword(bound)
		rt, _ := newTestRuntime(c, boundDoorItems())
		slot := rt.deathDropSlots(c)[characterBoundSlot]
		if !slot.Occupied || slot.Droppable == bound {
			t.Fatalf("bound=%v death drop slot = %+v", bound, slot)
		}
	}
}
