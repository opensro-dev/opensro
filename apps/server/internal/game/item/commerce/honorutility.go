/*
===========================================================================

honorutility.go - the pets and mounts that save time, for honor

Port-only, custom (wave 1 "Earn, Don't Buy"; owner 2026-12-11: "still
can't see pikachu and other pets ... also vehicles like beetle"). The
spec kept the ability (grab) pets, the rides and the transports in the
Item Mall: they save time and do not fight. The owner wants play to earn
them too, so the Honor Shop lists every one the mall sells, at half an
attack pet's price: 15 honor plus two hours of median level 80-90 gold.
Each is bound to its buyer, like every earned good. While the Honor Shop
lists them the mall stops selling them for silk (owner 2026-12-11: "remove
them from the Silk Mall, but all of them should be available in the honor
shop"), so one good never sits on two shelves at two prices.

The lists are the v1.150 mall's own listings (refshopgoods MALL_PET_*):
every scroll of an ability pet the mall lists, its _SILK twin too where
the mall's silk tab sells that one (Black Pig and Nullsfav, owner
2026-12-12: the mall still sold them for silk), and every ride
(MALL_PET_C_VEHICLE, the Pegasus among them) and transport
(MALL_PET_D_CART) the stables do not already sell for gold.
A good the shard's item data lacks is left out (ExtraGood.IfHeld).

===========================================================================
*/
package commerce

// The utility goods' price: honor plus two hours of gold, half an attack
// pet's (honorPetPrice, honorPetMilliHours). Questions B8 records it.
const (
	honorUtilityPrice      = 15
	honorUtilityMilliHours = 2000
)

// honorAbilityPets are the ability (grab) pets: they pick up loot.
var honorAbilityPets = []string{
	"ITEM_COS_P_BLACKPIG_SCROLL",
	"ITEM_COS_P_BLACKPIG_SCROLL_SILK",
	"ITEM_COS_P_BROWNIE_SCROLL",
	"ITEM_COS_P_CAT_SCROLL",
	"ITEM_COS_P_CHARMANDER_SCROLL",
	"ITEM_COS_P_CIRCUSBEAR_SCROLL",
	"ITEM_COS_P_FRILLED_LIZARD_SCROLL",
	"ITEM_COS_P_GGLIDER_SCROLL",
	"ITEM_COS_P_GHOST_SCROLL",
	"ITEM_COS_P_GOLDPIG_SCROLL_SILK",
	"ITEM_COS_P_MANGRANG_SCROLL",
	"ITEM_COS_P_MOVOI_SCROLL",
	"ITEM_COS_P_MYOWON_SCROLL",
	"ITEM_COS_P_NULLSFAV_SCROLL",
	"ITEM_COS_P_NULLSFAV_SCROLL_SILK",
	"ITEM_COS_P_PIKACHU_SCROLL",
	"ITEM_COS_P_PINKPIG_SCROLL",
	"ITEM_COS_P_RABBIT_SCROLL_SILK",
	"ITEM_COS_P_RACCOONDOG_SCROLL",
	"ITEM_COS_P_SEOWON_SCROLL",
	"ITEM_COS_P_SPOT_RABBIT_SCROLL",
	"ITEM_COS_P_TOGUIDOL_SCROLL",
	"ITEM_COS_P_TOGUI_SCROLL",
	"ITEM_COS_P_WINTER_SNOWMAN_SCROLL",
}

// honorRides are the mounts, the Beetle (ITEM_COS_C_SCARABAEUS_SCROLL) among them.
var honorRides = []string{
	"ITEM_COS_C_CAMEL1",
	"ITEM_COS_C_CAMEL2",
	"ITEM_COS_C_CAMEL3",
	"ITEM_COS_C_DARKHORSE",
	"ITEM_COS_C_DHORSE2",
	"ITEM_COS_C_DHORSE3",
	"ITEM_COS_C_DHORSE4",
	"ITEM_COS_C_DONKEY",
	"ITEM_COS_C_DRACO",
	"ITEM_COS_C_HELLHORSE_SCROLL",
	"ITEM_COS_C_JEWEL_BALLOON_SCROLL",
	"ITEM_COS_C_OSTRICH_SCROLL",
	"ITEM_COS_C_PEGASUS_SCROLL",
	"ITEM_COS_C_PLAINHORSE",
	"ITEM_COS_C_POTION_BALLOON_SCROLL",
	"ITEM_COS_C_RUDOLPH",
	"ITEM_COS_C_SCARABAEUS_SCROLL",
	"ITEM_COS_C_SOULHORSE_SCROLL",
	"ITEM_COS_C_TIGER_SCROLL",
	"ITEM_COS_C_UFO_BALLOON_SCROLL",
	"ITEM_COS_C_UNICORN",
	"ITEM_COS_C_UNICORN_BALLOON_SCROLL",
	"ITEM_COS_C_WARHORSE",
	"ITEM_COS_C_WILDPIG_SCROLL",
}

// honorTransports are the trade carts the stables do not sell.
var honorTransports = []string{
	"ITEM_COS_T_BEHEMOTH",
	"ITEM_COS_T_BEHEMOTH_Y2011",
	"ITEM_COS_T_BUFFALO_SCROLL",
	"ITEM_COS_T_BUFFALO_Y2011_SCROLL",
	"ITEM_COS_T_CAMEL1_Y2011",
	"ITEM_COS_T_COW1_Y2011",
	"ITEM_COS_T_COW2",
	"ITEM_COS_T_COW3",
	"ITEM_COS_T_DHORSE1_Y2011",
	"ITEM_COS_T_DHORSE2",
	"ITEM_COS_T_DHORSE3",
	"ITEM_COS_T_DHORSE4",
	"ITEM_COS_T_DONKEY",
	"ITEM_COS_T_HORSE2_Y2011",
	"ITEM_COS_T_LIZARD",
	"ITEM_COS_T_LIZARD_Y2011",
	"ITEM_COS_T_RHINOCEROS_SCROLL",
	"ITEM_COS_T_RHINOCEROS_Y2011_SCROLL",
	"ITEM_COS_T_WARELEPHANT_SCROLL",
	"ITEM_COS_T_WHITEELEPHANT_SCROLL",
	"ITEM_COS_T_WHITEELEPHANT_Y2011_SCROLL",
}

/*
================
honorUtilityGoods

Every ability pet, ride and transport, in that order on the shelf.
================
*/
func honorUtilityGoods() []string {
	goods := append(append([]string{}, honorAbilityPets...), honorRides...)
	return append(goods, honorTransports...)
}

/*
================
HonorUtilityItems

The utility shelf's goods, for the mall to withhold while the Honor
Shop lists them.
================
*/
func HonorUtilityItems() []string {
	return honorUtilityGoods()
}

/*
================
HonorUtilityOffMallFromEnv

Whether the mall withholds the utility goods: the earned goods' own
switch, since the Honor Shop lists them exactly when it is on.
================
*/
func HonorUtilityOffMallFromEnv() (bool, error) {
	return switchFromEnv(EnvHonorEarnGoods, false)
}
