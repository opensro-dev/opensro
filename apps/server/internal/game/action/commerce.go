/*
===========================================================================

commerce.go - NPC shop projections and authoritative gold transactions

Package decoding and delivery are shared with the mall. Selected NPC, tax,
buyback and gold policy stay in this merchant transaction owner.

===========================================================================
*/
package action

import (
	"encoding/json"
	"errors"
	"fmt"
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"

	"opensro.online/server/internal/game/world/simulation"
	"strconv"
	"strings"
)

// Browser extensions, not retail opcodes. Prices and item identities never
// come from the request: only the selected merchant, tab, slot and quantity do.
const opShopCatalog uint16 = 11
const opShopInventory uint16 = 12

func stockTavern(c *commerce.Catalog, refs enterworld.ItemRefSource) error {
	if len(c.Tabs[enterworld.TavernTab]) != 0 {
		return fmt.Errorf("tavern tab already assigned")
	}
	offers := make([]commerce.Offer, 0, len(enterworld.TavernMenu))
	for i, d := range enterworld.TavernMenu {
		ref, ok := refs.ItemRefByID(d.ID)
		if !ok || ref.Codename != enterworld.TavernPrefix+d.Code {
			return fmt.Errorf("missing tavern food %s", d.Code)
		}
		capacity := ref.NativeFields.Get("maxStack")
		if capacity < 1 || capacity > 65535 {
			return fmt.Errorf("invalid tavern stack %s", d.Code)
		}
		// The login catalogue sends icons and tooltips for package contents.
		// A bare offer only has artwork if the player already owns the dish.
		offers = append(offers, commerce.Offer{
			Slot: uint8(i), Ref: ref, Price: d.Price, Currency: commerce.PaymentGold, Stack: uint16(capacity),
			Contents: []commerce.Content{{Ref: ref, Stack: uint16(capacity)}},
		})
	}
	c.Tabs[enterworld.TavernTab] = offers
	return nil
}

// shopTabCount bounds an NPC's tabs: an offer names its tab in one byte.
const shopTabCount = 256

/*
================
LoadShopStock

GameWorld and the public catalogue must append the same stable stock
after the configured goods, without modifying the caller's slice.
================
*/
func LoadShopStock(dir string, refs enterworld.ItemRefSource, extra []commerce.ExtraGood, petExpansion bool) (*commerce.Catalog, error) {
	if petExpansion {
		extra = append(append([]commerce.ExtraGood(nil), extra...), petStableGoods()...)
	}
	return commerce.LoadWithExtraGoods(dir, refs, extra)
}

/*
================
ConfigureCommerce

================
*/

// ConfigureCommerce loads the shipped catalogue plus the operator’s extra goods.
func (rt *Runtime) ConfigureCommerce(dir string, extra []commerce.ExtraGood) error {
	c, e := LoadShopStock(dir, rt.deps.ItemReferences(), extra, rt.AttackPetExpansion)
	if e != nil {
		return e
	}
	// The native load check's report (the v1.188 server's package
	// price check): a listed package with no price the shop can take.
	for _, code := range c.Unpriced {
		log.Warnf("commerce: (%s) register gold price.", code)
	}
	// Port-only, not native, and permanent (owner 2026-10-20): no NPC
	// sells degree-9 Sun gear, whatever SRO_SUN_EVENT_ONLY says. That
	// flag governed drops and shops together until the 2026-10-20 flip
	// made drops the Sun source; the shop half was deliberately kept, so
	// Sun supply is drop-side only, forever. Do not make this conditional
	// again - withholding here is the rule, not a leftover of the gate.
	// The one exception is the Battle Arena store (SRO_BATTLE_ARENA,
	// owner 2026-11-26), which lists the later client's stock exactly;
	// WithholdGoods leaves its tabs alone.
	c.WithholdGoods(func(ref *enterworld.ItemRef) bool { return SunShopExcluded(ref) })
	// Port-only, not native (commerce/alexandriashops.go): an operator
	// who wants degree-11 gear from grinding only hides Alexandria's
	// degree-11 shop goods; off - the default - sells the native stock
	// the original game sold there (#2842).
	if rt.AlexandriaHideD11Goods {
		c.WithholdAlexandriaD11()
	}
	// Port-only, wave 1 (commerce/honorsox.go): the honor shops' sealed
	// weapons leave while the earned goods list.
	if rt.HonorSoxWithheld {
		c.WithholdGoods(commerce.HonorSoxGood)
	}
	if rt.TradeTiers {
		// Port-only, not native: the shops price trade goods with their
		// scaled references (SRO_TRADE_TIERS).
		c.ScaleTradeGoodsPrices(enterworld.TradeGoodsPriceFactor)
	}
	for _, npc := range rt.NpcRoster {
		if npc.ObjectID == 289601 && npc.Codename == "NPC_TAVERN_BRAM" {
			if err := stockTavern(c, rt.deps.ItemReferences()); err != nil {
				return err
			}
			break
		}
	}
	rt.Commerce = c
	rt.tradeOrigins = tradeOriginTowns(c)
	rt.prepareCommerceReferences()
	return nil
}

