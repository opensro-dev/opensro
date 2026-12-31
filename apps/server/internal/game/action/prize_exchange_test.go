/*
===========================================================================
prize_exchange_test.go - exercise both exchange participants and settlement.
===========================================================================
*/
package action

import (
	"bytes"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"testing"
)

func TestExchangeFinalPrize(t *testing.T) {
	for _, mode := range []string{"gift", "swap", "missing ack", "stale", "off", "warehouse", "cancel", "full"} {
		t.Run(mode, func(t *testing.T) {
			t.Setenv(EnvMagicPopDirectTrade, "on")
			rt, a, b, _ := exchangeFixture(t)
			a.AccountID, b.AccountID = "accountA", "accountB"
			row := testFinalSeal(rt)
			a.MissionInventory = []domain.InventoryRow{row}
			if mode == "off" {
				t.Setenv(EnvMagicPopDirectTrade, "off")
			}
			if mode == "warehouse" {
				a.MissionInventory[0].WarehouseOwner = "other"
			}
			if mode == "full" {
				for slot := int64(13); slot < 109; slot++ {
					extra := row
					extra.Slot = slot
					b.MissionInventory = append(b.MissionInventory, extra)
				}
			}
			rt.Exchanges.Open(testDivision, a.Name, b.Name)
			put := []byte{wire.MoveTypeExchangePut, 20}
			result := rt.HandleItemMove(testDivision, a, put)
			if mode == "off" || mode == "warehouse" {
				if result.Frames[0].Payload[0] != 2 {
					t.Fatal("unapproved item admitted")
				}
				return
			}
			if result.Frames[0].Payload[0] != 1 {
				t.Fatalf("offer failed: %v", result.Frames)
			}
			if mode == "swap" {
				row.Plus = 7
				b.MissionInventory = []domain.InventoryRow{row}
				rt.HandleItemMove(testDivision, b, put)
			}
			rt.HandleExchangeConfirm(testDivision, a, nil)
			rt.HandleExchangeConfirm(testDivision, b, nil)
			ack := []byte{finalTransferAck}
			rt.HandleExchangeApprove(testDivision, a, ack)
			if mode == "stale" {
				a.MissionInventory[0].Plus++
			}
			if mode == "cancel" {
				rt.AbandonExchange(testDivision, a.Name)
			}
			if mode == "missing ack" {
				ack = nil
			}
			rt.HandleExchangeApprove(testDivision, b, ack)
			rt.HandleExchangeApprove(testDivision, b, ack)
			if mode != "gift" && mode != "swap" {
				if len(a.MissionInventory) != 1 || !a.MissionInventory[0].RewardSale {
					t.Fatal("failed trade consumed right")
				}
				return
			}
			if len(b.MissionInventory) != 1 {
				t.Fatalf("recipient inventory: %+v", b.MissionInventory)
			}
			got := b.MissionInventory[0]
			if got.Plus != 9 || got.RewardSale || !got.AccountSupply || !got.CharacterBound {
				t.Fatalf("wrong binding %+v", got)
			}
			if _, err := rt.exchangeOfferable(b, uint8(got.Slot)); err == 0 {
				t.Fatal("second transfer allowed")
			}
			if mode == "swap" && (len(a.MissionInventory) != 1 || !a.MissionInventory[0].AccountSupply || a.MissionInventory[0].Plus != 7) {
				t.Fatal("swap missing")
			}
		})
	}
}

// Between two characters of one account the prize never reaches the table, and
// the refusal names the storage route only while that route is open.
func TestExchangePrizeRefusedInsideOneAccount(t *testing.T) {
	for _, storage := range []string{"on", "off"} {
		t.Setenv(EnvMagicPopDirectTrade, "on")
		t.Setenv(EnvMagicPopTransfer, storage)
		rt, a, b, _ := exchangeFixture(t)
		a.AccountID, b.AccountID = "accountA", "accountA"
		a.MissionInventory = []domain.InventoryRow{testFinalSeal(rt)}
		rt.Exchanges.Open(testDivision, a.Name, b.Name)

		result := rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, 20})
		text := ownAccountPrizeNotice
		if storage == "on" {
			text += ownAccountPrizeStorage
		}
		if len(result.Frames) != 2 || !bytes.Equal(result.Frames[0].Payload, wire.EncodeItemMoveError(wire.ExchangeErrCannotTrade)) ||
			!bytes.Equal(result.Frames[1].Payload, duelNotice(text).Payload) {
			t.Fatalf("storage %s: refusal %v", storage, result.Frames)
		}
		own, _, trading := rt.Exchanges.Snapshot(testDivision, a.Name)
		if !trading || finalOffer(own) || !a.MissionInventory[0].RewardSale {
			t.Fatalf("storage %s: the refusal changed the trade or the prize", storage)
		}
	}
}

func testFinalSeal(rt *Runtime) domain.InventoryRow {
	src := rt.deps.ItemReferences().(staticItemSource)
	sword := *src["ITEM_CH_SWORD_01_A_RARE"]
	delete(src, sword.Codename)
	sword.Codename = "ITEM_EVENT_CH_SWORD_10_C_RARE"
	sword.NativeFields = sword.NativeFields.With("canTrade", 0)
	src[sword.Codename] = &sword
	row := domain.InventoryRow{Slot: 20, RefObjID: sword.RefObjID, TypeFlags: sword.TypeFlags(), Codename: sword.Codename, StackCount: 1, CharacterBound: true, RewardSale: true, VarianceBits: "0", Plus: 9}
	return row
}

// Test a real two-account authority transaction, including persisted history.
func TestExchangePrizeGoldAndHistory(t *testing.T) {
	t.Setenv(EnvMagicPopDirectTrade, "on")
	rt, authority, a, b := storeTradeFixture(t)
	a.MissionInventory = []domain.InventoryRow{testFinalSeal(rt)}
	rt.Exchanges.Open(testDivision, a.Name, b.Name)
	rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, 20})
	rt.HandleItemMove(testDivision, b, wire.NewWriter(5).U8(wire.MoveTypeExchangeGold).U32(1000).Payload())
	rt.HandleExchangeConfirm(testDivision, a, nil)
	rt.HandleExchangeConfirm(testDivision, b, nil)
	rt.HandleExchangeApprove(testDivision, a, []byte{finalTransferAck})
	rt.HandleExchangeApprove(testDivision, b, []byte{finalTransferAck})
	if goldOf(a) != 6000 || goldOf(b) != 4000 || len(b.MissionInventory) != 1 || !b.MissionInventory[0].AccountSupply {
		t.Fatal("sale failed")
	}
	for _, account := range []string{"acct-a", "acct-b"} {
		rows := tradeHistoryPage(t, authority, account)
		if len(rows) != 1 {
			t.Fatal("missing trade history", account)
		}
		record := rows[0].Record
		items := append(record.ItemsGiven, record.ItemsReceived...)
		if len(items) != 1 || !items[0].FinalTransfer {
			t.Fatalf("missing final transfer %+v", record)
		}
	}
}
