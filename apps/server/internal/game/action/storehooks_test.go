/*
===========================================================================

storehooks_test.go - permanent pickup pets, the mall's last pass and the
notice of an outside Silk credit (port-only, custom)

===========================================================================
*/
package action

import (
	"math"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

const (
	leasePetSlot   = 24
	leaseClockSlot = 25
)

/*
================
TestPermanentPickupPetNeverExpires

A new pet outlives any clock, shows the wire's longest time, and does not
take a renewal clock.
================
*/
func TestPermanentPickupPetNeverExpires(t *testing.T) {
	c, refs := persistentSummonFixture()
	rt, clock := newTestRuntime(c, refs)
	rt.PickupPetsPermanent = true
	rt.BindPetSession(testDivision, c, 101)
	useSummonerFixture(t, rt, c, leasePetSlot, refs.staticItemSource["SUMMON_PICKUP"])
	pet := c.Companions()[0]
	rt.advancePets(clock.NowMs() + math.MaxInt32*1000)
	if !pet.Summoned || pet.RentalRemainingSeconds != math.MaxInt32 {
		t.Fatalf("the pet left, or shows %d seconds", pet.RentalRemainingSeconds)
	}
	ref := &enterworld.ItemRef{Codename: "EXTEND", RefObjID: 998, TypeIDs: [4]int64{3, 3, 13, 12}, Country: 3,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "itemParam1_29c": 1440})}
	refs.staticItemSource[ref.Codename] = ref
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: leaseClockSlot, RefObjID: ref.RefObjID,
		Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1})
	assertItemUseRefusedUnchanged(t, rt, c, wire.NewWriter(4).U8(leaseClockSlot).U16(ref.TypeFlags()).U8(leasePetSlot).Payload(),
		companionLeaseWrongTarget)
}

/*
================
TestPermanentPickupPetsReachOwnedOnes

A pet from before the switch, expired or not, loses its end on entry and
on summon. Off, both keep their deadline.
================
*/
func TestPermanentPickupPetsReachOwnedOnes(t *testing.T) {
	for _, on := range []bool{false, true} {
		c, refs := persistentSummonFixture()
		rt, _ := newTestRuntime(c, refs)
		useSummonerFixture(t, rt, c, 23, refs.staticItemSource["SUMMON_ATTACK"])
		useSummonerFixture(t, rt, c, leasePetSlot, refs.staticItemSource["SUMMON_PICKUP"])
		attack, pet := c.Companions()[0], c.Companions()[1]
		expired := rt.Now().Unix() - 1
		pet.Summoned, pet.StateFlags, pet.RentalExpiresAtUnix = false, 0, expired
		rt.PickupPetsPermanent = on
		rt.restoreCharacterCOS(testDivision, c.Name)
		if attack.RentalExpiresAtUnix != 0 {
			t.Fatal("an attack pet got a lease")
		}
		if !on {
			if pet.RentalExpiresAtUnix != expired {
				t.Fatalf("off, the deadline moved to %d", pet.RentalExpiresAtUnix)
			}
			continue
		}
		if pet.RentalExpiresAtUnix != permanentLeaseUnix {
			t.Fatalf("entry left the deadline at %d", pet.RentalExpiresAtUnix)
		}
		// As one taken from the warehouse after the entry.
		pet.RentalExpiresAtUnix = expired
		useSummonerFixture(t, rt, c, leasePetSlot, refs.staticItemSource["SUMMON_PICKUP"])
		if live := c.Companions()[1]; !live.Summoned || live.RentalExpiresAtUnix != permanentLeaseUnix {
			t.Fatalf("summon left the pet out: %+v", live)
		}
	}
}

/*
================
TestPickupPetsPermanentFromEnv
================
*/
func TestPickupPetsPermanentFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true, "1": true} {
		t.Setenv(EnvPickupPetsPermanent, value)
		if got := PickupPetsPermanentFromEnv(); got != want {
			t.Errorf("%q: %v", value, got)
		}
	}
}

/*
================
TestShapeMallAppliesOverridesLast

The operator's price stands over the one a switch gave the same good.
================
*/
func TestShapeMallAppliesOverridesLast(t *testing.T) {
	const code, silk = "PACKAGE_SKIN", 33
	t.Setenv(commerce.EnvStyleShop, "on")
	ref := &enterworld.ItemRef{Codename: enterworld.SkinChangeScrollCodename, RefObjID: 3829, TypeIDs: [4]int64{3, 3, 13, 9}}
	catalog := &commerce.MallCatalog{Offers: []commerce.MallPackage{{Code: code, PackageID: 100, PurchaseLimit: 1,
		ItemIDs: []uint32{3829}, Contents: []commerce.Content{{Ref: ref, Stack: 1, Data: 1}}}}}
	ShapeMall(catalog, testItems(), MallRules{Overrides: commerce.MallOverrides{code: {Silk: silk}}})
	if len(catalog.Offers) != 1 || catalog.Offers[0].Silk != silk || !catalog.Offers[0].StyleBound {
		t.Fatalf("%+v", catalog.Offers)
	}
}

/*
================
TestPushSilkCreditShowsBalanceAndNotice
================
*/
func TestPushSilkCreditShowsBalanceAndNotice(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	var pushed []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { pushed = frames }
	rt.PushSilkCredit(testDivision, c.Name, 1000, domain.MallBalance{Silk: 1200})
	notice := wire.StatusNotificationFrame("1000 Silk was added to your account.")
	if len(pushed) != 2 || pushed[0].Opcode != opMallBalance || pushed[1].Opcode != notice.Opcode ||
		string(pushed[1].Payload) != string(notice.Payload) {
		t.Fatalf("%+v", pushed)
	}
}

/*
================
TestPaidSilkOpensTimedGoods

With one balance Silk pays for a timed good; with three it stays closed.
================
*/
func TestPaidSilkOpensTimedGoods(t *testing.T) {
	for _, single := range []bool{false, true} {
		catalog := &commerce.MallCatalog{Offers: []commerce.MallPackage{{Code: "PACKAGE_TIMED", Silk: 5, EarnedDays: 7}, {Code: "PACKAGE_PLAIN", Silk: 5}}}
		ShapeMall(catalog, nil, MallRules{PaidSilk: single})
		if catalog.Offers[0].StarterSilk != single || catalog.Offers[1].StarterSilk {
			t.Fatalf("single %v: %+v", single, catalog.Offers)
		}
	}
}