/*
================
shopContent
================
*/
type shopContent struct {
	Ref      uint32 `json:"refObjId"`
	Name     string `json:"name"`
	Quantity uint32 `json:"quantity"`
	Plus     uint8  `json:"plus"`
}

/*
================
shopPriceRow
================
*/
type shopPriceRow struct {
	Currency uint8  `json:"currency"`
	Amount   string `json:"amount"`
}

/*
================
shopOffer
================
*/
type shopOffer struct {
	Resale        string             `json:"resale,omitempty"`
	PurchaseLimit uint16             `json:"purchaseLimit"`
	Previews      []shopInventoryRow `json:"previews"`
	Contents      []shopContent      `json:"contents,omitempty"`
	Tab           uint8              `json:"tab"`
	Slot          uint8              `json:"slot"`
	Ref           uint32             `json:"refObjId"`
	Name          string             `json:"name"`
	Price         string             `json:"price"`
	// Currency is the refpricepolicyofitem payment type: 1 gold, 8 guild
	// points, 32 honor; 64 is the port-only Devil's Spirit token.
	Currency uint8          `json:"currency"`
	Prices   []shopPriceRow `json:"prices,omitempty"`
	Stack    uint16         `json:"maxStack"`
}

/*
================
shopTabPresentation
================
*/
type shopTabPresentation struct {
	Index       uint8  `json:"index"`
	LabelSymbol string `json:"labelSymbol"`
}

/*
================
shopProjection
================
*/
type shopProjection struct {
	CosGID     uint32                `json:"cosGid,omitempty"`
	SaleQuotes []shopSaleQuote       `json:"saleQuotes"`
	Tabs       []shopTabPresentation `json:"tabs"`
	Version    int                   `json:"version"`
	Npc        uint32                `json:"npc"`
	Name       string                `json:"name"`
	Offers     []shopOffer           `json:"offers"`
	Buyback    []buybackOffer        `json:"buyback"`
	Error      string                `json:"error,omitempty"`
	// ArenaOffers: the arena coin store's goods (port-only, arenastore.go),
	// apart from Offers so a client built before them, which refuses an
	// unknown payment in Offers and loses its session on it, reads the
	// native stock alone. The Devil's Spirit goods folded into the native
	// honor rows travel in Offers like any honor price (#5860).
	ArenaOffers []shopOffer `json:"arenaOffers,omitempty"`
	// HonorPoints is the buyer's Activity Honor balance, sent only by a
	// shop with an honor-priced offer (commerce.Offer.HonorAmount, both
	// price shapes) while SRO_ACTIVITY_HONOR runs
	// (port-only, not native: the v1.150 client shows an honor balance
	// only in the Academy window). Off, the catalogue is the native one.
	HonorPoints *uint64 `json:"honorPoints,omitempty"`
	// TownTaxes: the towns that tax this character's trade goods now, and
	// TaxOnProfit whether the tax is taken from the profit alone. Port-only
	// (tradetax_notice.go), sent only by a specialty shop.
	TownTaxes   []shopTownTax `json:"townTaxes,omitempty"`
	TaxOnProfit bool          `json:"taxOnProfit,omitempty"`
}

