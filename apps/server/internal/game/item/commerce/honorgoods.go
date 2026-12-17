/*
===========================================================================

honorgoods.go - the earned goods: the Item Mall's power goods for honor

Port-only, custom (wave 1 "Earn, Don't Buy", slice 3). The goods slice 1
withholds from the Item Mall (mallpoweritems.go) come back on the Honor
Shop, priced in Activity Honor, the per-character currency only play
earns. The draws and boosts sell for honor alone; the pets sell for
honor plus gold, four hours of median level 80-90 income at the gold
sink hour (the ability pets, rides and transports, honorutility.go, half
that) (SRO_SHOP_GOLD_SINKS, goldsinks.go). Every good is delivered
bound to its buyer (domain.InventoryRow.CharacterBound), with a single gold-market sale for
selected paid rewards (rewardsale.go).

The goods list after the Devil's Spirit goods on every town's second
honor tab (nasrungoods.go); the shop window pages through a long tab.
A good the shard's item data lacks (a build without the later items'
import) is left out instead of stopping the boot (ExtraGood.IfHeld).

The prices are the spec's starting values; where the data differs from
the spec (no 1-day premium item, the 4-week tickets' "50-100 by grade")
the defaults are recorded with the owner's questions (questions.txt A1-A3).
The degree 9 Immortal and Astral stones sell after the pets (owner
2026-12-11: Jangan's alchemist sold them for gold while the Honor Shop
did not, so play earned nothing toward them): a little honor plus half
the alchemist's gold, read from her table so the two prices move
together. The degree 10 pair joins them while the shop sells degree 10
(owner 2026-12-17), a degree's step up in honor.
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

	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

// EnvHonorEarnGoods names the switch: "on" lists the earned goods.
const EnvHonorEarnGoods = "SRO_HONOR_EARN_GOODS"

// The honor prices of the goods sold for honor alone.
const (
	honorGachaCardPrice = 8

	// Every premium good, the time tickets included, costs half its
	// first honor price (owner 2026-12-16); an odd half rounds up, since
	// honor is paid in whole points.
	honorSilverDayPrice = 2
	honorGoldDayPrice   = 3

	honorSilverPremiumPrice   = 30
	honorGoldPremiumPrice     = 50
	honorGoldPlusPremiumPrice = 70
	honorExpertPackagePrice   = 40

	honorSilverTicketPrice = 25
	honorGoldTicketPrice   = 50

	// The skill-only tickets at about 60% of their full twin (owner
	// 2026-12-11; the mall's own ratio: Skill Gold 78 silk, Gold 130).
	honorSkillSilverDayPrice    = 1
	honorSkillGoldDayPrice      = 2
	honorSkillSilverTicketPrice = 15
	honorSkillGoldTicketPrice   = 30

	honorBooster100Price = 6
	honorBooster200Price = 12
	// A two-use booster costs two uses.
	honorBoosterTwoUses = 2

	// Armor gender switch tools cost one more per grade.
	honorGenderToolPrice = 2

	// honorFellowEvolutionPrice is an evolution potion's honor
	// (port-only, custom, #4797; an owner decision): the potion is
	// v1.696's mall item, which no v1.150 shop sells.
	honorFellowEvolutionPrice = 5
)

// The pets' price: honor plus four hours of gold.
const (
	honorPetPrice      = 30
	honorPetMilliHours = 4000
)

// The degree 9 stones (owner 2026-12-11): honor plus half Jangan's gold.
// The honor is a few days of the daily cap's worth across a set, so the
// stones stay a reason to play; questions.txt B7 records the defaults.
const (
	honorImmortalStonePrice = 4
	honorAstralStonePrice   = 6
	honorStoneGoldDivisor   = 2
)

// The degree 10 stones (owner 2026-12-17): a degree's step above degree
// 9, the item table's own x1.166 between the two (4 and 6 honor round to
// 5 and 7); the gold is half Jangan's degree 10 price, as for degree 9.
const (
	honorImmortalD10StonePrice = 5
	honorAstralD10StonePrice   = 7
)

// honorStones are the stones and their honor; the gold is
// janganStonePrice / honorStoneGoldDivisor.
var honorStones = []honorGood{
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_09", honorImmortalStonePrice},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_09", honorAstralStonePrice},
}

// honorD10Stones join them while the shop sells degree 10
// (SRO_ABOVE_DEGREE9_GOODS_OFF off).
var honorD10Stones = []honorGood{
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_10", honorImmortalD10StonePrice},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_10", honorAstralD10StonePrice},
}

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

// honorFellowEvolutionGoods are v1.696's four evolution potions, first
// on the shelf while SRO_FELLOW_EVOLUTION runs: with it off, item use
// refuses them, so the shelf does not sell them.
var honorFellowEvolutionGoods = []honorGood{
	{"ITEM_MALL_PET2_SYS_EVOLUTION", honorFellowEvolutionPrice},
	{"ITEM_MALL_PET2_SYS_EVOLUTION_MAGIC", honorFellowEvolutionPrice},
	{"ITEM_MALL_PET2_SYS_EVOLUTION_2", honorFellowEvolutionPrice},
	{"ITEM_MALL_PET2_SYS_EVOLUTION_MAGIC_2", honorFellowEvolutionPrice},
}

// honorOnlyGoods are the draw, the premium time and tickets, the
// boosters and the gender switch tools, in that
// order on the shelf.
var honorOnlyGoods = []honorGood{
	{"ITEM_MALL_GACHA_CARD", honorGachaCardPrice},
	{"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_1D", honorSilverDayPrice},
	{"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D", honorGoldDayPrice},
	{"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D", honorSkillSilverDayPrice},
	{"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_1D", honorSkillGoldDayPrice},
	{"ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME", honorSilverPremiumPrice},
	{"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME", honorGoldPremiumPrice},
	{"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS", honorGoldPlusPremiumPrice},
	{"ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL", honorExpertPackagePrice},
	{"ITEM_MALL_SILVER_TIME_SERVICE_TICKET_4W", honorSilverTicketPrice},
	{"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W", honorGoldTicketPrice},
	{"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_4W", honorSkillSilverTicketPrice},
	{"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_4W", honorSkillGoldTicketPrice},
	{"ITEM_MALL_100_EXP_SCROLL_1TIME", honorBooster100Price},
	{"ITEM_MALL_100_EXP_SCROLL_2TIME", honorBooster100Price * honorBoosterTwoUses},
	{"ITEM_MALL_100_SKILL_EXP_SCROLL_1TIME", honorBooster100Price},
	{"ITEM_MALL_100_SKILL_EXP_SCROLL_2TIME", honorBooster100Price * honorBoosterTwoUses},
	{"ITEM_MALL_200_SKILL_EXP_SCROLL_1TIME", honorBooster200Price},
	{"ITEM_MALL_200_SKILL_EXP_SCROLL_2TIME", honorBooster200Price * honorBoosterTwoUses},
	// The armor gender switch tools, Basic to Superior: out of the mall
	// since 2026-12-06 (mallp2wscrolls.go), back for honor (2026-12-11).
	{"ITEM_MALL_EQUIP_TRANSGENDER_1", honorGenderToolPrice},
	{"ITEM_MALL_EQUIP_TRANSGENDER_2", honorGenderToolPrice + 1},
	{"ITEM_MALL_EQUIP_TRANSGENDER_3", honorGenderToolPrice + 2},
	{"ITEM_MALL_EQUIP_TRANSGENDER_4", honorGenderToolPrice + 3},
}

// honorPets are the attack and growth pets, then the fellow pets. The
// Grey Wolf is not here: every stable sells it for gold. The
// small White Wolf (ITEM_COS_P_FLUTE_WHITE_SMALL) is left out (owner
// 2026-12-10, players asked why the shop sold two): its pet differs from
// the White Wolf only in a smaller model (characterdata: same stats,
// another resource), and the client names both "White Wolf Summon
// Scroll", so the shop listed one good twice at one price.
var honorPets = []string{
	"ITEM_COS_P_BEAR_SCROLL",
	"ITEM_COS_P_FLUTE_WHITE",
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
}

/*
================
HonorEarnGoods

The earned goods on every honor shop's second tab at an hour's gold:
the evolution potions when fellowEvolution says SRO_FELLOW_EVOLUTION
runs, the honor-only goods, then the pets at honor plus gold, then the
skin change scroll when skinScroll says the skin rules run. The degree
10 stones join the degree 9 ones when degree10 says the shop sells
degree 10. Each is bound on delivery and listed only where the item
data holds it.
================
*/
func HonorEarnGoods(hour uint64, skinScroll, fellowEvolution, degree10 bool) []ExtraGood {
	var goods []ExtraGood
	for _, tab := range nasrunShopTabs {
		if fellowEvolution {
			goods = append(goods, honorOnlyOffers(tab, honorFellowEvolutionGoods)...)
		}
		goods = append(goods, honorEarnTabGoods(tab, hour, degree10)...)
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
func honorEarnTabGoods(tab string, hour uint64, degree10 bool) []ExtraGood {
	utility := honorUtilityGoods()
	stones := honorStones
	if degree10 {
		stones = append(append([]honorGood(nil), honorStones...), honorD10Stones...)
	}
	goods := make([]ExtraGood, 0, len(honorOnlyGoods)+len(honorPets)+len(utility)+len(stones))
	goods = append(goods, honorOnlyOffers(tab, honorOnlyGoods)...)
	petGold := goldSinkPrice(hour, honorPetMilliHours)
	for _, pet := range honorPets {
		goods = append(goods, ExtraGood{Tab: tab, Codename: pet, Price: petGold, Currency: PaymentGold,
			HonorPrice: honorPetPrice, CharacterBound: true, IfHeld: true})
	}
	tiers := TransportTiersEnabled()
	for _, good := range utility {
		utilityGold, utilityHonor := utilityPrice(good, hour, tiers)
		goods = append(goods, ExtraGood{Tab: tab, Codename: good, Price: utilityGold, Currency: PaymentGold,
			HonorPrice: utilityHonor, CharacterBound: true, IfHeld: true})
	}
	for _, stone := range stones {
		goods = append(goods, ExtraGood{Tab: tab, Codename: stone.codename,
			Price: janganStonePrice(stone.codename) / honorStoneGoldDivisor, Currency: PaymentGold,
			HonorPrice: stone.honor, CharacterBound: true, IfHeld: true})
	}
	return goods
}

/*
================
honorOnlyOffers

One tab's offers for goods sold for honor alone.
================
*/
func honorOnlyOffers(tab string, list []honorGood) []ExtraGood {
	offers := make([]ExtraGood, 0, len(list))
	for _, good := range list {
		offers = append(offers, ExtraGood{Tab: tab, Codename: good.codename, Price: good.honor, Currency: PaymentHonor,
			CharacterBound: true, IfHeld: true})
	}
	return offers
}

/*
================
janganStonePrice

The gold Jangan's alchemist asks for a smith's or degree 10 tab's magic stone; 0 for one
she does not sell (a test catches it).
================
*/
func janganStonePrice(codename string) uint64 {
	for _, good := range append(append([]janganGood(nil), janganSmithMagicStones...), janganD10StoneGoods...) {
		if good.codename == codename {
			return good.price
		}
	}
	return 0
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
	goodsOff, err := AboveDegree9GoodsOffFromEnv()
	if err != nil {
		return nil, err
	}
	return HonorEarnGoods(hour, enterworld.SkinChangeRulesEnabled(), companion.FellowEvolutionEnabled(), !goodsOff), nil
}
