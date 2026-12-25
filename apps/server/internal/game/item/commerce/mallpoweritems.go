/*
===========================================================================

mallpoweritems.go - the power and growth goods that leave the Item Mall

Port-only, custom (wave 1 "Earn, Don't Buy", slice 1). Beside the
scrolls SRO_MALL_P2W_SCROLLS_OFF already keeps out (mallp2wscrolls.go),
SRO_MALL_POWER_ITEMS_OFF withholds every mall package holding one of
the goods the wave's audit graded power or growth speed. Silk keeps
buying convenience and looks; power is earned.

  - Power: the Gacha Card, the Immortal and Astral stones of degrees 1-11,
    the 12th Magic Proof Stones, the sealed runes, the instant potions and
    the growth (attack) pets, and Extension Gear (the 50-silk listing;
    the Nasrun goods still sell it for gold or honor).
  - Growth speed: the premium packages, every gold, silver and skill time
    ticket of every duration, and the EXP and skill EXP boosters.
  - Identity: the Character skin change scroll (slice 5): earned on the
    Honor Shop, with a starter copy for every new character
    (SRO_SKIN_CHANGE_RULES).

Where they come from instead is the wave's other slices: the stones and
potions for gold at NPC shops (SRO_SHOP_GOLD_SINKS), the cards and
tickets from activity and honor. The sealed runes come from nowhere:
the job equipment they are for is not in the port. Off (the default) is the
shipped mall; the wave's settings change turns the slices on together.
Only the listing goes: an owned item keeps its use, and drops or GM
grants still make it. A codename the tree lacks names nothing: the
later goods exist only in the variant world's data.

===========================================================================
*/
package commerce

// EnvMallPowerItemsOff names the switch: "on" withholds the goods, "off"
// (the default) is the shipped mall.
const EnvMallPowerItemsOff = "SRO_MALL_POWER_ITEMS_OFF"

// MallPowerItems is every item the switch keeps out of the mall: the
// audit's power goods, then its growth goods (tabs MALL_CONSUME_SPECIAL,
// MALL_ARCHEMY_*, MALL_CONSUME_POTION, MALL_PET_A_GROWTH,
// MALL_PREMIUM_PREMIUM and MALL_CONSUME_SCROLL).
var MallPowerItems = []string{
	"ITEM_MALL_GACHA_CARD",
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
	"ITEM_MALL_GOOD_LUCK_CHARM_12_MAGIC",
	"ITEM_MALL_GOOD_LUCK_CHARM_12_RARE",
	"ITEM_MALL_GOOD_LUCK_CHARM_12_LEGEND",
	"ITEM_MALL_TRADE_MAGICRUNE_SEAL",
	"ITEM_MALL_TRADE_STRENTHRUNE_SEAL",
	"ITEM_MALL_HP_INC_1000_POTION",
	"ITEM_MALL_HP_INC_2000_POTION",
	"ITEM_MALL_MP_INC_1000_POTION",
	"ITEM_MALL_MP_INC_2000_POTION",
	"ITEM_COS_P_BEAR_SCROLL",
	// The silk Grey Wolf: every stable sells the same wolf for gold
	// (ITEM_COS_P_FLUTE, natively), so only the silk listing goes.
	"ITEM_COS_P_FLUTE_SILK",
	"ITEM_COS_P_FLUTE_WHITE",
	"ITEM_COS_P_FLUTE_WHITE_SMALL",
	"ITEM_COS_P_FOX_SCROLL",
	"ITEM_COS_P_GORILLA_SCROLL",
	"ITEM_COS_P_JINN_SCROLL",
	"ITEM_COS_P_KANGAROO_SCROLL",
	"ITEM_COS_P_PENGUIN_SCROLL",
	"ITEM_COS_P_RAVEN_SCROLL",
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
	// Extension Gear (the Devil's Spirit, 4 more weeks): only the silk
	// listing goes; Nasrun goods sell it for gold or honor.
	"ITEM_MALL_NASRUN_EXTENSION",
	"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME",
	"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS",
	"ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME",
	"ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL",
	"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W",
	"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_4W",
	"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_4W",
	"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D",
	"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_4W",
	// Identity (slice 5, decision 1): the skin change scroll is earned
	// on the Honor Shop and given once to every new character.
	"ITEM_MALL_CHAR_SKIN_CHANGE_SCROLL",
	"ITEM_MALL_100_EXP_SCROLL_1TIME",
	"ITEM_MALL_100_EXP_SCROLL_2TIME",
	"ITEM_MALL_100_SKILL_EXP_SCROLL_1TIME",
	"ITEM_MALL_100_SKILL_EXP_SCROLL_2TIME",
	"ITEM_MALL_200_SKILL_EXP_SCROLL_1TIME",
	"ITEM_MALL_200_SKILL_EXP_SCROLL_2TIME",
}

/*
================
MallPowerItemsOffFromEnv

Unset or off is the shipped mall; a typo is a boot error.
================
*/
func MallPowerItemsOffFromEnv() (bool, error) {
	return switchFromEnv(EnvMallPowerItemsOff, false)
}