/*
================
commerceNpc

The merchant a trade may use: the selected, live, authored shop NPC whose
shop function an in-range request opened (npcrange.go). Native trades check
that function state (the player's +0xC+6 == 5), never distance, so a shop that
opened validly keeps trading until the selection is released or replaced.
================
*/
func (rt *Runtime) commerceNpc(division string, c *enterworld.Character, gid uint32) (simulation.NpcDef, bool) {
	if c == nil || rt.Commerce == nil {
		return simulation.NpcDef{}, false
	}
	if !rt.Selected.FunctionOpen(division, c.Name, gid) {
		return simulation.NpcDef{}, false
	}
	npc, ok := rt.npcForCurrentViewer(division, c, gid)
	if !ok || npc.TalkFlags&(simulation.NpcTalkFlagShop|simulation.NpcTalkFlagSpecialTrade) == 0 || !npc.AuthoredSpawn || npc.Patrol {
		return npc, false
	}
	return npc, true
}

/*
================
eachShopOffer
================
*/
func (rt *Runtime) eachShopOffer(npc simulation.NpcDef, visit func(uint8, commerce.Offer)) {
	index := 0
	for _, group := range npc.NpcTalkStoreGroups {
		for _, tab := range group.Tabs {
			if index >= shopTabCount {
				return
			}
			for _, offer := range rt.Commerce.Tabs[tab.TabID] {
				if rt.AttackPetExpansion && petGearShopOffer(offer) && !petStableOffer(tab.TabID, offer) {
					continue
				}
				visit(uint8(index), offer)
			}
			index++
		}
	}
}

/*
================
shopTabs

The NPC's tabs as the shop window lists them, each at its index among
all of the NPC's tabs (an offer and a buy name a tab by it). A tab a
withholding pass emptied is left out (Catalog.Emptied, port-only: no
authored tab is empty): the window shows no empty page, and the rest
keep their indexes.
================
*/
func (rt *Runtime) shopTabs(npc simulation.NpcDef) []shopTabPresentation {
	tabs := []shopTabPresentation{}
	index := 0
	for _, group := range npc.NpcTalkStoreGroups {
		for _, tab := range group.Tabs {
			if index < shopTabCount && !rt.Commerce.Emptied(tab.TabID) {
				tabs = append(tabs, shopTabPresentation{Index: uint8(index), LabelSymbol: tab.LabelSymbol})
			}
			index++
		}
	}
	return tabs
}

