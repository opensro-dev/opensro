/*
===========================================================================

mallp2wscrolls.go - the pay-to-win goods the shard keeps out of the mall

Port-only, custom (owner, 2026-11-28). With SRO_MALL_P2W_SCROLLS_OFF on,
the GameWorld withholds every mall package that holds one of P2WItems,
the single item and its pack alike, so silk never buys a combat edge or
a faster climb. Off (the default) is the shipped mall.

The list grew in three decisions:

	2026-11-28  damage increase, absorption and resurrection scrolls
	2026-12-06  the armor gender switch tools (#5856): silk must not
	            rebuy a set for the other sex instead of farming it
	2026-12-10  wave 1, "Earn, Don't Buy" (the spec's Item Mall audit):
	            every power item (Gacha Cards, Immortal and Astral
	            stones, the 12th Magic Proof Stones, sealed runes, the
	            instant HP and MP potions, attack and fellow pets, the
	            Extension Gear) and every growth item (premium
	            services, Gold and Silver Time tickets of each duration,
	            the 100% and 200% EXP and skill EXP boosters)

Only the listing goes: the item rows stay in the tree, so an item a
player already owns keeps its use, and drops, honor shops and GM grants
still make them. Convenience goods (return scrolls, recovery potion
bags, expansions, stat and skill resets, grab pets, vehicles) and
cosmetics stay sold.

===========================================================================
*/
package commerce

import "opensro.online/server/internal/game/enterworld"

// EnvMallP2WScrollsOff names the switch: "on" withholds P2WItems,
// "off" (the default) is the shipped mall.
const EnvMallP2WScrollsOff = "SRO_MALL_P2W_SCROLLS_OFF"

