/*
===========================================================================

extragoods.go - operator NPC shop goods beyond the v1.150 stock

Port-only, not native. An operator adds gold-priced goods to an NPC shop
tab with one setting instead of a code change (#589). The owner approved a
default list for the beta (2026-10-11, a #bug-reports suggestion): the
elixirs at 1,000,000 gold. Beta balance on 2026-10-13: the Luck, Steady,
Astral, Athanasia and Repair magic stones of degree 9 at Jangan's smith for
5,000,000 (the degree 1-3 Luck and Steady stones it sold before are gone),
the other degree 9 magic stones and every degree 9 attribute stone at
Jangan's grocer for 2,000,000, and the vigor potions at every herbalist for
their native price. F7: degree 9 Lucky Powder at every grocer for A_09's
native price.
"off" restores the shipped v1.150 stock exactly.

An entry is "shop tab : item codename : gold price". Each entry takes the
next free slot of its tab, after the authored goods, and is an ordinary
gold Offer built from a one-item template, so quotes, the purchase limit
and selling back follow the authored path. A malformed or unadmitted entry
stops the boot naming the setting: a typo never ships a different shop.

===========================================================================
*/
package commerce

import (
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// EnvShopExtraGoods names the setting: "on", "off" or "tab:item:price,...".
const EnvShopExtraGoods = "SRO_SHOP_EXTRA_GOODS"

// extraGoodsDefault is what "on" means (owner, 2026-10-11): elixirs at
// 1M in the Jangan smith's third tab after its arrows. Owner, 2026-10-13:
// the smith's Luck, Steady, Astral, Athanasia and Repair stones are degree 9
// only (degrees 1-3 removed, agreed with the reporter); 2026-10-18: Astral is
// 50M, Athanasia (Immortal) 25M and Luck, Steady and Repair 5M (2026-11-25:
// the degree 10 Steady stone joins them at 5M); the other
// degree 9 stones at Jangan's grocer for 2M; the vigor potions at every
// herbalist. The two Jangan segments are built from the alchemy shop's
// goods tables (alchemyshop.go), which the three-tab regroup reads too.
// While the degree 10 goods are off (off true, SRO_ABOVE_DEGREE9_GOODS_OFF),
// the degree 10 Steady stone and the degree 10-11 powders stay out.
func extraGoodsDefault(off bool) string {
	return "" +
		janganSmithDefault(off) +
		janganGrocerDefault() +
		"STORE_CH_POTION_TAB1:ITEM_ETC_ALL_POTION_01:100," +
		"STORE_CH_POTION_TAB1:ITEM_ETC_ALL_POTION_02:180," +
		"STORE_CH_POTION_TAB1:ITEM_ETC_ALL_POTION_03:320," +
		"STORE_CH_POTION_TAB1:ITEM_ETC_ALL_POTION_04:600," +
		"STORE_CH_POTION_TAB1:ITEM_ETC_ALL_POTION_05:900," +
		"STORE_WC_POTION_TAB1:ITEM_ETC_ALL_POTION_01:100," +
		"STORE_WC_POTION_TAB1:ITEM_ETC_ALL_POTION_02:180," +
		"STORE_WC_POTION_TAB1:ITEM_ETC_ALL_POTION_03:320," +
		"STORE_WC_POTION_TAB1:ITEM_ETC_ALL_POTION_04:600," +
		"STORE_WC_POTION_TAB1:ITEM_ETC_ALL_POTION_05:900," +
		"STORE_KT_POTION_TAB1:ITEM_ETC_ALL_POTION_01:100," +
		"STORE_KT_POTION_TAB1:ITEM_ETC_ALL_POTION_02:180," +
		"STORE_KT_POTION_TAB1:ITEM_ETC_ALL_POTION_03:320," +
		"STORE_KT_POTION_TAB1:ITEM_ETC_ALL_POTION_04:600," +
		"STORE_KT_POTION_TAB1:ITEM_ETC_ALL_POTION_05:900," +
		"STORE_EU_POTION_TAB1:ITEM_ETC_ALL_POTION_01:100," +
		"STORE_EU_POTION_TAB1:ITEM_ETC_ALL_POTION_02:180," +
		"STORE_EU_POTION_TAB1:ITEM_ETC_ALL_POTION_03:320," +
		"STORE_EU_POTION_TAB1:ITEM_ETC_ALL_POTION_04:600," +
		"STORE_EU_POTION_TAB1:ITEM_ETC_ALL_POTION_05:900," +
		"STORE_CA_POTION_TAB1:ITEM_ETC_ALL_POTION_01:100," +
		"STORE_CA_POTION_TAB1:ITEM_ETC_ALL_POTION_02:180," +
		"STORE_CA_POTION_TAB1:ITEM_ETC_ALL_POTION_03:320," +
		"STORE_CA_POTION_TAB1:ITEM_ETC_ALL_POTION_04:600," +
		"STORE_CA_POTION_TAB1:ITEM_ETC_ALL_POTION_05:900," +
		// The Lucky Powders at every grocer (grocerPowderEntries below).
		grocerPowderEntries(off)
}

/*
================
grocerPowderEntries

Owner, 2026-10-13 (F7, Lucky Powder option 1): degree 9 Lucky Powder at
every grocer's alchemy tab (NPC_*_ACCESSORY, SN_TAB_ALCHEMY) for A_09's
native price, 54,469 (refpricepolicyofitem, its Hotan package). Hotan's
two grocer tabs already sell it natively. The large powder (B_09) waits
for F8 (owner, 2026-10-14). Degrees 10 and 11 join it (owner, 2026-11-25)
at their itemdata prices, 63,656 and 70,875, and stay out while the
degree 10 goods are off (off true). Jangan's powders ride its alchemy
shop's list (alchemyshop.go janganPowderGoods) instead.
================
*/
func grocerPowderEntries(off bool) string {
	powders := []janganGood{{"ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_09", 54469}}
	if !off {
		powders = append(powders,
			janganGood{"ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_10", 63656},
			janganGood{"ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_11", 70875})
	}
	var b strings.Builder
	for _, town := range []string{"CH", "WC", "EU", "CA"} {
		for _, powder := range powders {
			fmt.Fprintf(&b, "STORE_%s_ACCESSORY_TAB3:%s:%d,", town, powder.codename, powder.price)
		}
	}
	return strings.TrimSuffix(b.String(), ",")
}

// maxShopSlot is the last slot a tab can address: the offer slot is a byte.
const maxShopSlot = math.MaxUint8

/*
================
ExtraGood

One configured offer: the authored tab name, the item and its price. The
operator's setting prices in gold; Currency is set only by the token
goods (nasrungoods.go), and zero means gold. ArenaCoinPrice is the
second, arena coin row of a Battle Arena store good (arenastore.go);
zero means none. HonorPrice is the honor row beside a gold Price, and
CharacterBound binds what is bought to its buyer (the earned goods,
honorgoods.go). IfHeld lists the good only when the shard's item data
holds it: code lists of later goods ride every build, and a build
without the item's import sells the rest instead of refusing to boot.
IfTab does the same for a shop of its own import.
================
*/
type ExtraGood struct {
	Tab            string
	Codename       string
	Price          uint64
	Currency       uint8
	ArenaCoinPrice uint64
	HonorPrice     uint64
	CharacterBound bool
	IfHeld         bool
	IfTab          bool
}

/*
================
ParseExtraGoods

"" and "off" are the native stock (nil); "on" is the extra-goods
default (extraGoodsDefault, under the degree 10 goods switch);
otherwise comma-separated tab:item:price entries, price 1..MaxUint32.
================
*/
func ParseExtraGoods(text string) ([]ExtraGood, error) {
	text = strings.TrimSpace(text)
	switch strings.ToLower(text) {
	case "", "off", "0", "false":
		return nil, nil
	case "on", "1", "true":
		off, err := AboveDegree9GoodsOffFromEnv()
		if err != nil {
			return nil, err
		}
		text = extraGoodsDefault(off)
	}
	var goods []ExtraGood
	for _, field := range strings.Split(text, ",") {
		parts := strings.Split(strings.TrimSpace(field), ":")
		if len(parts) != 3 || strings.TrimSpace(parts[0]) == "" || strings.TrimSpace(parts[1]) == "" {
			return nil, fmt.Errorf("%s: %q is not tab:item:price", EnvShopExtraGoods, field)
		}
		price, err := strconv.ParseUint(strings.TrimSpace(parts[2]), 10, 64)
		if err != nil || price == 0 || price > math.MaxUint32 {
			return nil, fmt.Errorf("%s: %q price is not 1..%d", EnvShopExtraGoods, field, uint64(math.MaxUint32))
		}
		goods = append(goods, ExtraGood{Tab: strings.TrimSpace(parts[0]), Codename: strings.TrimSpace(parts[1]), Price: price})
	}
	return goods, nil
}

/*
================
ExtraGoodsFromEnv

The environment's goods: the parsed setting, regrouped onto Jangan's
three alchemy tabs while SRO_JANGAN_ALCHEMY_SHOP is on and the default
list is in force (alchemyshop.go).
================
*/
func ExtraGoodsFromEnv() ([]ExtraGood, error) {
	raw := os.Getenv(EnvShopExtraGoods)
	goods, err := ParseExtraGoods(raw)
	if err != nil {
		return nil, err
	}
	goodsOff, err := AboveDegree9GoodsOffFromEnv()
	if err != nil {
		return nil, err
	}
	active, err := janganAlchemyActive(raw)
	if err != nil {
		return nil, err
	}
	if active {
		goods = regroupJanganAlchemy(goods, goodsOff)
	}
	// The gold sinks (SRO_SHOP_GOLD_SINKS, goldsinks.go) join after the
	// list: their stones on the regrouped stone tab, else the smith's.
	hour, err := GoldSinkHourFromEnv()
	if err != nil {
		return nil, err
	}
	stoneTab := janganSmithTab
	if active {
		stoneTab = janganMagicStonesTab
	}
	goods = append(goods, goldSinkGoods(hour, stoneTab)...)
	// The Devil's Spirit token goods (SRO_NASRUN_UNIQUE_DROPS) are not this setting's:
	// the shop builders append NasrunGoodsFromEnv beside it, so the rules
	// page's extra-goods row reads only SRO_SHOP_EXTRA_GOODS.
	return goods, nil
}

/*
================
LoadWithExtraGoods

The shard's shop catalogue: the shipped stock (Load) plus the operator's
extra goods (AddExtraGoods). The GameWorld sells from it and sro-catalogue
publishes it, so the site lists exactly what the shard sells. Nil extra is
the v1.150 stock.
================
*/
func LoadWithExtraGoods(dir string, refs enterworld.ItemRefSource, extra []ExtraGood) (*Catalog, error) {
	c, err := Load(dir, refs)
	if err != nil {
		return nil, err
	}
	// The arena store's tab ids count from the authored tabs alone (the
	// roster derives them the same way), so the largest authored id is
	// read before the Jangan tabs join and the arena tabs register after
	// them: neither feature moves the other's ids.
	authoredMax := c.maxTabID()
	if hasJanganAlchemyGoods(extra) {
		goodsOff, err := AboveDegree9GoodsOffFromEnv()
		if err != nil {
			return nil, err
		}
		if err := c.registerJanganAlchemyTabs(goodsOff); err != nil {
			return nil, err
		}
	}
	if hasArenaStoreGoods(extra) {
		if err := c.registerArenaStoreTabs(authoredMax); err != nil {
			return nil, err
		}
	}
	if err := c.AddExtraGoods(extra, refs); err != nil {
		return nil, err
	}
	// The Lucky Powders follow the gold sinks' hour (goldsinkpowders.go).
	hour, err := GoldSinkHourFromEnv()
	if err != nil {
		return nil, err
	}
	c.PriceLuckyPowders(hour)
	safety, err := switchFromEnv(EnvMerchantSafety, false)
	if err != nil {
		return nil, err
	}
	if safety {
		c.priceStones()
	}
	return c, nil
}

/*
================
AddExtraGoods

Appends each good to its tab at the tab's next free slot. Every check
Load applies to an authored content applies here (packageContent,
merchandiseKind); a failure names the setting and changes nothing.
================
*/
func (c *Catalog) AddExtraGoods(goods []ExtraGood, refs enterworld.ItemRefSource) error {
	if len(goods) == 0 {
		return nil
	}
	if refs == nil {
		return fmt.Errorf("%s: item references unavailable", EnvShopExtraGoods)
	}
	added := map[int32][]Offer{}
	next := map[int32]int{}
	for _, good := range goods {
		if good.IfHeld && !itemHeld(refs, good.Codename) {
			continue
		}
		tab, known := c.tabIDs[good.Tab]
		if !known && good.IfTab {
			continue
		}
		if !known {
			return fmt.Errorf("%s: unknown shop tab %s", EnvShopExtraGoods, good.Tab)
		}
		content, err := packageContent(extraTemplate(good.Codename), refs, rentTerms{})
		if err != nil {
			return fmt.Errorf("%s: %s: %w", EnvShopExtraGoods, good.Codename, err)
		}
		if !merchandiseKind(content.Ref.TypeIDs) {
			return fmt.Errorf("%s: %s is not an item NPC shops sell", EnvShopExtraGoods, good.Codename)
		}
		if _, seen := next[tab]; !seen {
			next[tab] = 0
			for _, offer := range c.Tabs[tab] {
				next[tab] = max(next[tab], int(offer.Slot)+1)
			}
		}
		if next[tab] > maxShopSlot {
			return fmt.Errorf("%s: shop tab %s has no free slot for %s", EnvShopExtraGoods, good.Tab, good.Codename)
		}
		currency := good.Currency
		if currency == 0 {
			currency = PaymentGold
		}
		added[tab] = append(added[tab], Offer{Slot: uint8(next[tab]), Ref: content.Ref, Price: good.Price,
			Currency: currency, ArenaCoinPrice: good.ArenaCoinPrice, HonorPrice: good.HonorPrice,
			CharacterBound: good.CharacterBound, Stack: content.Stack, Contents: []Content{content}})
		next[tab]++
	}
	for tab, offers := range added {
		c.Tabs[tab] = append(c.Tabs[tab], offers...)
	}
	return nil
}

/*
================
itemHeld

True when the item data names codename.
================
*/
func itemHeld(refs enterworld.ItemRefSource, codename string) bool {
	_, found := refs.ItemRefByCodename(codename)
	return found
}

/*
================
extraTemplate

A refscrapofpackageitem row selling one plain item: no plus, variance,
data or magic options, so packageContent applies its own stack and
durability rules exactly as for an authored package.
================
*/
func extraTemplate(codename string) []string {
	row := make([]string, 8+wire.MaxMagicOptionsPerItem)
	for i := range row {
		row[i] = "0"
	}
	row[0], row[3] = "1", codename
	return row
}