/*
================
shopCatalog
================
*/
func (rt *Runtime) shopCatalog(division string, c *enterworld.Character, gid uint32) wire.Frame {
	p := shopProjection{Version: 1, Npc: gid, Offers: []shopOffer{}, Tabs: []shopTabPresentation{}}
	snapshot := rt.characterSnapshot(division, c)
	npc, ok := rt.commerceNpc(division, snapshot, gid)
	if !ok {
		p.Error = "Select a nearby merchant"
	} else {
		p.Name = npc.Name
		if npc.TalkFlags&simulation.NpcTalkFlagSpecialTrade != 0 && snapshot.ActiveCOS != nil && snapshot.ActiveCOS.Summoned {
			p.CosGID = snapshot.ActiveCOS.GID
		}
		if npc.TalkFlags&simulation.NpcTalkFlagSpecialTrade != 0 {
			p.TownTaxes = rt.tradeTownTaxes(division, snapshot)
			p.TaxOnProfit = rt.TradeTaxProfitOnly && len(p.TownTaxes) > 0
		}
		p.Tabs = rt.shopTabs(npc)
		p.Buyback = rt.buybackOffers(rt.characterSnapshot(division, c), npc.RefObjID)
		p.SaleQuotes = rt.shopSaleQuotes(division, snapshot, npc)
		tax := rt.commerceTax(division, npc, snapshot)
		rt.eachShopOffer(npc, func(tab uint8, o commerce.Offer) {
			price, valid := offerUnitPrice(o, rt.offerTax(o, tax))
			if !valid {
				return
			}
			contents := []shopContent{}
			previews := []shopInventoryRow{}
			templates := o.Contents
			if len(templates) == 0 {
				templates = []commerce.Content{{Ref: o.Ref, Stack: o.Stack}}
			}
			for _, entry := range templates {
				quantity := uint32(1)
				if inventory.IsEtcStackableTypeFlags(entry.Ref.TypeFlags()) && entry.Data > 0 {
					quantity = entry.Data
				}
				contents = append(contents, shopContent{entry.Ref.RefObjID, entry.Ref.Name, quantity, entry.Plus})
				item := inventory.Item{RefObjID: entry.Ref.RefObjID, Codename: entry.Ref.Codename, TypeFlags: entry.Ref.TypeFlags(), Plus: entry.Plus, VarianceBits: entry.Variance, Durability: entry.Data, MagicOptions: append([]uint64(nil), entry.Magic...), Quantity: uint16(quantity)}
				rows, err := rt.shopInventoryRows([]inventory.Item{item}, nil)
				if err != nil {
					return
				}
				previews = append(previews, rows...)
			}
			// v1.150 6C0540: package count differs from item stack capacity.
			purchaseLimit := uint16(5)
			if len(templates) == 1 && inventory.IsEtcStackableTypeFlags(templates[0].Ref.TypeFlags()) && templates[0].Data == 0 {
				purchaseLimit = templates[0].Stack
			}
			var prices []shopPriceRow
			if o.Currency == commerce.PaymentGold && (o.GuildPointPrice > 0 || o.HonorPrice > 0 || o.ArenaCoinPrice > 0) {
				prices = append(prices, shopPriceRow{Currency: commerce.PaymentGold, Amount: strconv.FormatUint(price, 10)})
				if o.GuildPointPrice > 0 {
					prices = append(prices, shopPriceRow{Currency: commerce.PaymentGuildPoint, Amount: strconv.FormatUint(o.GuildPointPrice, 10)})
				}
				if o.HonorPrice > 0 {
					prices = append(prices, shopPriceRow{Currency: commerce.PaymentHonor, Amount: strconv.FormatUint(o.HonorPrice, 10)})
				}
				// Port-only, SRO_BATTLE_ARENA: the arena store's coin row.
				if o.ArenaCoinPrice > 0 {
					prices = append(prices, shopPriceRow{Currency: commerce.PaymentArenaCoin, Amount: strconv.FormatUint(o.ArenaCoinPrice, 10)})
				}
			}
			offer := shopOffer{PurchaseLimit: purchaseLimit, Previews: previews, Contents: contents, Tab: tab, Slot: o.Slot, Ref: o.Ref.RefObjID, Name: o.Ref.Name, Price: strconv.FormatUint(price, 10), Currency: o.Currency, Prices: prices, Stack: o.Stack}
			if o.Currency == commerce.PaymentGold && rt.Commerce.ConfirmPurchases() {
				offer.Resale = rt.shopPackageResale(o, templates, contents, tax)
			}
			if o.HonorAmount() > 0 && rt.HonorWallet != nil && p.HonorPoints == nil {
				balance := rt.HonorWallet.Balance(snapshot)
				p.HonorPoints = &balance
			}
			if o.ArenaCoinPrice > 0 {
				p.ArenaOffers = append(p.ArenaOffers, offer)
				return
			}
			p.Offers = append(p.Offers, offer)
		})
	}
	b, _ := json.Marshal(p)
	return wire.Frame{Opcode: opShopCatalog, Payload: b}
}

