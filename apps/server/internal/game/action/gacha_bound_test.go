/*
===========================================================================

gacha_bound_test.go - a bound card's voucher and prize stay bound

Port-only (wave 1 slice 6). A Gacha Card earned on the Honor Shop or from
an activity is character-bound; the voucher its roll writes keeps the
mark and so does the prize Gori pays for it. An unbound card's voucher
and prize carry no mark, as on the original server.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The fixture's winning roll, the card's slot and Gori's object id.
const (
	boundGachaWinRoll  = 0
	boundGachaCardSlot = 13
	boundGachaGoriID   = 18
	boundGachaGoriRef  = 9252
	// The fixture machine and the entry its request picks.
	boundGachaMachineRef = 9251
	boundGachaEntry      = 1
)

/*
================
TestBoundCardPaysABoundPrize
================
*/
func TestBoundCardPaysABoundPrize(t *testing.T) {
	for _, bound := range []bool{true, false} {
		rt, c, p := gachaFixture(t)
		rt.GachaRoll = func() (uint32, error) { return boundGachaWinRoll, nil }
		c.MissionInventory[0].CharacterBound = bound
		if _, reason := rt.HandleGachaRoll(testDivision, c, p); reason != "" {
			t.Fatal(reason)
		}
		if voucher := c.MissionInventory[0]; !rt.GachaCatalog.IsResultCard(voucher.RefObjID) || voucher.CharacterBound != bound {
			t.Fatalf("bound=%t voucher %+v", bound, voucher)
		}
		rt.NpcRoster = append(rt.NpcRoster, simulation.NpcDef{
			ObjectID: boundGachaGoriID, RefObjID: boundGachaGoriRef, Codename: gachaOperatorCodename, AuthoredSpawn: true,
			Spawn: simulation.SeedWorldState(c).Spawn,
		})
		rt.Selected.Set(testDivision, c.Name, boundGachaGoriID)
		if _, reason := rt.HandleGachaExchange(testDivision, c, wire.NewWriter(4).U32(boundGachaGoriID).Payload()); reason != "" {
			t.Fatal(reason)
		}
		for _, row := range c.MissionInventory {
			if row.Slot == boundGachaCardSlot && row.CharacterBound != bound {
				t.Fatalf("bound=%t prize %+v", bound, row)
			}
		}
	}
}
