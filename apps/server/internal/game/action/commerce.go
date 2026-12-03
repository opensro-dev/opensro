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
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
	"strconv"
	"strings"
)

// Browser extensions, not retail opcodes. Prices and item identities never
// come from the request: only the selected merchant, tab, slot and quantity do.
const opShopCatalog uint16 = 11
const opShopInventory uint16 = 12

/*
================
ConfigureCommerce

The shipped catalogue plus the operator's extra goods (port-only, not
native; commerce.AddExtraGoods). Nil extra is the v1.150 stock.
================
*/
func (rt *Runtime) ConfigureCommerce(dir string, extra []commerce.ExtraGood) error {
	if rt.AttackPetExpansion {
		extra = append(append([]commerce.ExtraGood(nil), extra...), petStableGoods()...)
	}
	c, e := commerce.LoadWithExtraGoods(dir, rt.deps.ItemReferences(), extra)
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
	if rt.TradeTiers {
		// Port-only, not native: the shops price trade goods with their
		// scaled references (SRO_TRADE_TIERS).
		c.ScaleTradeGoodsPrices(enterworld.TradeGoodsPriceFactor)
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
	// TokenOffers are the shop's Devil's Spirit token goods and
	// NasrunTokens the buyer's balance, sent only by a shop that sells
	// them (port-only, SRO_NASRUN_UNIQUE_DROPS). They travel apart from Offers so a
	// client built before them, which refuses an unknown payment in
	// Offers and loses its session on it, reads the native stock alone.
	TokenOffers  []shopOffer `json:"tokenOffers,omitempty"`
	NasrunTokens *int64      `json:"nasrunTokens,omitempty"`
	// ArenaOffers: the arena coin store's goods (port-only, arenastore.go),
	// apart from Offers as the token goods are.
	ArenaOffers []shopOffer `json:"arenaOffers,omitempty"`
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
			if index > 255 {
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
		for _, group := range npc.NpcTalkStoreGroups {
			for _, tab := range group.Tabs {
				if len(p.Tabs) < 256 {
					p.Tabs = append(p.Tabs, shopTabPresentation{Index: uint8(len(p.Tabs)), LabelSymbol: tab.LabelSymbol})
				}
			}
		}
		p.Buyback = rt.buybackOffers(rt.characterSnapshot(division, c), npc.RefObjID)
		p.SaleQuotes = rt.shopSaleQuotes(division, snapshot, npc)
		tax := rt.commerceTax(division, npc, snapshot)
		rt.eachShopOffer(npc, func(tab uint8, o commerce.Offer) {
			price, valid := offerUnitPrice(o, tax)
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
			if o.ArenaCoinPrice > 0 {
				p.ArenaOffers = append(p.ArenaOffers, offer)
				return
			}
			if o.Currency != commerce.PaymentNasrunToken {
				p.Offers = append(p.Offers, offer)
				return
			}
			p.TokenOffers = append(p.TokenOffers, offer)
			if p.NasrunTokens == nil {
				balance := snapshot.NasrunTokens
				p.NasrunTokens = &balance
			}
		})
	}
	b, _ := json.Marshal(p)
	return wire.Frame{Opcode: opShopCatalog, Payload: b}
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

func (rt *Runtime) applyCommerce(division string, c *enterworld.Character, q wire.ItemMoveRequest) OpResult {
	snapshot := rt.characterSnapshot(division, c)
	npc, ok := rt.commerceNpc(division, snapshot, q.NpcGID)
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
	isGuildMaster, availableGuildPoints := rt.guildShopAdmission(division, snapshot)
	var collected int64
	var guildPointCost uint64
	var honorCost uint64
	// The native honor debit's outcome, captured inside the door for the
	// post-commit camp notice; the debit itself rides the door.
	var honorDebited bool
	var honorRemaining uint32
	var honorMembers []domain.TrainingCampMemberRecord
	// tokenCost is the Devil's Spirit tokens a token offer spends
	// (port-only, SRO_NASRUN_UNIQUE_DROPS; commerce/nasrungoods.go). The balance is the
	// buyer's own record, so it is spent inside the door, with the goods.
	var tokenCost uint64
	// The ordinary sale's item evidence (noteItemSale after the
	// commit): the sold item, how many, the gold credited.
	var soldItem string
	var soldCount int
	var soldGold int64
	// Job honor (jobhonor.go): a sale's profit and suited job, scored
	// after the commit; a goods purchase opens a new run.
	var honorProfit int64
	var honorJob uint8
	// Whether the sale travels the hour's hot route (hotroute.go).
	var honorHot bool
	var boughtGoods bool
	// A dressed trader's trade-goods sale is its caravan's arrival,
	// profitable or not (the honor escorts' payout).
	var tradeArrival bool
	// Port-only, not native (SRO_JOB_WAR, jobwar_goods.go): a Thief Town
	// sale of marked goods, told to the event after the commit.
	var jobWarSold jobWarSale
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
	committed := rt.deps.SettleTrade(roster.members, label, func(pool *domain.TradeRewardPool) bool {
		if c.DeletePending {
			return false
		}
		before := invItemsFromBag(c)
		inv := inventory.New(before, inventory.BagEnd(c))
		var container *domain.COSContainer
		if isCOS {
			var valid bool
			container, inv, valid = rt.ownedCOSContainer(c, q.CosGID)
			if !valid {
				return false
			}
			before = inv.Items()
		}

		balance := goldOf(c)
		var response []byte
		var payouts []tradePayout
		var weeklyCredit uint64
		// collected is the fortress tax this trade paid (the taxed price
		// minus the untaxed one): the purchase charge or the trade
		// goods sale. An ordinary item sale collects nothing; no sale path
		// in the original accrues fortress tax.
		collected = 0
		guildPointCost = 0
		honorCost = 0
		tokenCost = 0
		jobWarSold = jobWarSale{}
		if rt.HonorWallet != nil {
			// Port-only (SRO_ACTIVITY_HONOR): the live balance, read behind the
			// door that will debit it.
			availableHonor = rt.HonorWallet.Balance(c)
		}
		settledPool := *pool
		buyback, nextID := c.Buyback, c.BuybackNext
		switch q.MovementType {
		case wire.MoveTypeShopBuy:
			var offer *commerce.Offer
			rt.eachShopOffer(npc, func(tab uint8, o commerce.Offer) {
				if tab == q.ShopTab && o.Slot == q.ShopSlot {
					copy := o
					offer = &copy
				}
			})
			if offer == nil || q.Quantity == 0 {
				return false
			}
			unit, valid := offerUnitPrice(*offer, rt.commerceTax(division, npc, c))
			if !valid || unit > math.MaxInt64/uint64(q.Quantity) {
				return false
			}
			cost := unit * uint64(q.Quantity)
			if offer.Currency == 0 || offer.Currency == commerce.PaymentGold {
				collected = int64(cost) - int64(offer.Price*uint64(q.Quantity))
			}
			switch offer.Currency {
			case commerce.PaymentHonor:
				if cost > math.MaxUint32 || cost > availableHonor {
					refusal = wire.ErrCodeNotEnoughHonor
					return false
				}
				honorCost = cost
				// Paid in honor: the gold balance is untouched.
				cost = 0
			case commerce.PaymentGuildPoint:
				if !isGuildMaster {
					refusal = wire.ErrCodeGuildShopNotMaster
					return false
				}
				if cost > math.MaxUint32 || cost > availableGuildPoints {
					refusal = wire.ErrCodeNotEnoughGuildPoints
					return false
				}
				guildPointCost = cost
				cost = 0
			case commerce.PaymentNasrunToken:
				// Port-only, not native: no v1.150 refusal names tokens, so
				// a short balance is the native silent refusal. The browser
				// client shows the balance and never sends such a buy.
				if c.NasrunTokens < 0 || cost > uint64(c.NasrunTokens) {
					return false
				}
				tokenCost = cost
				cost = 0
			default:
				if cost > balance {
					refusal = wire.ErrCodeNotEnoughGold
					return false
				}
				// Port-only: the arena coin row, after gold (arenastore.go).
				if code := arenaCoinAdmission(inv, *offer, q.Quantity, isCOS); code != 0 {
					refusal = code
					return false
				}
				if offer.HonorPrice > 0 {
					if offer.HonorPrice > math.MaxUint32/uint64(q.Quantity) {
						return false
					}
					honorCost = offer.HonorPrice * uint64(q.Quantity)
					if honorCost > availableHonor {
						refusal = wire.ErrCodeNotEnoughHonor
						return false
					}
				}
				if offer.GuildPointPrice > 0 {
					if !isGuildMaster {
						refusal = wire.ErrCodeGuildShopNotMaster
						return false
					}
					if offer.GuildPointPrice > math.MaxUint32/uint64(q.Quantity) {
						return false
					}
					guildPointCost = offer.GuildPointPrice * uint64(q.Quantity)
					if guildPointCost > availableGuildPoints {
						refusal = wire.ErrCodeNotEnoughGuildPoints
						return false
					}
				}
			}
			contents := append([]commerce.Content(nil), offer.Contents...)
			if len(contents) == 0 {
				contents = []commerce.Content{{Ref: offer.Ref, Stack: offer.Stack}}
			}
			// INFERENCE from the native item owner checks: seed purchased goods
			// with the buyer's original job alias,
			// including when another holder later picks them up. Set it before
			// GrantPackage chooses a merge destination, on a private template.
			for index := range contents {
				if contents[index].Ref != nil && inventory.IsTradeGoods(contents[index].Ref.TypeFlags()) {
					contents[index].TradeOwner = c.Job.Alias
					// Natively a suited trader with a transport out buys.
					if code := rt.tradePurchaseAdmission(division, c, npc); code != 0 {
						refusal = code
						return false
					}
					boughtGoods = true
					if !rt.buysIntoTransport(c, q.CosGID, isCOS) {
						refusal = tradeErrOnlyTrader
						return false
					}
				}
			}
			capacity := uint16(inventory.BagEnd(c) - inventory.EquipmentSlotEnd)
			if container != nil {
				capacity = uint16(container.Capacity)
			}
			dest, grantErr := commerce.GrantPackage(inv, contents, q.Quantity, capacity, commerce.GrantMarks{NowUnix: rt.Now().Unix()})
			if grantErr != nil {
				refusal = commerceFailureCode(grantErr)
				return false
			}
			// The coins leave once the goods have their slots (arenastore.go).
			if !spendArenaCoins(inv, *offer, q.Quantity) {
				return false
			}
			balance -= cost
			w := wire.NewWriter(7 + len(dest)).U8(1).U8(8).U8(q.ShopTab).U8(q.ShopSlot).U8(uint8(len(dest)))
			for _, slot := range dest {
				w.U8(slot)
			}
			response = w.U16(q.Quantity).Payload()
		case wire.MoveTypeShopSell:
			item, found := inv.At(q.SourceSlot)
			if !found || !isCOS && q.SourceSlot < inventory.EquipmentSlotEnd {
				return false
			}
			// Port-only (forge.go, issue #1980): a bound forged item
			// cannot be sold to a merchant, from bag or COS bag alike.
			if item.ForgeBound {
				refusal = wire.ErrCodeCannotDealAtShop
				return false
			}
			// Port-only, not native (#3906): a Magic Cube that still holds
			// elixirs refuses the merchant (UIIT_STT_MAGIC_CUBE_STORE_SELL_
			// ERROR / 01:8E). Empty cubes sell like any other mall item.
			// Off (MagicCube false) never sees a cube row in a native bag.
			if rt.MagicCube && wire.IsMagicCube(item.TypeFlags) && item.Data > 0 {
				refusal = wire.ErrCodeMagicCubeStoreSell
				return false
			}
			// Port-only, not native (halloween.go): the seal leaves the
			// merchant open. A sealed event helmet may be sold; the sale
			// destroys it (the bag row drops) and the item classes a
			// helmet row carries keep it out of the buyback bench
			// (commerceNoBuyback), so it never reaches another player.
			ref, found := rt.deps.ItemReferences().ItemRefByCodename(item.Codename)
			if !found || ref == nil || ref.RefObjID != item.RefObjID || ref.TypeFlags() != item.TypeFlags {
				return false
			}
			if !commerceItemSaleAdmitted(ref, item) && !spentAdditions[item.RefObjID] {
				refusal = wire.ErrCodeCannotDealAtShop
				return false
			}
			if !inventory.IsEtcStackableTypeFlags(item.TypeFlags) && q.Quantity != 1 {
				return false
			}
			if code := rt.tradeAdmission(division, c, npc, item); code != 0 {
				refusal = code
				return false
			}
			// The native special-trade tail: above the stack cap 0x1815, above the held count
			// 0x1814, both after the merchant's admission.
			if q.Quantity > rt.maxStackFor(item.TypeFlags, item.Codename) {
				refusal = tradeErrOverStack
				return false
			}
			if q.Quantity > item.Quantity {
				refusal = wire.ErrCodeInputFewerThanRemain
				return false
			}
			if q.Quantity == 0 {
				return false
			}
			price, restore, priced := commerce.SalePrices(ref, item.MagicOptions, rt.Commerce.Magic, rt.commerceTax(division, npc, c))
			if !priced || price > math.MaxInt64/uint64(q.Quantity) || restore > math.MaxInt64/uint64(q.Quantity) {
				return false
			}
			// Port-only, not native (#3308): what the starter kit hands
			// out free carries no merchant value while its switch is on
			// (enterworld.FreeGrantItem owns the list). The sale still
			// succeeds and clears the bag, and the buyback restore
			// price is untouched.
			if enterworld.FreeGrantItem(item.Codename) || spentAdditions[item.RefObjID] {
				price = 0
			}
			credit := price * uint64(q.Quantity)
			if inventory.IsTradeGoods(item.TypeFlags) {
				part := item
				part.Quantity = q.Quantity
				var profit int64
				// One snapshot of the live tunables prices the sale and splits it.
				settings := tunables.Current()
				credit, profit, collected, priced = rt.tradeSaleValue(division, c, npc, part, settings)
				if !priced {
					return false
				}
				honorHot = rt.saleRouteHot(npc, part, rt.Now())
				payouts = rt.tradeRewards(division, c, roster, commerce.TradeRewardInput{Credit: int64(credit), Profit: profit},
					settings)
				for _, payout := range payouts {
					if payout.Gold < 0 || uint64(payout.Gold) > math.MaxInt64-goldOf(payout.character) {
						return false
					}
				}
				tradeArrival = enterworld.DressedJob(c) == domain.JobTrader
				// Port-only (SRO_JOB_WAR): a sale of the run's goods tells
				// the event its stars; ordinary goods tell it nothing.
				jobWarSold = rt.jobWarSaleInDoor(npc, item.TradeOwner, item.Codename, item.TypeFlags, q.Quantity)
				if profit > 0 {
					weeklyCredit = credit
					// D7 (jobwar_goods.go): marked goods never score job honor.
					if !jobWarMarked(item.TradeOwner) {
						honorProfit, honorJob = profit, enterworld.DressedJob(c)
					}
					// The reference server routes the same ten-percent contribution to the
					// shard's hunter pool for traders or thief pool for thieves.
					if !settledPool.Credit(c.Job.Type, int64(float64(credit)*0.1)) {
						return false
					}
				}
				credit = uint64(payouts[0].Gold)
			}
			if !inventory.IsTradeGoods(item.TypeFlags) {
				// Port-only (#3307): an ordinary merchant sale's item
				// evidence for the per-item hourly buckets, noted
				// after the commit. Trade-goods sales pay out under
				// their own doors, not npc_sale, and keep theirs.
				soldItem, soldCount, soldGold = item.Codename, int(q.Quantity), int64(credit)
			}
			if credit > math.MaxInt64-balance {
				return false
			}
			if _, fault := inv.DropQuantity(q.SourceSlot, q.Quantity); fault != nil {
				refusal = commerceFailureCode(fault)
				return false
			}
			if !commerceNoBuyback(item.TypeFlags, item.Codename) {
				var retained bool
				buyback, nextID, retained = retainSale(c, npc.RefObjID, item, q.Quantity, restore*uint64(q.Quantity))
				if !retained {
					return false
				}
			}
			balance += credit
			response = wire.NewWriter(10).U8(1).U8(9).U8(q.SourceSlot).U16(q.Quantity).U32(q.NpcGID).U8(uint8(len(buyback) - 1)).Payload()
		default:
			return false
		}
		frames := []wire.Frame{}
		broadcasts := []wire.Frame{}
		if q.MovementType == wire.MoveTypeShopBuy {
			frame, e := rt.shopInventory(inv.Items(), before, q)
			if e != nil {
				return false
			}
			reference := rt.commerceReferences(inv.Items(), before)
			frames = append(frames, reference, frame)
			broadcasts = append(broadcasts, reference)
		}
		if isCOS {
			response = append(wire.NewWriter(6).U8(1).U8(nativeType).U32(q.CosGID).Payload(), response[2:]...)
		}
		frames = append(frames, wire.Frame{Opcode: wire.OpItemMoveResponse, Payload: response}, wire.Frame{Opcode: wire.OpPointsUpdate, Payload: wire.GoldRefresh{Balance: balance}.Encode()})
		if honorCost > 0 && rt.HonorWallet == nil {
			// Native Academy honor: the debit rides this door with the
			// goods. It sits before the record settles (a refused door
			// must leave the record untouched), so a camp row that
			// cannot cover the cost refuses the purchase here instead
			// of handing the goods out unpaid.
			remaining, members, ok := rt.spendHonorPointsInDoor(division, c, uint32(honorCost))
			if !ok {
				refusal = wire.ErrCodeNotEnoughHonor
				return false
			}
			honorRemaining, honorMembers, honorDebited = remaining, members, true
		}
		if isCOS {
			container.Rows = rowsFromInvItems(inv.Items())
		} else {
			c.MissionInventory = rowsFromInvItems(inv.Items())
		}
		setGold(c, balance)
		c.NasrunTokens -= int64(tokenCost)
		if honorCost > 0 && rt.HonorWallet != nil {
			// Port-only (SRO_ACTIVITY_HONOR): the debit rides this door with the
			// goods. The balance was checked above against the live record,
			// so it cannot come up short here.
			if !rt.HonorWallet.SpendInDoor(c, honorCost, honorSpendRef(npc.RefObjID, q)) {
				log.Errorf("commerce: honor debit of %d refused after its check for %s", honorCost, c.Name)
			}
		}
		c.Buyback, c.BuybackNext = buyback, nextID
		if q.MovementType == wire.MoveTypeShopSell {
			frames = append(frames, rt.buybackFrame(c, q.NpcGID, npc.RefObjID, 0, nil, ""))
		}
		var recipients []RecipientFrames
		for _, payout := range payouts {
			if payout.character.ID != c.ID {
				setGold(payout.character, goldOf(payout.character)+uint64(payout.Gold))
			}
			experience, _ := rt.addJobExperience(division, payout.character, payout.Experience)
			if payout.character.ID == c.ID {
				frames = append(frames, experience...)
			} else {
				private := append([]wire.Frame{goldFrame(payout.character)}, experience...)
				recipients = append(recipients, RecipientFrames{CharacterID: payout.character.ID, Frames: private})
			}
		}
		if weeklyCredit > 0 && c.Job.Type == domain.JobTrader {
			c.Job.WeeklyReward = commerce.AddWeeklyTradeReward(c.Job.WeeklyReward, int32(float64(weeklyCredit)*0.1))
		}
		*pool = settledPool
		result = OpResult{Frames: frames, Broadcast: broadcasts, Recipients: recipients}
		return true
	})
	if !committed {
		return failureResult(refusal)
	}
	if soldItem != "" {
		rt.noteItemSale(c.ID, soldItem, soldCount, soldGold)
	}
	if boughtGoods {
		rt.openHonorRun(snapshot)
	}
	if honorProfit > 0 {
		rt.scoreTradeSale(snapshot, honorJob, honorProfit, honorHot, rt.Now())
	}
	if tradeArrival {
		// Port-only, not native (#3530): the caravan arrived; its
		// escorts' held damage pays out.
		rt.payHonorEscorts(snapshot, honorHot, rt.Now())
	}
	if jobWarSold.runID != "" {
		result.Frames = append(result.Frames, rt.postJobWarSale(snapshot, jobWarSold)...)
	}
	if honorCost > 0 {
		if rt.HonorWallet != nil {
			after := rt.characterSnapshot(division, c)
			result.Frames = append(result.Frames, wire.PrivateLineFrame(honor.NoticeSender, honor.SpendNotice(honorCost, int64(rt.HonorWallet.Balance(after)))))
		} else if honorDebited && rt.NotifyHonorPointsSpent != nil {
			rt.NotifyHonorPointsSpent(division, snapshot, honorRemaining, honorMembers)
		}
	}
	if guildPointCost > 0 {
		result = rt.spendGuildPoints(division, snapshot, uint32(guildPointCost), result)
	}
	if tokenCost > 0 {
		// Port-only (SRO_NASRUN_UNIQUE_DROPS): the spend is told as 3a tells an award,
		// and the shop is sent again so the client's balance follows.
		after := rt.characterSnapshot(division, c)
		result.Frames = append(result.Frames, sookBanner(fmt.Sprintf(nasrunTokenSpentNotice, tokenCost, after.NasrunTokens)),
			rt.shopCatalog(division, c, q.NpcGID))
	}
	rt.collectFortressTax(division, npc, collected)
	return result
}

/*
================
offerUnitPrice

Gold prices carry the town tax; guild-point, honor and token prices are
the authored points.
================
*/
func offerUnitPrice(o commerce.Offer, tax commerce.Tax) (uint64, bool) {
	if o.Currency == commerce.PaymentHonor || o.Currency == commerce.PaymentGuildPoint || o.Currency == commerce.PaymentNasrunToken {
		return o.Price, o.Price > 0
	}
	return commerce.AdjustPrice(o.Price, tax, true)
}

/*
================
honorPoints

Returns the character's usable Training Camp honor points via the runtime's
HonorPoints hook (natively the Training Camp member record's
[member+0x34]+0x54), or 0 when unconfigured.
================
*/
func (rt *Runtime) honorPoints(division string, c *enterworld.Character) uint64 {
	if rt == nil || rt.HonorPoints == nil || c == nil {
		return 0
	}
	return uint64(rt.HonorPoints(division, c))
}

/*
================
honorSpendRef

The ledger reference of an Activity Honor purchase: the NPC, the shelf
slot and the quantity.
================
*/
func honorSpendRef(npcRefID uint32, q wire.ItemMoveRequest) string {
	return fmt.Sprintf("npc%d/tab%d/slot%d/x%d", npcRefID, q.ShopTab, q.ShopSlot, q.Quantity)
}

/*
================
spendHonorPointsInDoor

Debits cost Training Camp honor points inside the caller's purchase
door via the runtime's SpendHonorPointsInDoor hook, so the payment
and the goods commit together or not at all. False refuses the
purchase: no hook wired (the native source always wires one) or a
camp row that cannot cover the cost.
================
*/
func (rt *Runtime) spendHonorPointsInDoor(division string, c *enterworld.Character, cost uint32) (uint32, []domain.TrainingCampMemberRecord, bool) {
	if rt == nil || rt.SpendHonorPointsInDoor == nil || c == nil || cost == 0 {
		return 0, nil, false
	}
	return rt.SpendHonorPointsInDoor(division, c, cost)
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