/*
================
shopPackageResale

Quote one full package. Route goods and mixed packs have no fixed return.
================
*/
func (rt *Runtime) shopPackageResale(o commerce.Offer, templates []commerce.Content, contents []shopContent, tax commerce.Tax) string {
	if o.CharacterBound {
		return "0"
	}
	if len(templates) != 1 || inventory.IsTradeGoods(o.Ref.TypeFlags()) {
		return "variable"
	}
	item := inventory.Item{RefObjID: o.Ref.RefObjID, Codename: o.Ref.Codename, TypeFlags: o.Ref.TypeFlags()}
	if !commerceItemSaleAdmitted(o.Ref, item) || commerceFreeSale(item, false) {
		return "0"
	}
	price, _, ok := rt.Commerce.SalePrices(o.Ref, templates[0].Magic, tax)
	if !ok {
		return "0"
	}
	return strconv.FormatUint(price*uint64(contents[0].Quantity), 10)
}

/*
================
commerceDoorLabel

The door a shop transaction commits under, which names its gold rows in
the economy ledger (port-only, domain/economy.go): a sale whose sold row is
trade goods (in the bag, or in the COS bag the sale names, a transport's
or a pickup pet's) pays out under "trade-sale <seller id>", or under
"thief-sale <seller id>" when a thief sells stolen goods at the den; the
id lets the ledger tell the seller's credit from the party's shares. Every
other purchase or sale stays "shop-transaction". The snapshot is read
before the door; the door's own admission still decides.

A cargo sale also returns the bag the goods sat in - its slot count, 0
for the personal bag, -1 when the sale is no cargo sale - so the caller
can stamp the caravan's size and stars on the door (#3162,
tradeDoorLabel): the ledger then shows caravan outcomes by transport
size and stars (started at the trade-load door below, sold here, robbed
at the thief's den sale), which the star stakes are tuned from.
================
*/
func commerceDoorLabel(snapshot *enterworld.Character, q wire.ItemMoveRequest, fromCOS bool) (string, int) {
	if q.MovementType != wire.MoveTypeShopSell {
		return "shop-transaction", -1
	}
	rows := snapshot.MissionInventory
	capacity := 0
	if fromCOS {
		rows = nil
		if cos := snapshot.CompanionByGID(q.CosGID); cos != nil && cos.Container != nil {
			rows = cos.Container.Rows
			capacity = int(cos.Container.Capacity)
		}
	}
	for _, row := range rows {
		if row.Slot != int64(q.SourceSlot) || !inventory.IsTradeGoods(row.TypeFlags) {
			continue
		}
		if enterworld.DressedJob(snapshot) == domain.JobThief {
			return fmt.Sprintf("thief-sale %d", snapshot.ID), capacity
		}
		return fmt.Sprintf("trade-sale %d", snapshot.ID), capacity
	}
	return "shop-transaction", -1
}

/*
================
tradeDoorLabel

Port-only, not native (#3162): a cargo door stamped with the caravan it
moved gold for - the bag's slot count and the seller's star rating at
the sale - as "trade-sale-32s5 42". The store keeps the door word, so
the ledger's caravan outcomes group by transport size and stars while
the reason vocabulary (domain/economy.go) is untouched. The stars are
the caravan tier the bandits and sales read (tradetiers.go): the gold
tier under SRO_TRADE_TIERS, the native rating with it off.
================
*/
func (rt *Runtime) tradeDoorLabel(label string, capacity int, seller *enterworld.Character) string {
	_, stars := rt.caravanTier(seller)
	door, rest, _ := strings.Cut(label, " ")
	return fmt.Sprintf("%s-%ds%d %s", door, capacity, stars, rest)
}

