/*
===========================================================================

honorgoods.go - the earned goods: the Item Mall's power goods for honor

Port-only, custom (wave 1 "Earn, Don't Buy", slice 3). The goods slice 1
withholds from the Item Mall (mallpoweritems.go) come back on the Honor
Shop, priced in Activity Honor, the per-character currency only play
earns. The draws and boosts sell for honor alone; the pets sell for
honor plus gold, four hours of median level 80-90 income at the gold
sink hour (SRO_SHOP_GOLD_SINKS, goldsinks.go). Every good is delivered
bound to its buyer (domain.InventoryRow.CharacterBound), so no alt
account or gold farm can feed them to a main.

The goods list after the Devil's Spirit goods on every town's second
honor tab (nasrungoods.go); the shop window pages through a long tab.
A good the shard's item data lacks (a build without the later items'
import) is left out instead of stopping the boot (ExtraGood.IfHeld).

The prices are the spec's starting values; where the data differs from
the spec (no 1-day premium item, the 4-week tickets' "50-100 by grade")
the defaults are recorded with the owner's questions (questions.txt A1-A3).
With SRO_SKIN_CHANGE_RULES on too (slice 5b), the Character skin change
scroll sells last: 150 honor plus seven hours of gold (decision 7), its
honor rising with the buyer's changes (decision 8; the action lane's
skinScrollHonorPrice charges it).

"off" (the default) lists nothing. "on" needs Activity Honor
(SRO_ACTIVITY_HONOR) to pay the goods and the gold sink hour to price
the pets; without either the boot stops naming the setting.

===========================================================================
*/
package commerce

