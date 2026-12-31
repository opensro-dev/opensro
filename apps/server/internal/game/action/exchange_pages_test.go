/*
===========================================================================

exchange_pages_test.go - offers from every page of an expanded bag (#6278)

A player reported that the exchange refused a staff sitting on page 2 of
a three-page bag. These tests trade one item both ways from each page of
a 93-slot bag (13 equipment sockets plus 80 bag slots), prove that bound
items still stay, and pin the log line that names the refusing rule.

===========================================================================
*/
package action

import (
	"bytes"
	"strings"
	"testing"

	logtest "github.com/sirupsen/logrus/hooks/test"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// exchangePagesBagSize is the reporter's capacity: 13 sockets and an
	// 80-slot bag the client shows as three pages.
	exchangePagesBagSize uint8 = 93

	// The traded slot on each page: the first page's middle, the second
	// page's middle and the last slot of the third page.
	exchangePageOneSlot   uint8 = 20
	exchangePageTwoSlot   uint8 = 50
	exchangePageThreeSlot uint8 = 92

	// exchangePagesItem is the fixture's tradable sword.
	exchangePagesItem = "ITEM_CH_SWORD_01_A_RARE"
)

/*
================
exchangePagesBags

Both players get the expanded bag; each holds fillers in every bag slot
before slot, so a received item's first empty slot is slot itself. The
giver's sword moves from the fixture's slot 20 to slot.
================
*/
func exchangePagesBags(giver, taker *enterworld.Character, slot uint8) {
	sword := giver.MissionInventory[0]
	sword.Slot = int64(slot)
	giver.InventorySize, taker.InventorySize = exchangePagesBagSize, exchangePagesBagSize
	giver.MissionInventory = exchangePagesFillers(sword, slot)
	giver.MissionInventory = append(giver.MissionInventory, sword)
	taker.MissionInventory = exchangePagesFillers(sword, slot)
}

/*
================
exchangePagesFillers
================
*/
func exchangePagesFillers(model enterworld.InventoryRow, end uint8) []enterworld.InventoryRow {
	rows := []enterworld.InventoryRow{}
	for at := int64(13); at < int64(end); at++ {
		filler := model
		filler.Slot = at
		rows = append(rows, filler)
	}
	return rows
}

/*
================
exchangeOneOffer

A whole exchange in which giver offers the item in slot and taker offers
nothing: request, consent, put, both confirms and both approvals.
================
*/
func exchangeOneOffer(t *testing.T, rt *Runtime, giver, taker *enterworld.Character, pushed map[string][]wire.Frame, slot uint8) {
	t.Helper()
	rt.HandleExchangeRequest(testDivision, giver, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(taker)).Payload())
	rt.ExchangeConsent().ApplyConsent(nil, testDivision, taker, 1, 1)
	put := rt.HandleItemMove(testDivision, giver, []byte{wire.MoveTypeExchangePut, slot})
	if len(put.Frames) != 1 || put.Frames[0].Payload[0] != 1 {
		t.Fatalf("%s's offer from slot %d answered %+v", giver.Name, slot, put.Frames)
	}
	rt.HandleExchangeConfirm(testDivision, giver, nil)
	rt.HandleExchangeConfirm(testDivision, taker, nil)
	rt.HandleExchangeApprove(testDivision, giver, nil)
	rt.HandleExchangeApprove(testDivision, taker, nil)
	lastFrame(t, pushed[taker.Name], wire.OpExchangeSucceeded)
}

/*
================
holdsSwordAt
================
*/
func holdsSwordAt(c *enterworld.Character, slot uint8) bool {
	for _, row := range c.MissionInventory {
		if row.Slot == int64(slot) && row.Codename == exchangePagesItem {
			return true
		}
	}
	return false
}