/*
================
tradeLoadDoorLabel

Port-only, not native (#3162): the door a trade-goods purchase into a
transport commits under, "trade-load-32s5" - a caravan run's start on
the economy ledger, stamped like the sale doors with the transport's
size and the load's stars once this purchase is aboard. Any other
purchase stays "shop-transaction". The offer is the shop row the buy
names, resolved by the caller from the same catalogue the door reads.
================
*/
func (rt *Runtime) tradeLoadDoorLabel(snapshot *enterworld.Character, q wire.ItemMoveRequest, offer *commerce.Offer) string {
	if offer == nil || offer.Ref == nil || !inventory.IsTradeGoods(offer.Ref.TypeFlags()) {
		return "shop-transaction"
	}
	cos := snapshot.CompanionByGID(q.CosGID)
	if cos == nil || cos.Container == nil {
		return "shop-transaction"
	}
	_, stars := rt.caravanTierAfterLoad(snapshot, cos, offer.Ref, int64(q.Quantity))
	return fmt.Sprintf("trade-load-%ds%d", cos.Container.Capacity, stars)
}

/*
================
caravanTierAfterLoad

The star rating of the caravan once one more purchase is aboard: the
tier of a copy of the owner whose named transport carries the bought
goods on top of its present rows, so the trade-load door records the
load the run actually starts with. A purchase into a companion that is
not the active transport (a pickup pet's bag) reads the owner's
present tier - the pet's rows never made the caravan's stars.
================
*/
func (rt *Runtime) caravanTierAfterLoad(snapshot *enterworld.Character, cos *enterworld.CharacterCOS, ref *enterworld.ItemRef, quantity int64) (uint8, uint32) {
	if snapshot.ActiveCOS == nil || snapshot.ActiveCOS.GID != cos.GID || snapshot.ActiveCOS.Container == nil {
		return rt.caravanTier(snapshot)
	}
	rows := append(append([]domain.InventoryRow{}, snapshot.ActiveCOS.Container.Rows...), domain.InventoryRow{
		Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: quantity})
	return rt.caravanTierRows(snapshot, rows)
}

/*
================
applyCommerce
================
*/
/*
================
noteItemSale

Notes one committed ordinary merchant sale's item evidence with
the deps that keep it (enterworld Deps.NoteItemSale, #3307): the
economy's per-item hourly buckets. A composition that keeps no
ledger (a fixture) simply has nothing to note with.
================
*/
func (rt *Runtime) noteItemSale(charID int64, item string, count int, gold int64) {
	if recorder, ok := rt.deps.(interface {
		NoteItemSale(charID int64, item string, count int, gold int64)
	}); ok {
		recorder.NoteItemSale(charID, item, count, gold)
	}
}

// Table service may only sell one menu item to a seated patron. Leave
// merchant selection and all normal shop operations unchanged.
const waitressGID = 289618

