/*
===========================================================================

public_market.go - the website market's GameWorld half (opensro-web#148)

Port-only, not native (SRO_CONSIGNMENT, off by default): with the flag on,
the public listener serves the market routes (publicstats/market.go)
through a game/market.Service over the authority store, the item
references, the exchange's trade rule and the live session list.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/market"
)

/*
================
marketService
================
*/
func marketService(gameplay *gameplayPlane, authority *store.Store, shard string, online func(int64) bool) *market.Service {
	return &market.Service{
		Store:    authority,
		Division: shard,
		Item: func(codename string) (market.ItemInfo, bool) {
			items := gameplay.deps.ItemReferences()
			if items == nil {
				return market.ItemInfo{}, false
			}
			ref, ok := items.ItemRefByCodename(codename)
			if !ok || ref == nil {
				return market.ItemInfo{}, false
			}
			return market.ItemInfo{Name: ref.Name, TypeIDs: ref.TypeIDs, Degree: enterworld.EquipmentDegree(ref),
				Race: marketRace(ref.Country), Sealed: enterworld.RaritySealed(int(ref.Rarity)), Seal: marketSeal(ref)}, true
		},
		Tradeable: func(row domain.InventoryRow) bool {
			if row.RewardSale {
				return gameplay.items.HonorWallet != nil && commerce.RewardSaleAllowed(row) &&
					gameplay.items.Tradeable(row.Codename, false, true, nil)
			}
			return gameplay.items.Tradeable(row.Codename, row.ForgeBound || row.CharacterBound, row.EarnedBought, row.Summon)
		},
		Characters: func(account string) []*domain.Character {
			var out []*domain.Character
			authority.ReadCharacters(shard, func(characters []*domain.Character) {
				for _, c := range characters {
					if c.AccountID == account && !c.DeletePending {
						out = append(out, c)
					}
				}
			})
			return out
		},
		Online: online,
		WhileOffline: func(c *domain.Character, write func() error) (bool, error) {
			return gameplay.items.WhileOffline(shard, c.Name, write)
		},
		FreeBagSlot: gameplay.items.MarketFreeBagSlot,
	}
}

/*
================
marketRace

The market's race of an item reference's Country column (0 China,
1 Europe, 3 either; equiproster.go).
================
*/
func marketRace(country int64) string {
	switch country {
	case 0:
		return publicstats.MarketRaceChinese
	case 1:
		return publicstats.MarketRaceEuropean
	}
	return ""
}

// marketSeals names each seal tier for the rarity filter.
var marketSeals = [enterworld.SealTiers]string{
	enterworld.SealStar: publicstats.MarketRarityStar,
	enterworld.SealMoon: publicstats.MarketRarityMoon,
	enterworld.SealSun:  publicstats.MarketRaritySun,
}

/*
================
marketSeal

The seal tier of a sealed equipment reference (enterworld.EquipmentSeal),
"" for anything else.
================
*/
func marketSeal(ref *enterworld.ItemRef) string {
	tier, sealed := enterworld.EquipmentSeal(ref)
	if !sealed || tier < 0 || tier >= enterworld.SealTiers {
		return ""
	}
	return marketSeals[tier]
}