// P2WItems is every item the switch keeps out of the mall, grouped by
// the decision that listed it (see the file header).
var P2WItems = []string{
	// Combat and resurrection scrolls (2026-11-28).
	"ITEM_MALL_DAMAGE_ABS_10P_SCROLL",
	"ITEM_MALL_DAMAGE_ABS_20P_SCROLL",
	"ITEM_MALL_DAMAGE_INC_10P_SCROLL",
	"ITEM_MALL_DAMAGE_INC_20P_SCROLL",
	"ITEM_MALL_DAMAGE_INC_ABS_10P_SCROLL",
	"ITEM_MALL_DAMAGE_INC_ABS_20P_SCROLL",
	"ITEM_MALL_RESURRECTION_SCROLL",
	"ITEM_MALL_RESURRECTION_60P_SCROLL",
	"ITEM_MALL_RESURRECTION_100P_SCROLL",
	// Armor gender switch tools (2026-12-06, #5856).
	"ITEM_MALL_EQUIP_TRANSGENDER_1",
	"ITEM_MALL_EQUIP_TRANSGENDER_2",
	"ITEM_MALL_EQUIP_TRANSGENDER_3",
	"ITEM_MALL_EQUIP_TRANSGENDER_4",
	// Power (wave 1): Magic POP cards become seal gear.
	"ITEM_MALL_GACHA_CARD",
	// Power (wave 1): Immortal charges keep a failed reinforce from +5 whole.
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_01",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_02",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_03",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_04",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_05",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_06",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_07",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_08",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_09",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_10",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_11",
	// Power (wave 1): Astral charges hold a failed reinforce at +4.
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_02",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_03",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_04",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_05",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_06",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_07",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_08",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_09",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_10",
	"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_11",
	// Power (wave 1): the 12th Magic Proof Stones.
	"ITEM_MALL_GOOD_LUCK_CHARM_12_MAGIC",
	"ITEM_MALL_GOOD_LUCK_CHARM_12_RARE",
	"ITEM_MALL_GOOD_LUCK_CHARM_12_LEGEND",
	// Power (wave 1): sealed runes, exchanged for graded runes.
	"ITEM_MALL_TRADE_MAGICRUNE_SEAL",
	"ITEM_MALL_TRADE_STRENTHRUNE_SEAL",
	// Power (wave 1): instant HP and MP potions, burst healing in PvP.
	"ITEM_MALL_HP_INC_1000_POTION",
	"ITEM_MALL_HP_INC_2000_POTION",
	"ITEM_MALL_MP_INC_1000_POTION",
	"ITEM_MALL_MP_INC_2000_POTION",
	// Power (wave 1): attack pets (the mall's growth pet tab).
	"ITEM_COS_P_BEAR_SCROLL",
	"ITEM_COS_P_FLUTE_WHITE",
	"ITEM_COS_P_FLUTE_WHITE_SMALL",
	"ITEM_COS_P_FOX_SCROLL",
	"ITEM_COS_P_GORILLA_SCROLL",
	"ITEM_COS_P_JINN_SCROLL",
	"ITEM_COS_P_PENGUIN_SCROLL",
	"ITEM_COS_P_RAVEN_SCROLL",
	// Power (wave 1): fellow pets.
	"ITEM_PET2_SCROLL_ASS_BIRD_A",
	"ITEM_PET2_SCROLL_ASS_DINOSAUR_A",
	"ITEM_PET2_SCROLL_ASS_DRAGON_A",
	"ITEM_PET2_SCROLL_ASS_DRAGON_B",
	"ITEM_PET2_SCROLL_ASS_GRYPHON_A",
	"ITEM_PET2_SCROLL_ASS_JAGUAR_A",
	"ITEM_PET2_SCROLL_ENC_CAT_A",
	"ITEM_PET2_SCROLL_ENC_FOX_A",
	"ITEM_PET2_SCROLL_ENC_LION_A",
	"ITEM_PET2_SCROLL_ENC_OSTRICH_A",
	"ITEM_PET2_SCROLL_PRO_BEAR_A",
	"ITEM_PET2_SCROLL_PRO_DOG_A",
	"ITEM_PET2_SCROLL_PRO_KLOX_A",
	"ITEM_PET2_SCROLL_PRO_SILVERBACK_A",
	// Power (wave 1): the Extension Gear (Devil's Spirit +4 weeks); gold and honor routes exist.
	"ITEM_MALL_NASRUN_EXTENSION",
	// Growth (wave 1): premium services.
	"ITEM_MALL_PREMIUM_GOLDTIME",
	"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME",
	"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS",
	"ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME",
	"ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL",
	// Growth (wave 1): Gold and Silver Time tickets, one day and four weeks.
	"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W",
	"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_4W",
	"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_4W",
	"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_4W",
	// Growth (wave 1): the 100% and 200% EXP and skill EXP boosters.
	"ITEM_MALL_100_EXP_SCROLL_1TIME",
	"ITEM_MALL_100_EXP_SCROLL_2TIME",
	"ITEM_MALL_100_SKILL_EXP_SCROLL_1TIME",
	"ITEM_MALL_100_SKILL_EXP_SCROLL_2TIME",
	"ITEM_MALL_200_SKILL_EXP_SCROLL_1TIME",
	"ITEM_MALL_200_SKILL_EXP_SCROLL_2TIME",
}

/*
================
MallP2WScrollsOffFromEnv

Unset or off is the shipped mall; a typo is a boot error.
================
*/
func MallP2WScrollsOffFromEnv() (bool, error) {
	return switchFromEnv(EnvMallP2WScrollsOff, false)
}

/*
================
MallCatalog.WithholdItemsNamed

Removes every mall offer whose package holds one of codenames; the count
is the offers removed. A codename the tree lacks names nothing: the
later items exist only in a variant build.
================
*/
func (c *MallCatalog) WithholdItemsNamed(refs enterworld.ItemRefSource, codenames []string) int {
	ids := make(map[uint32]bool, len(codenames))
	for _, codename := range codenames {
		if ref, ok := refs.ItemRefByCodename(codename); ok && ref != nil {
			ids[ref.RefObjID] = true
		}
	}
	if len(ids) == 0 {
		return 0
	}
	return c.WithholdPackagesHolding(func(refObjID uint32) bool { return ids[refObjID] })
}
