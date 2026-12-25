/*
===========================================================================

itemmall_shape.go - the shard's Item Mall, shaped by its switches

The passes that turn the loaded mall into the one a shard sells: the
unique-only goods, the pay-to-win scrolls, the power items and the Honor
Shop's pets and rides leave it, and with SRO_HONOR_EARN_GOODS the Honor
Shop's goods come back for Activity Honor and gold. The GameWorld runs
them at start-up (Runtime.ConfigureMall) and the public catalogue tool
(cmd/tools/sro-catalogue) runs the same ones, so the website lists the
mall and the Honor Shop the game serves (#6254). Each pass reads only the
catalogue, the item data and MallRules: no runtime state.

===========================================================================
*/
package action

import (
	"os"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/progression"
)

/*
================
MallRules

The switches the mall's passes read. The GameWorld's wiring sets the
runtime's fields from their environment readers (Runtime.mallRules);
MallRulesFromEnv calls the same readers.
================
*/
type MallRules struct {
	// PopCard: SRO_UNIQUE_POP_TICKET's Magic Pop card leaves the mall.
	PopCard bool
	// NasrunRewards: the Devil's Spirit lucky drops leave it.
	NasrunRewards bool
	// P2WScrollsOff: SRO_MALL_P2W_SCROLLS_OFF.
	P2WScrollsOff bool
	// PowerItemsOff: SRO_MALL_POWER_ITEMS_OFF.
	PowerItemsOff bool
	// HonorUtilityOff: SRO_HONOR_EARN_GOODS's pets, rides and transports
	// leave the mall for the Honor Shop.
	HonorUtilityOff bool
	// HonorPrices are the Honor Shop's prices of its goods while
	// SRO_HONOR_EARN_GOODS lists them; nil otherwise.
	HonorPrices map[string]commerce.MallHonorPrice
	// SilkRate prices the silk goods the mall moves to honor and gold.
	SilkRate commerce.MallSilkRate
	// PaidSilk: SRO_PAID_SILK opens the timed goods to Silk.
	PaidSilk bool
	// Overrides is SRO_MALL_OVERRIDES's file; nil changes nothing.
	Overrides commerce.MallOverrides
}

/*
================
MallRulesFromEnv

The rules from the environment, through the readers the GameWorld's
wiring uses (wiring_gameplay.go, wiring_itemmall.go).
================
*/
func MallRulesFromEnv() (MallRules, error) {
	rules := MallRules{
		PopCard:       progression.UniqueRulesFromEnv().PopTicket,
		NasrunRewards: nasrun.UniqueDropsEnabled(os.Getenv),
		PaidSilk:      commerce.PaidSilkFromEnv(),
	}
	var err error
	if rules.P2WScrollsOff, err = commerce.MallP2WScrollsOffFromEnv(); err != nil {
		return rules, err
	}
	if rules.PowerItemsOff, err = commerce.MallPowerItemsOffFromEnv(); err != nil {
		return rules, err
	}
	if rules.HonorUtilityOff, err = commerce.HonorUtilityOffMallFromEnv(); err != nil {
		return rules, err
	}
	if rules.Overrides, err = commerce.MallOverridesFromEnv(); err != nil {
		return rules, err
	}
	earnGoods, err := commerce.HonorEarnGoodsFromEnv()
	if err != nil || len(earnGoods) == 0 {
		return rules, err
	}
	rules.HonorPrices = commerce.MallHonorPrices(earnGoods)
	rules.SilkRate, err = commerce.MallSilkRateFromEnv()
	rules.SilkRate.CosmeticBalloons = BalloonBuffOffFromEnv()
	return rules, err
}

/*
================
Runtime.mallRules

The rules from the fields the wiring set.
================
*/
func (rt *Runtime) mallRules() MallRules {
	return MallRules{
		PopCard:         rt.UniqueRules.PopTicket,
		NasrunRewards:   rt.NasrunUniqueRewards,
		P2WScrollsOff:   rt.MallP2WScrollsOff,
		PowerItemsOff:   rt.MallPowerItemsOff,
		HonorUtilityOff: rt.HonorUtilityOffMall,
		HonorPrices:     rt.MallHonorPrices,
		SilkRate:        rt.MallSilkRate,
		PaidSilk:        rt.PaidSilk,
		Overrides:       rt.MallOverrides,
	}
}

/*
================
ShapeMall

Runs every pass on a loaded, hydrated catalogue, in the GameWorld's
order, and returns the codenames the mall now sells for honor and gold:
the goods the Honor Shop stops selling (Catalog.WithholdEarnedGoods).
================
*/
func ShapeMall(catalog *commerce.MallCatalog, refs enterworld.ItemRefSource, rules MallRules) map[string]bool {
	loaded := append([]commerce.MallPackage(nil), catalog.Offers...)
	withholdUniqueOnlyGoods(catalog, refs, rules)
	withholdP2WScrolls(catalog, refs, rules)
	withholdPowerItems(catalog, refs, rules)
	withholdHonorUtility(catalog, refs, rules)
	moved := relistHonorGoods(catalog, loaded, rules)
	if moved == nil && commerce.StyleShopEnabled() {
		moved = make(map[string]bool)
	}
	catalog.ApplyStyleShop(loaded, moved)
	if listed, full := catalog.AddSilkPets(); listed+full > 0 {
		log.Infof("mall: %d pet, mount and transport offer(s) also sold for silk, %d left out of a full tab (%s, port-only)",
			listed, full, commerce.EnvMallSilkPets)
	}
	if rules.PaidSilk {
		catalog.OpenTimedGoods()
	}
	overrideMall(catalog, rules)
	return moved
}

