/*
===========================================================================

exchange_roundtrip_test.go - an item traded A->B goes back B->A

#6278 (BR-261211-2025-BEC4): "can't trade my staff back to my 2nd char.
2mn ago i trade it on the other side". The table's rule must judge the
item the same after a trade as before it.

===========================================================================
*/

package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
tradeOneItem

from offers the item in slot to to, both confirm and approve. Reports
the put's answer and whether the trade went through.
================
*/
func tradeOneItem(t *testing.T, rt *Runtime, pushed map[string][]wire.Frame, from, to *enterworld.Character, slot uint8) ([]byte, bool) {
	t.Helper()
	rt.HandleExchangeRequest(testDivision, from, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(to)).Payload())
	rt.ExchangeConsent().ApplyConsent(nil, testDivision, to, 1, 1)
	put := rt.HandleItemMove(testDivision, from, []byte{wire.MoveTypeExchangePut, slot})
	if len(put.Frames) != 1 || put.Frames[0].Payload[0] != 1 {
		rt.HandleExchangeCancel(testDivision, from, nil)
		return put.Frames[0].Payload, false
	}
	rt.HandleExchangeConfirm(testDivision, from, nil)
	rt.HandleExchangeConfirm(testDivision, to, nil)
	rt.HandleExchangeApprove(testDivision, from, nil)
	rt.HandleExchangeApprove(testDivision, to, nil)
	return put.Frames[0].Payload, bytes.Equal(lastFrame(t, pushed[to.Name], wire.OpExchangeSucceeded).Payload, lastFrame(t, pushed[from.Name], wire.OpExchangeSucceeded).Payload)
}

/*
================
TestExchangeItemGoesBackTheWayItCame

A plain tradable item, and one whose reference row refuses trade but
which was earned or bought (EarnedBought passes the table): each crosses
A->B and then B->A, keeping its marks on the way.
================
*/
func TestExchangeItemGoesBackTheWayItCame(t *testing.T) {
	for _, earned := range []bool{false, true} {
		rt, a, b, pushed := exchangeFixture(t)
		if earned {
			items := rt.deps.(*enterworld.Deps).Items.(staticItemSource)
			items["ITEM_CH_SWORD_01_A_RARE"].NativeFields = items["ITEM_CH_SWORD_01_A_RARE"].NativeFields.With("canTrade", 0)
			a.MissionInventory[0].EarnedBought = true
		}
		if put, ok := tradeOneItem(t, rt, pushed, a, b, 20); !ok {
			t.Fatalf("earned=%v: A->B refused: % X", earned, put)
		}
		if len(b.MissionInventory) != 1 || b.MissionInventory[0].EarnedBought != earned {
			t.Fatalf("earned=%v: B holds %+v", earned, b.MissionInventory)
		}
		if put, ok := tradeOneItem(t, rt, pushed, b, a, uint8(b.MissionInventory[0].Slot)); !ok {
			t.Fatalf("earned=%v: B->A refused: % X", earned, put)
		}
		if len(a.MissionInventory) != 1 {
			t.Fatalf("earned=%v: A holds %+v after the return", earned, a.MissionInventory)
		}
	}
}
