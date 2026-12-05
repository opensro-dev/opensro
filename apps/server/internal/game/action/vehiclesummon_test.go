/*
===========================================================================

vehiclesummon_test.go - the vehicle summon's logout-countdown refusal

The expendable door's first test is the owner's interaction state:
while the logout countdown runs it is not the ordinary one, and a
riding horse or transport summon is refused 0x186B (#5715). The same
summon admits once the countdown is gone.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestVehicleSummonRefusedDuringLogoutCountdown
================
*/
func TestVehicleSummonRefusedDuringLogoutCountdown(t *testing.T) {
	c := testCharacter()
	source := testCosSource(testItems())
	source.characters["COS_T_DHORSE3"].TidWord = 0x9c6 // 1/2/3/1, a riding horse
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 22, RefObjID: 3905, Codename: "ITEM_COS_T_DHORSE3", TypeFlags: wire.PackTypeFlags(3, 3, 3, 2), StackCount: 1,
	})
	rt, _ := newTestRuntime(c, source)
	rt.BindPetSession(testDivision, c, 1)
	use := []byte{22, 0xec, 0x11}

	rt.departures = map[uint64]pendingDeparture{
		1: {division: testDivision, character: c.Name, due: rt.Now().UnixMilli() + 5_000},
	}
	assertItemUseRefusedUnchanged(t, rt, c, use, cosSummonLogoutCountdown)

	delete(rt.departures, 1)
	rt.HandleItemUse(testDivision, c, use)
	if c.ActiveCOS == nil || !c.ActiveCOS.Summoned {
		t.Fatal("the horse summon after the countdown was refused")
	}
}