/*
================
overrideMall

Port-only, custom: the operator's own prices, last, over what every switch
made (commerce/malloverrides.go).
================
*/
func overrideMall(catalog *commerce.MallCatalog, rules MallRules) {
	if len(rules.Overrides) == 0 {
		return
	}
	changed, unused := catalog.ApplyOverrides(rules.Overrides)
	log.Infof("mall: %d package(s) removed or repriced (%s, port-only)", changed, commerce.EnvMallOverrides)
	if len(unused) > 0 {
		log.Warnf("mall: %s names %d package(s) it cannot change: %v", commerce.EnvMallOverrides, len(unused), unused)
	}
}

/*
================
withholdUniqueOnlyGoods

Port-only, not native (owner 2026-11-25): goods a unique kill guarantees
or rolls come from uniques only, so the mall stops selling every package
that holds one. While SRO_UNIQUE_POP_TICKET adds a Magic Pop card to each
unique kill the card leaves the mall; while the Devil's Spirit lucky drops
run (NasrunUniqueRewards, nasrun_drops.go) their two prizes leave it: every
Spirit, both sexes and colours, and Sabakun's Jewel. The token shop keeps
selling Spirits: its tokens are unique rewards too. Both off, the mall is
the one the built tree carries. The wiring sets
UniqueRules before the mall loads (wiring_gameplay.go); the rules carry
them here (MallRules.PopCard, MallRules.NasrunRewards).
================
*/
func withholdUniqueOnlyGoods(catalog *commerce.MallCatalog, refs enterworld.ItemRefSource, rules MallRules) {
	if refs == nil {
		return
	}
	var card uint32
	if rules.PopCard {
		if ref, ok := refs.ItemRefByCodename(gacha.CardCodename); ok && ref != nil {
			card = ref.RefObjID
		}
	}
	spirits := rules.NasrunRewards
	if card == 0 && !spirits {
		return
	}
	removed := catalog.WithholdPackagesHolding(func(refObjID uint32) bool {
		if card != 0 && refObjID == card {
			return true
		}
		if !spirits {
			return false
		}
		ref, ok := refs.ItemRefByID(refObjID)
		return ok && ref != nil && (nasrun.IsSpirit(ref.TypeFlags()) || ref.Codename == nasrunDropJewel)
	})
	if removed > 0 {
		log.Infof("mall: %d unique-only offer(s) withheld (Magic Pop card %t, Devil's Spirit %t; port-only)",
			removed, card != 0, spirits)
	}
}

/*
================
withholdP2WScrolls

Port-only, not native (owner 2026-11-28): with MallP2WScrollsOff the mall
stops selling every package holding a damage or resurrection scroll
(commerce.P2WScrollItems). Owned scrolls keep their use.
================
*/
func withholdP2WScrolls(catalog *commerce.MallCatalog, refs enterworld.ItemRefSource, rules MallRules) {
	if !rules.P2WScrollsOff || refs == nil {
		return
	}
	removed := catalog.WithholdItemsNamed(refs, commerce.P2WScrollItems)
	log.Infof("mall: %d pay-to-win scroll offer(s) withheld (%s, port-only)", removed, commerce.EnvMallP2WScrollsOff)
}

/*
================
withholdPowerItems

Port-only, custom (wave 1 slice 1): with MallPowerItemsOff the mall
stops selling every package holding one of the audit's power or growth
goods (commerce.MallPowerItems). Owned items keep their use.
================
*/
func withholdPowerItems(catalog *commerce.MallCatalog, refs enterworld.ItemRefSource, rules MallRules) {
	if !rules.PowerItemsOff || refs == nil {
		return
	}
	removed := catalog.WithholdItemsNamed(refs, commerce.MallPowerItems)
	log.Infof("mall: %d power and growth offer(s) withheld (%s, port-only)", removed, commerce.EnvMallPowerItemsOff)
}

/*
================
withholdHonorUtility

Port-only, custom (wave 1, owner 2026-12-11): with HonorUtilityOffMall
the mall stops selling every package holding an ability pet, ride or
transport the Honor Shop lists (commerce.HonorUtilityItems). Owned ones
keep their use.
================
*/
func withholdHonorUtility(catalog *commerce.MallCatalog, refs enterworld.ItemRefSource, rules MallRules) {
	if !rules.HonorUtilityOff || refs == nil {
		return
	}
	removed := catalog.WithholdItemsNamed(refs, commerce.HonorUtilityItems())
	log.Infof("mall: %d pet and vehicle offer(s) withheld for the Honor Shop (%s, port-only)", removed, commerce.EnvHonorEarnGoods)
}
