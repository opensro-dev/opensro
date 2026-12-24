/*
===========================================================================

gacha_sun_bound_test.go - a Seal of Sun won from Magic POP is account-bound

Port-only, custom (SRO_MAGIC_POP_SUN_ACCOUNT_BOUND). The play writes the
decision on the voucher and Gori pays the prize in that state.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
)

/*
================
rollSealPrize

Win one sealed sword with the rule set as given at the play, and return the
voucher in the card's slot.
================
*/
func rollSealPrize(t *testing.T, tier, rule string) (*Runtime, *enterworld.Character) {
	t.Helper()
	t.Setenv(EnvMagicPopSunAccountBound, rule)
	rt, c, request := gachaFixture(t)
	rt.GachaEarnSources = true
	rt.GachaRoll = func() (uint32, error) { return boundGachaWinRoll, nil }
	prize, ok := rt.GachaCatalog.PrizeForNpc(boundGachaMachineRef, boundGachaEntry)
	if !ok {
		t.Fatal("no prize")
	}
	ref, ok := rt.deps.ItemReferences().ItemRefByID(prize.RewardRefObjID)
	if !ok {
		t.Fatal("no prize reference")
	}
	ref.Codename, ref.TypeIDs = "ITEM_EVENT_CH_SWORD_09_"+tier+"_RARE", [4]int64{3, 1, 6, 2}
	if _, why := rt.HandleGachaRoll(testDivision, c, request); why != "" {
		t.Fatal(why)
	}
	return rt, c
}

/*
================
TestSunPrizeIsAccountBoundWhenWonUnderTheRule

Only a Sun prize won while the rule stands is account-bound; the setting at
the redemption changes nothing. Star and Moon keep the one transfer.
================
*/
func TestSunPrizeIsAccountBoundWhenWonUnderTheRule(t *testing.T) {
	for _, tc := range []struct {
		name, tier, atPlay, atGori string
		account                    bool
	}{
		{"sun", "C", "on", "on", true},
		{"sun, rule off before Gori", "C", "on", "off", true},
		{"sun, won before the rule", "C", "off", "on", false},
		{"moon", "B", "on", "on", false},
		{"star", "A", "on", "on", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := rollSealPrize(t, tc.tier, tc.atPlay)
			if v := c.MissionInventory[0]; !v.CharacterBound || v.RewardSale || v.AccountSupply != tc.account {
				t.Fatalf("voucher %+v", v)
			}
			t.Setenv(EnvMagicPopSunAccountBound, tc.atGori)
			if _, skip, err := rt.redeemGachaVoucher(c, boundGachaCardSlot); skip || err != nil {
				t.Fatalf("redemption %v", err)
			}
			prize := c.MissionInventory[0]
			if !prize.CharacterBound || prize.AccountSupply != tc.account || commerce.RewardSaleAllowed(prize) == tc.account {
				t.Fatalf("prize %+v", prize)
			}
			if transferableSeal(prize) == tc.account {
				t.Fatalf("direct trade admits %t", !tc.account)
			}
		})
	}
}

/*
================
TestAccountBoundSunPrizeIsSharedThroughStorage

The room takes the voucher and the prize, and neither gets the depositor's
character lock: any character of the account can take them out.
================
*/
func TestAccountBoundSunPrizeIsSharedThroughStorage(t *testing.T) {
	const owner, sibling = testDivision + "/1", testDivision + "/2"
	rt, c := rollSealPrize(t, "C", "on")
	voucher := c.MissionInventory[0]
	if _, skip, err := rt.redeemGachaVoucher(c, boundGachaCardSlot); skip || err != nil {
		t.Fatalf("redemption %v", err)
	}
	stored := []enterworld.InventoryRow{voucher, c.MissionInventory[0]}
	stampStorageOwners(stored, nil, owner)
	for _, row := range stored {
		if row.WarehouseOwner != "" || foreignOwner(row, sibling) {
			t.Fatalf("locked to its depositor: %+v", row)
		}
	}
}