import (
	"fmt"
	"math"
	"os"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

// EnvHonorEarnGoods names the switch: "on" lists the earned goods.
const EnvHonorEarnGoods = "SRO_HONOR_EARN_GOODS"

// The honor prices of the goods sold for honor alone.
const (
	honorGachaCardPrice = 8

	honorSilverDayPrice = 3
	honorGoldDayPrice   = 5

	honorSilverPremiumPrice   = 60
	honorGoldPremiumPrice     = 100
	honorGoldPlusPremiumPrice = 140
	honorExpertPackagePrice   = 80

	honorSilverTicketPrice = 50
	honorGoldTicketPrice   = 100

	honorBooster100Price = 6
	honorBooster200Price = 12
	// A two-use booster costs two uses.
	honorBoosterTwoUses = 2
)

// The pets' price: honor plus four hours of gold.
const (
	honorPetPrice      = 30
	honorPetMilliHours = 4000
)

// The skin change scroll's starting price: honor plus seven hours of
// gold (decision 7); the honor rises with each change (decision 8).
const (
	honorSkinScrollPrice      = 150
	honorSkinScrollMilliHours = 7000
)

// honorGood is one good sold for honor alone.
type honorGood struct {
	codename string
	honor    uint64
}

// honorOnlyGoods are the draw, the premium time and tickets and the
// boosters, in that order on the shelf.
var honorOnlyGoods = []honorGood{
	{"ITEM_MALL_GACHA_CARD", honorGachaCardPrice},
	{"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_1D", honorSilverDayPrice},
	{"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D", honorGoldDayPrice},
	{"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D", honorSilverDayPrice},
	{"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_1D", honorGoldDayPrice},
	{"ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME", honorSilverPremiumPrice},
	{"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME", honorGoldPremiumPrice},
	{"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS", honorGoldPlusPremiumPrice},
	{"ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL", honorExpertPackagePrice},
	{"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_4W", honorSilverTicketPrice},
	{"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W", honorGoldTicketPrice},
	{"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_4W", honorSilverTicketPrice},
	{"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_4W", honorGoldTicketPrice},
	{"ITEM_MALL_100_EXP_SCROLL_1TIME", honorBooster100Price},
	{"ITEM_MALL_100_EXP_SCROLL_2TIME", honorBooster100Price * honorBoosterTwoUses},
	{"ITEM_MALL_100_SKILL_EXP_SCROLL_1TIME", honorBooster100Price},
	{"ITEM_MALL_100_SKILL_EXP_SCROLL_2TIME", honorBooster100Price * honorBoosterTwoUses},
	{"ITEM_MALL_200_SKILL_EXP_SCROLL_1TIME", honorBooster200Price},
	{"ITEM_MALL_200_SKILL_EXP_SCROLL_2TIME", honorBooster200Price * honorBoosterTwoUses},
}

// honorPets are the attack and growth pets, then the fellow pets.
var honorPets = []string{
	"ITEM_COS_P_BEAR_SCROLL",
	"ITEM_COS_P_FLUTE_WHITE",
	"ITEM_COS_P_FLUTE_WHITE_SMALL",
	"ITEM_COS_P_FOX_SCROLL",
	"ITEM_COS_P_GORILLA_SCROLL",
	"ITEM_COS_P_JINN_SCROLL",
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
}

/*
================
HonorEarnGoods

The earned goods on every honor shop's second tab at an hour's gold:
the honor-only goods, then the pets at honor plus gold, then the skin
change scroll when skinScroll says the skin rules run. Each is bound
on delivery and listed only where the item data holds it.
================
*/
func HonorEarnGoods(hour uint64, skinScroll bool) []ExtraGood {
	var goods []ExtraGood
	for _, tab := range nasrunShopTabs {
		goods = append(goods, honorEarnTabGoods(tab, hour)...)
		if skinScroll {
			goods = append(goods, ExtraGood{Tab: tab, Codename: enterworld.SkinChangeScrollCodename,
				Price: goldSinkPrice(hour, honorSkinScrollMilliHours), Currency: PaymentGold,
				HonorPrice: honorSkinScrollPrice, CharacterBound: true, IfHeld: true})
		}
	}
	return goods
}

/*
================
honorEarnTabGoods

One tab's earned goods.
================
*/
func honorEarnTabGoods(tab string, hour uint64) []ExtraGood {
	goods := make([]ExtraGood, 0, len(honorOnlyGoods)+len(honorPets))
	for _, good := range honorOnlyGoods {
		goods = append(goods, ExtraGood{Tab: tab, Codename: good.codename, Price: good.honor, Currency: PaymentHonor,
			CharacterBound: true, IfHeld: true})
	}
	petGold := goldSinkPrice(hour, honorPetMilliHours)
	for _, pet := range honorPets {
		goods = append(goods, ExtraGood{Tab: tab, Codename: pet, Price: petGold, Currency: PaymentGold,
			HonorPrice: honorPetPrice, CharacterBound: true, IfHeld: true})
	}
	return goods
}

/*
================
HonorEarnGoodsFromEnv

The earned goods while the switch is on, else nil (the native stock).
On without Activity Honor or without the gold sink hour stops the boot:
nothing could pay the goods, or nothing could price the pets; so does
an hour whose pets overflow an offer's gold.
================
*/
func HonorEarnGoodsFromEnv() ([]ExtraGood, error) {
	on, err := switchFromEnv(EnvHonorEarnGoods, false)
	if err != nil || !on {
		return nil, err
	}
	if !honor.Enabled(os.Getenv(honor.EnvEnabled)) {
		return nil, fmt.Errorf("%s=on needs %s on: no honor could pay the goods", EnvHonorEarnGoods, honor.EnvEnabled)
	}
	hour, err := GoldSinkHourFromEnv()
	if err != nil {
		return nil, err
	}
	if hour == 0 {
		return nil, fmt.Errorf("%s=on needs %s: the pets' gold is hours of income", EnvHonorEarnGoods, EnvShopGoldSinks)
	}
	if goldSinkPrice(hour, honorSkinScrollMilliHours) > math.MaxUint32 {
		return nil, fmt.Errorf("%s=on: the skin scroll at %s=%d overflows an offer's gold", EnvHonorEarnGoods, EnvShopGoldSinks, hour)
	}
	return HonorEarnGoods(hour, enterworld.SkinChangeRulesEnabled()), nil
}
