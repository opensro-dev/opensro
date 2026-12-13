/*
===========================================================================

rewardsale.go - port-only, custom single gold sale of earned goods

Only grant sites create this right. A name match alone never unlocks
legacy stock. A paid buyer receives an account lock, never a new right.

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/domain"
	"slices"
	"strings"
)

const (
	equipmentMask  = 0x60
	equipmentClass = 0x20
	freePickup     = "ITEM_COS_P_MYOWON_SCROLL"
)

/*
================
HonorResaleItem
================
*/
func HonorResaleItem(code string) bool {
	if code == freePickup {
		return false
	}
	return slices.Contains(honorPets, code) || slices.Contains(honorAbilityPets, code) ||
		slices.ContainsFunc(honorStones, func(g honorGood) bool { return code == g.codename })
}

/*
================
GachaResaleItem

Only the final voucher redemption can qualify, never the ticket itself.
================
*/
func GachaResaleItem(code string, flags uint16) bool {
	if flags&equipmentMask == equipmentClass {
		return strings.HasPrefix(code, "ITEM_EVENT_CH_") || strings.HasPrefix(code, "ITEM_EVENT_EU_")
	}
	switch code {
	case "ITEM_ETC_ARCHEMY_RONDO_02", "ITEM_EVENT_ARCHEMY_REINFORCE_RATIO_100",
		"ITEM_MALL_EQUIP_TRANSGENDER_1", "ITEM_MALL_EQUIP_TRANSGENDER_2", "ITEM_MALL_EQUIP_TRANSGENDER_3", "ITEM_MALL_EQUIP_TRANSGENDER_4":
		return true
	}
	return false
}

/*
================
RewardSaleAllowed

Check both at listing and settlement. A scroll with any pet record
has already been opened, even if the pet has since been dismissed.
================
*/
func RewardSaleAllowed(row domain.InventoryRow) bool {
	if !row.RewardSale || !row.CharacterBound || row.ForgeBound || row.EarnedBought || row.AccountSupply || row.WarehouseOwner != "" {
		return false
	}
	if row.StackCount < 1 || row.RentExpiresUnix != 0 || row.TradeOwner != "" || row.LinkedStorage != nil || row.Summon != nil || row.Data != 0 {
		return false
	}
	return HonorResaleItem(row.Codename) || GachaResaleItem(row.Codename, row.TypeFlags)
}