/*
================
TestExchangeOffersFromEveryBagPage

The same sword goes from one player to the other and back from each of
the three pages, landing on the same page each way.
================
*/
func TestExchangeOffersFromEveryBagPage(t *testing.T) {
	for _, slot := range []uint8{exchangePageOneSlot, exchangePageTwoSlot, exchangePageThreeSlot} {
		rt, a, b, pushed := exchangeFixture(t)
		exchangePagesBags(a, b, slot)
		exchangeOneOffer(t, rt, a, b, pushed, slot)
		if holdsSwordAt(a, slot) || !holdsSwordAt(b, slot) {
			t.Fatalf("slot %d there: %+v / %+v", slot, a.MissionInventory, b.MissionInventory)
		}
		exchangeOneOffer(t, rt, b, a, pushed, slot)
		if !holdsSwordAt(a, slot) || holdsSwordAt(b, slot) {
			t.Fatalf("slot %d back: %+v / %+v", slot, a.MissionInventory, b.MissionInventory)
		}
	}
}

/*
================
TestExchangeBoundItemsStayOnEveryPage

A forge-bound or character-bound sword is refused from every page with
the cannot-trade byte, and the log names the rule.
================
*/
func TestExchangeBoundItemsStayOnEveryPage(t *testing.T) {
	hook := logtest.NewGlobal()
	defer hook.Reset()
	bindings := []func(*enterworld.InventoryRow){
		func(row *enterworld.InventoryRow) { row.ForgeBound = true },
		func(row *enterworld.InventoryRow) { row.CharacterBound = true },
	}
	for _, bind := range bindings {
		for _, slot := range []uint8{exchangePageOneSlot, exchangePageTwoSlot, exchangePageThreeSlot} {
			rt, a, b, _ := exchangeFixture(t)
			exchangePagesBags(a, b, slot)
			bind(&a.MissionInventory[len(a.MissionInventory)-1])
			rt.HandleExchangeRequest(testDivision, a, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(b)).Payload())
			rt.ExchangeConsent().ApplyConsent(nil, testDivision, b, 1, 1)
			put := rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, slot})
			if !bytes.Equal(put.Frames[0].Payload, []byte{2, wire.ExchangeErrCannotTrade}) {
				t.Fatalf("a bound sword in slot %d answered %+v", slot, put.Frames)
			}
		}
	}
	if logged := exchangeRefusalsLogged(hook, tradeRuleBound); logged != 6 {
		t.Fatalf("%d refusals logged as %q, want 6", logged, tradeRuleBound)
	}
}

/*
================
TestExchangeRefusalLogNamesTheRule

A slot past the bag's end and a row the reference refuses each log
their own rule.
================
*/
func TestExchangeRefusalLogNamesTheRule(t *testing.T) {
	hook := logtest.NewGlobal()
	defer hook.Reset()
	rt, a, b, _ := exchangeFixture(t)
	exchangePagesBags(a, b, exchangePageTwoSlot)
	rt.HandleExchangeRequest(testDivision, a, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(b)).Payload())
	rt.ExchangeConsent().ApplyConsent(nil, testDivision, b, 1, 1)
	rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, exchangePagesBagSize})
	items := rt.deps.(*enterworld.Deps).Items.(staticItemSource)
	items[exchangePagesItem].NativeFields = items[exchangePagesItem].NativeFields.With("canTrade", 0)
	rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, exchangePageTwoSlot})
	if exchangeRefusalsLogged(hook, tradeRuleSlotOutsideBag) != 1 || exchangeRefusalsLogged(hook, tradeRuleReferenceRefuse) != 1 {
		t.Fatalf("refusal log: %d entries", len(hook.AllEntries()))
	}
}

/*
================
exchangeRefusalsLogged
================
*/
func exchangeRefusalsLogged(hook *logtest.Hook, rule string) int {
	count := 0
	for _, entry := range hook.AllEntries() {
		if strings.HasPrefix(entry.Message, "exchange: ") && strings.HasSuffix(entry.Message, "refused: "+rule+" (bag ends at 93)") {
			count++
		}
	}
	return count
}