func (rt *Runtime) tableMerchant(division string, c *enterworld.Character, q wire.ItemMoveRequest) (simulation.NpcDef, bool) {
	if c != nil && rt.Commerce != nil && q.MovementType == wire.MoveTypeShopBuy && q.ShopTab == 0 && int(q.ShopSlot) < len(enterworld.TavernMenu) && q.Quantity == 1 {
		world := rt.liveWorld(simulation.WorldKey(division, c.Name), c, rt.Now().UnixMilli())
		line := &rt.fleet(division).service
		t := line.trip
		if world.Sitting && t != nil && t.Stage == "pay" && t.Due > rt.Now().UnixMilli() && t.Slot == int(q.ShopSlot) && line.active == (patron{enterworld.ObjectIDForCharacter(c), c.ID, simulation.DiningSeat(world.Spawn)}) {
			for _, npc := range rt.NpcRoster {
				if npc.ObjectID == enterworld.TavernTab && npc.Codename == "NPC_TAVERN_BRAM" && npc.AuthoredSpawn && npc.TalkFlags&simulation.NpcTalkFlagShop != 0 {
					return npc, true
				}
			}
		}
	}
	return simulation.NpcDef{}, false
}
func (rt *Runtime) applyCommerce(division string, c *enterworld.Character, q wire.ItemMoveRequest) OpResult {
	snapshot := rt.characterSnapshot(division, c)
	var npc simulation.NpcDef
	var ok bool
	if q.NpcGID == waitressGID {
		npc, ok = rt.tableMerchant(division, snapshot, q)
		if ok {
			rt.fleet(division).service.hold("failed", rt.Now().UnixMilli(), 2500)
		}
	} else {
		npc, ok = rt.commerceNpc(division, snapshot, q.NpcGID)
	}
	if !ok {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	nativeType := q.MovementType
	isCOS := nativeType == wire.MoveTypeCosShopBuy || nativeType == wire.MoveTypeCosShopSell
	if isCOS {
		if nativeType == wire.MoveTypeCosShopBuy {
			q.MovementType = wire.MoveTypeShopBuy
		} else {
			q.MovementType = wire.MoveTypeShopSell
		}
	}
	result := failureResult(wire.ErrCodeInvalidRequest)
	// refusal names the native cause of an uncommitted trade; the silent
	// generic code covers requests the retail client cannot compose.
	refusal := wire.ErrCodeInvalidRequest
	if q.MovementType == wire.MoveTypeShopBuy {
		rt.honorMu.Lock()
		defer rt.honorMu.Unlock()
	}
	roster := rt.commerceRoster(division, c)
	availableHonor := rt.honorPoints(division, snapshot)
	// Port-only (wave 1 slice 3): an earned good's daily cap, read before
	// the door (commerce_honor_caps.go).
	if refused := rt.honorCapRefusal(snapshot, npc, q); refused != nil {
		return *refused
	}
	isGuildMaster, availableGuildPoints := rt.guildShopAdmission(division, snapshot)
	label, cargoCapacity := commerceDoorLabel(snapshot, q, isCOS)
	if cargoCapacity >= 0 {
		// The stars are read off the snapshot, as the door word was: the
		// live character is only read behind a door.
		label = rt.tradeDoorLabel(label, cargoCapacity, snapshot)
	} else if q.MovementType == wire.MoveTypeShopBuy && isCOS {
		// A trade-goods load names its own door (#3162); the offer is
		// resolved here from the same catalogue the door will read.
		var offer *commerce.Offer
		rt.eachShopOffer(npc, func(tab uint8, o commerce.Offer) {
			if tab == q.ShopTab && o.Slot == q.ShopSlot {
				resolved := o
				offer = &resolved
			}
		})
		label = rt.tradeLoadDoorLabel(snapshot, q, offer)
	}
	// Port-only (#5291, expansion.go): held storage additions that can
	// no longer be used sell for 0 gold. Read before the door, since
	// the warehouse rule reads the store.
	var spentAdditions map[uint32]bool
	if q.MovementType == wire.MoveTypeShopSell && !isCOS {
		spentAdditions = rt.unusableStorageAdditions(snapshot)
	}
	s := &commerceSettlement{
		rt: rt, division: division, c: c, q: q, npc: npc, isCOS: isCOS,
		nativeType: nativeType, roster: roster, spentAdditions: spentAdditions,
		availableHonor: availableHonor, isGuildMaster: isGuildMaster,
		availableGuildPoints: availableGuildPoints,
		result:               result, refusal: refusal,
	}
	if !s.readDeliveryRoom(snapshot) {
		return failureResult(refusal)
	}
	committed := rt.deps.SettleTrade(roster.members, label, s.settle)
	if !committed {
		return failureResult(s.refusal)
	}
	if q.NpcGID == waitressGID {
		rt.fleet(division).service.hold("served", rt.Now().UnixMilli(), 3000)
	}
	result = s.result
	if s.disposed.Quantity > 0 {
		result.Frames = append(result.Frames, rt.shopCatalog(division, c, q.NpcGID))
		log.Infof("bound-disposal char=%d ref=%d item=%s count=%d accountSupply=%t pet=%t gold=0", c.ID, s.disposed.RefObjID, s.disposed.Codename, q.Quantity, s.disposed.AccountSupply, wire.IsCosSummoner(s.disposed.TypeFlags))
	}
	if s.delivery.Paid > 0 {
		if rt.ObserveHonor != nil && s.delivery.Honor > 0 {
			rt.ObserveHonor(honor.SourceDelivery, "granted", 1)
		}
		result.Frames = append(result.Frames, wire.StatusNotificationFrame(s.deliveryNotice()))
	}
	if s.soldItem != "" {
		rt.noteItemSale(c.ID, s.soldItem, s.soldCount, s.soldGold)
	}
	if s.boughtGoods {
		rt.openHonorRun(snapshot)
	}
	if s.honorProfit > 0 {
		receipt := rt.tradeSaleReceipt(snapshot, s.honorJob, s.honorProfit, s.honorHot, s.honorOwner, rt.Now())
		rt.oweJobStones(jobStonesOf(division, snapshot, s.honorJob, receipt.rank))
		if rt.JobHonor != nil && len(s.payouts) > 0 {
			result.Frames = append(result.Frames, wire.StatusNotificationFrame(receipt.notice(s.payouts[0].Gold, s.sellerEXP)))
		}
	}
	if s.tradeArrival {
		// Port-only, not native (#3530): the caravan arrived; its
		// escorts' held damage pays out.
		rt.payHonorEscorts(division, snapshot, s.honorHot, rt.Now())
	}
	if s.jobWarSold.runID != "" {
		result.Frames = append(result.Frames, rt.postJobWarSale(snapshot, s.jobWarSold)...)
	}
	if s.honorCost > 0 {
		if rt.HonorWallet != nil {
			after := rt.characterSnapshot(division, c)
			// The shop is sent again so the balance it shows follows the
			// purchase.
			result.Frames = append(result.Frames, wire.StatusNotificationFrame(honor.SpendNotice(s.honorCost, int64(rt.HonorWallet.Balance(after)))),
				rt.shopCatalog(division, c, q.NpcGID))
		} else if s.honorDebited && rt.NotifyHonorPointsSpent != nil {
			rt.NotifyHonorPointsSpent(division, snapshot, s.honorRemaining, s.honorMembers)
		}
	}
	if s.guildPointCost > 0 {
		result = rt.spendGuildPoints(division, snapshot, uint32(s.guildPointCost), result)
	}
	// The folded Devil's Spirit goods cost Activity Honor (#5860): their
	// spend is told by the honor notice above, like every honor price.
	rt.collectFortressTax(division, npc, s.collected)
	return result
}

/*
================
offerUnitPrice

Gold prices carry the town tax; guild-point and honor prices are the
authored points.
================
*/
func offerUnitPrice(o commerce.Offer, tax commerce.Tax) (uint64, bool) {
	if o.Currency == commerce.PaymentHonor || o.Currency == commerce.PaymentGuildPoint {
		return o.Price, o.Price > 0
	}
	return commerce.AdjustPrice(o.Price, tax, true)
}

/*
================
commerceFailure

Package placement and currency refusals keep their native UI categories.
Other failures disclose no storage details to the requesting client.
================
*/
func commerceFailure(err error) OpResult {
	return failureResult(commerceFailureCode(err))
}

/*
================
commerceFailureCode

The native refusal code commerceFailure answers with.
================
*/
func commerceFailureCode(err error) uint8 {
	var fault *inventory.Fault
	if errors.As(err, &fault) {
		return fault.Code
	}
	var insufficient domain.MallInsufficientCurrency
	if errors.As(err, &insufficient) {
		return wire.ErrCodeMallInsufficientCurrency
	}
	return wire.ErrCodeInvalidRequest
}
