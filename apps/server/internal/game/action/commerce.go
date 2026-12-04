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
	committed := rt.deps.SettleTrade(roster.members, label, s.settle)
	if !committed {
		return failureResult(s.refusal)
	}
	result = s.result
	if s.soldItem != "" {
		rt.noteItemSale(c.ID, s.soldItem, s.soldCount, s.soldGold)
	}
	if s.boughtGoods {
		rt.openHonorRun(snapshot)
	}
	if s.honorProfit > 0 {
		rt.scoreTradeSale(snapshot, s.honorJob, s.honorProfit, s.honorHot, rt.Now())
	}
	if s.tradeArrival {
		// Port-only, not native (#3530): the caravan arrived; its
		// escorts' held damage pays out.
		rt.payHonorEscorts(snapshot, s.honorHot, rt.Now())
	}
	if s.jobWarSold.runID != "" {
		result.Frames = append(result.Frames, rt.postJobWarSale(snapshot, s.jobWarSold)...)
	}
	if s.honorCost > 0 {
		if rt.HonorWallet != nil {
			after := rt.characterSnapshot(division, c)
			result.Frames = append(result.Frames, wire.PrivateLineFrame(honor.NoticeSender, honor.SpendNotice(s.honorCost, int64(rt.HonorWallet.Balance(after)))))
		} else if s.honorDebited && rt.NotifyHonorPointsSpent != nil {
			rt.NotifyHonorPointsSpent(division, snapshot, s.honorRemaining, s.honorMembers)
		}
	}
	if s.guildPointCost > 0 {
		result = rt.spendGuildPoints(division, snapshot, uint32(s.guildPointCost), result)
	}
	if s.tokenCost > 0 {
		// Port-only (SRO_NASRUN_UNIQUE_DROPS): the spend is told as 3a tells an award,
		// and the shop is sent again so the client's balance follows.
		after := rt.characterSnapshot(division, c)
		result.Frames = append(result.Frames, sookBanner(fmt.Sprintf(nasrunTokenSpentNotice, s.tokenCost, after.NasrunTokens)),
			rt.shopCatalog(division, c, q.NpcGID))
	}
	rt.collectFortressTax(division, npc, s.collected)
	return result
}

/*
================
commerceSettlement

One merchant trade inside its settlement door (deps.SettleTrade): the
request and the character it trades for, the admission reads taken
before the door, the door's working inventory and balance, and the
outcome the caller reads back after the commit - the refusal code, the
response payload, the sold item's evidence, and the honor and job-war
results. applyCommerce owns the reads before the door and the notices
after it; settle and its buy/sell helpers own the door itself.
================
*/
type commerceSettlement struct {
	rt       *Runtime
	division string
	c        *enterworld.Character
	q        wire.ItemMoveRequest
	npc      simulation.NpcDef
	isCOS    bool
	// nativeType is the movement type as requested, before the COS
	// shop types were folded onto the plain shop types.
	nativeType     uint8
	roster         tradeRoster
	spentAdditions map[uint32]bool

	// Admission reads taken before the door; the honor balance is
	// refreshed behind it when the port-only wallet keeps it.
	availableHonor       uint64
	isGuildMaster        bool
	availableGuildPoints uint64

	// The door's working state.
	inv         *inventory.Inventory
	before      []inventory.Item
	container   *domain.COSContainer
	balance     uint64
	buyback     []domain.BuybackEntry
	buybackNext uint32
	settledPool domain.TradeRewardPool

	// The door's outcome, read by the caller after the commit.
	result OpResult
	// refusal names the native cause of an uncommitted trade.
	refusal uint8
	// response is the movement answer's payload.
	response []byte
	// collected is the fortress tax this trade paid (the taxed price
	// minus the untaxed one): the purchase charge or the trade goods
	// sale. An ordinary item sale collects nothing; no sale path in the
	// original accrues fortress tax.
	collected      int64
	guildPointCost uint64
	honorCost      uint64
	// tokenCost is the Devil's Spirit tokens a token offer spends
	// (port-only, SRO_NASRUN_UNIQUE_DROPS; commerce/nasrungoods.go). The balance is the
	// buyer's own record, so it is spent inside the door, with the goods.
	tokenCost uint64
	// credit is the gold the sale in flight pays the seller.
	credit       uint64
	payouts      []tradePayout
	weeklyCredit uint64
	// The ordinary sale's item evidence (noteItemSale after the
	// commit): the sold item, how many, the gold credited.
	soldItem  string
	soldCount int
	soldGold  int64
	// Job honor (jobhonor.go): a sale's profit and suited job, scored
	// after the commit; a goods purchase opens a new run.
	honorProfit int64
	honorJob    uint8
	// Whether the sale travels the hour's hot route (hotroute.go).
	honorHot    bool
	boughtGoods bool
	// A dressed trader's trade-goods sale is its caravan's arrival,
	// profitable or not (the honor escorts' payout).
	tradeArrival bool
	// Port-only, not native (SRO_JOB_WAR, jobwar_goods.go): a Thief Town
	// sale of marked goods, told to the event after the commit.
	jobWarSold jobWarSale
	// The native honor debit's outcome, captured inside the door for the
	// post-commit camp notice; the debit itself rides the door.
	honorDebited   bool
	honorRemaining uint32
	honorMembers   []domain.TrainingCampMemberRecord
}

/*
================
settle

The settlement door's body: open the traded bag, run the buy or the
sale, then settle the record - the response frames, the honor debit,
the bag write-back and the party payouts. Returning false leaves the
record untouched; the caller answers with the refusal the trade set.
================
*/
func (s *commerceSettlement) settle(pool *domain.TradeRewardPool) bool {
	rt, c, q := s.rt, s.c, s.q
	if c.DeletePending {
		return false
	}
	s.before = invItemsFromBag(c)
	s.inv = inventory.New(s.before, inventory.BagEnd(c))
	if s.isCOS {
		var valid bool
		s.container, s.inv, valid = rt.ownedCOSContainer(c, q.CosGID)
		if !valid {
			return false
		}
		s.before = s.inv.Items()
	}
	s.balance = goldOf(c)
	s.collected = 0
	s.guildPointCost = 0
	s.honorCost = 0
	s.tokenCost = 0
	s.jobWarSold = jobWarSale{}
	if rt.HonorWallet != nil {
		// Port-only (SRO_ACTIVITY_HONOR): the live balance, read behind the
		// door that will debit it.
		s.availableHonor = rt.HonorWallet.Balance(c)
	}
	s.settledPool = *pool
	s.buyback, s.buybackNext = c.Buyback, c.BuybackNext
	switch q.MovementType {
	case wire.MoveTypeShopBuy:
		if !s.buy() {
			return false
		}
	case wire.MoveTypeShopSell:
		if !s.sell() {
			return false
		}
	default:
		return false
	}
	frames := []wire.Frame{}
	broadcasts := []wire.Frame{}
	if q.MovementType == wire.MoveTypeShopBuy {
		frame, e := rt.shopInventory(s.inv.Items(), s.before, q)
		if e != nil {
			return false
		}
		reference := rt.commerceReferences(s.inv.Items(), s.before)
		frames = append(frames, reference, frame)
		broadcasts = append(broadcasts, rt.publicCommerceReferences(s.inv.Items(), s.before)...)
	}
	if s.isCOS {
		s.response = append(wire.NewWriter(6).U8(1).U8(s.nativeType).U32(q.CosGID).Payload(), s.response[2:]...)
	}
	frames = append(frames, wire.Frame{Opcode: wire.OpItemMoveResponse, Payload: s.response}, wire.Frame{Opcode: wire.OpPointsUpdate, Payload: wire.GoldRefresh{Balance: s.balance}.Encode()})
	if s.honorCost > 0 && rt.HonorWallet == nil {
		// Native Academy honor: the debit rides this door with the
		// goods. It sits before the record settles (a refused door
		// must leave the record untouched), so a camp row that
		// cannot cover the cost refuses the purchase here instead
		// of handing the goods out unpaid.
		remaining, members, ok := rt.spendHonorPointsInDoor(s.division, c, uint32(s.honorCost))
		if !ok {
			s.refusal = wire.ErrCodeNotEnoughHonor
			return false
		}
		s.honorRemaining, s.honorMembers, s.honorDebited = remaining, members, true
	}
	if s.isCOS {
		s.container.Rows = rowsFromInvItems(s.inv.Items())
	} else {
		c.MissionInventory = rowsFromInvItems(s.inv.Items())
	}
	setGold(c, s.balance)
	c.NasrunTokens -= int64(s.tokenCost)
	if s.honorCost > 0 && rt.HonorWallet != nil {
		// Port-only (SRO_ACTIVITY_HONOR): the debit rides this door with the
		// goods. The balance was checked above against the live record,
		// so it cannot come up short here.
		if !rt.HonorWallet.SpendInDoor(c, s.honorCost, honorSpendRef(s.npc.RefObjID, q)) {
			log.Errorf("commerce: honor debit of %d refused after its check for %s", s.honorCost, c.Name)
		}
	}
	c.Buyback, c.BuybackNext = s.buyback, s.buybackNext
	if q.MovementType == wire.MoveTypeShopSell {
		frames = append(frames, rt.buybackFrame(c, q.NpcGID, s.npc.RefObjID, 0, nil, ""))
	}
	var recipients []RecipientFrames
	for _, payout := range s.payouts {
		if payout.character.ID != c.ID {
			setGold(payout.character, goldOf(payout.character)+uint64(payout.Gold))
		}
		experience, _ := rt.addJobExperience(s.division, payout.character, payout.Experience)
		if payout.character.ID == c.ID {
			frames = append(frames, experience...)
		} else {
			private := append([]wire.Frame{goldFrame(payout.character)}, experience...)
			recipients = append(recipients, RecipientFrames{CharacterID: payout.character.ID, Frames: private})
		}
	}
	if s.weeklyCredit > 0 && c.Job.Type == domain.JobTrader {
		c.Job.WeeklyReward = commerce.AddWeeklyTradeReward(c.Job.WeeklyReward, int32(float64(s.weeklyCredit)*0.1))
	}
	*pool = s.settledPool
	s.result = OpResult{Frames: frames, Broadcast: broadcasts, Recipients: recipients}
	return true
}

/*
================
buy

The purchase inside the door: price the named offer in its currency,
place its contents, and answer with the granted slots. A refused buy
sets the refusal that names its cause.
================
*/
func (s *commerceSettlement) buy() bool {
	rt, q := s.rt, s.q
	var offer *commerce.Offer
	rt.eachShopOffer(s.npc, func(tab uint8, o commerce.Offer) {
		if tab == q.ShopTab && o.Slot == q.ShopSlot {
			copy := o
			offer = &copy
		}
	})
	if offer == nil || q.Quantity == 0 {
		return false
	}
	unit, valid := offerUnitPrice(*offer, rt.commerceTax(s.division, s.npc, s.c))
	if !valid || unit > math.MaxInt64/uint64(q.Quantity) {
		return false
	}
	cost := unit * uint64(q.Quantity)
	if offer.Currency == 0 || offer.Currency == commerce.PaymentGold {
		s.collected = int64(cost) - int64(offer.Price*uint64(q.Quantity))
	}
	switch offer.Currency {
	case commerce.PaymentHonor:
		if cost > math.MaxUint32 || cost > s.availableHonor {
			s.refusal = wire.ErrCodeNotEnoughHonor
			return false
		}
		s.honorCost = cost
		// Paid in honor: the gold balance is untouched.
		cost = 0
	case commerce.PaymentGuildPoint:
		if !s.isGuildMaster {
			s.refusal = wire.ErrCodeGuildShopNotMaster
			return false
		}
		if cost > math.MaxUint32 || cost > s.availableGuildPoints {
			s.refusal = wire.ErrCodeNotEnoughGuildPoints
			return false
		}
		s.guildPointCost = cost
		cost = 0
	case commerce.PaymentNasrunToken:
		// Port-only, not native: no v1.150 refusal names tokens, so
		// a short balance is the native silent refusal. The browser
		// client shows the balance and never sends such a buy.
		if s.c.NasrunTokens < 0 || cost > uint64(s.c.NasrunTokens) {
			return false
		}
		s.tokenCost = cost
		cost = 0
	default:
		if cost > s.balance {
			s.refusal = wire.ErrCodeNotEnoughGold
			return false
		}
		// Port-only: the arena coin row, after gold (arenastore.go).
		if code := arenaCoinAdmission(s.inv, *offer, q.Quantity, s.isCOS); code != 0 {
			s.refusal = code
			return false
		}
		if !s.chargeOfferPointPrices(*offer) {
			return false
		}
	}
	contents := append([]commerce.Content(nil), offer.Contents...)
	if len(contents) == 0 {
		contents = []commerce.Content{{Ref: offer.Ref, Stack: offer.Stack}}
	}
	for index := range contents {
		if !s.seedBoughtContent(&contents[index]) {
			return false
		}
	}
	capacity := uint16(inventory.BagEnd(s.c) - inventory.EquipmentSlotEnd)
	if s.container != nil {
		capacity = uint16(s.container.Capacity)
	}
	dest, grantErr := commerce.GrantPackage(s.inv, contents, q.Quantity, capacity, commerce.GrantMarks{NowUnix: rt.Now().Unix()})
	if grantErr != nil {
		s.refusal = commerceFailureCode(grantErr)
		return false
	}
	// The coins leave once the goods have their slots (arenastore.go).
	if !spendArenaCoins(s.inv, *offer, q.Quantity) {
		return false
	}
	s.balance -= cost
	w := wire.NewWriter(7 + len(dest)).U8(1).U8(8).U8(q.ShopTab).U8(q.ShopSlot).U8(uint8(len(dest)))
	for _, slot := range dest {
		w.U8(slot)
	}
	s.response = w.U16(q.Quantity).Payload()
	return true
}

/*
================
chargeOfferPointPrices

A gold offer's extra point prices - the Academy honor price and the
guild-point price riding a gold row: each is charged beside the gold,
and a short balance refuses with its own code.
================
*/
func (s *commerceSettlement) chargeOfferPointPrices(offer commerce.Offer) bool {
	quantity := uint64(s.q.Quantity)
	if offer.HonorPrice > 0 {
		if offer.HonorPrice > math.MaxUint32/quantity {
			return false
		}
		s.honorCost = offer.HonorPrice * quantity
		if s.honorCost > s.availableHonor {
			s.refusal = wire.ErrCodeNotEnoughHonor
			return false
		}
	}
	if offer.GuildPointPrice > 0 {
		if !s.isGuildMaster {
			s.refusal = wire.ErrCodeGuildShopNotMaster
			return false
		}
		if offer.GuildPointPrice > math.MaxUint32/quantity {
			return false
		}
		s.guildPointCost = offer.GuildPointPrice * quantity
		if s.guildPointCost > s.availableGuildPoints {
			s.refusal = wire.ErrCodeNotEnoughGuildPoints
			return false
		}
	}
	return true
}

/*
================
seedBoughtContent

Seeds one bought package row before GrantPackage places it, on a
private template. INFERENCE from the native item owner checks: seed
purchased goods with the buyer's original job alias, including when
another holder later picks them up. Natively a suited trader with a
transport out buys.
================
*/
func (s *commerceSettlement) seedBoughtContent(content *commerce.Content) bool {
	if content.Ref == nil || !inventory.IsTradeGoods(content.Ref.TypeFlags()) {
		return true
	}
	content.TradeOwner = s.c.Job.Alias
	if code := s.rt.tradePurchaseAdmission(s.division, s.c, s.npc); code != 0 {
		s.refusal = code
		return false
	}
	s.boughtGoods = true
	if !s.rt.buysIntoTransport(s.c, s.q.CosGID, s.isCOS) {
		s.refusal = tradeErrOnlyTrader
		return false
	}
	return true
}

/*
================
sell

The sale inside the door: admit the named bag row, price it, drop it,
bench it on the buyback shelf, and answer with the sale word. Trade
goods settle through their own tail (sellTradeGoods).
================
*/
func (s *commerceSettlement) sell() bool {
	rt, q := s.rt, s.q
	item, found := s.inv.At(q.SourceSlot)
	if !found || !s.isCOS && q.SourceSlot < inventory.EquipmentSlotEnd {
		return false
	}
	// Port-only (forge.go, issue #1980): a bound forged item
	// cannot be sold to a merchant, from bag or COS bag alike.
	if item.ForgeBound {
		s.refusal = wire.ErrCodeCannotDealAtShop
		return false
	}
	// Port-only, not native (#3906): a Magic Cube that still holds
	// elixirs refuses the merchant (UIIT_STT_MAGIC_CUBE_STORE_SELL_
	// ERROR / 01:8E). Empty cubes sell like any other mall item.
	// Off (MagicCube false) never sees a cube row in a native bag.
	if rt.MagicCube && wire.IsMagicCube(item.TypeFlags) && item.Data > 0 {
		s.refusal = wire.ErrCodeMagicCubeStoreSell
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
	if !commerceItemSaleAdmitted(ref, item) && !s.spentAdditions[item.RefObjID] {
		s.refusal = wire.ErrCodeCannotDealAtShop
		return false
	}
	if !inventory.IsEtcStackableTypeFlags(item.TypeFlags) && q.Quantity != 1 {
		return false
	}
	if code := rt.tradeAdmission(s.division, s.c, s.npc, item); code != 0 {
		s.refusal = code
		return false
	}
	// The native special-trade tail: above the stack cap 0x1815, above the held count
	// 0x1814, both after the merchant's admission.
	if q.Quantity > rt.maxStackFor(item.TypeFlags, item.Codename) {
		s.refusal = tradeErrOverStack
		return false
	}
	if q.Quantity > item.Quantity {
		s.refusal = wire.ErrCodeInputFewerThanRemain
		return false
	}
	if q.Quantity == 0 {
		return false
	}
	price, restore, priced := commerce.SalePrices(ref, item.MagicOptions, rt.Commerce.Magic, rt.commerceTax(s.division, s.npc, s.c))
	if !priced || price > math.MaxInt64/uint64(q.Quantity) || restore > math.MaxInt64/uint64(q.Quantity) {
		return false
	}
	// Port-only, not native (#3308): what the starter kit hands
	// out free carries no merchant value while its switch is on
	// (enterworld.FreeGrantItem owns the list). The sale still
	// succeeds and clears the bag, and the buyback restore
	// price is untouched.
	if enterworld.FreeGrantItem(item.Codename) || s.spentAdditions[item.RefObjID] {
		price = 0
	}
	s.credit = price * uint64(q.Quantity)
	if inventory.IsTradeGoods(item.TypeFlags) {
		if !s.sellTradeGoods(item) {
			return false
		}
	}
	if !inventory.IsTradeGoods(item.TypeFlags) {
		// Port-only (#3307): an ordinary merchant sale's item
		// evidence for the per-item hourly buckets, noted
		// after the commit. Trade-goods sales pay out under
		// their own doors, not npc_sale, and keep theirs.
		s.soldItem, s.soldCount, s.soldGold = item.Codename, int(q.Quantity), int64(s.credit)
	}
	if s.credit > math.MaxInt64-s.balance {
		return false
	}
	if _, fault := s.inv.DropQuantity(q.SourceSlot, q.Quantity); fault != nil {
		s.refusal = commerceFailureCode(fault)
		return false
	}
	if !commerceNoBuyback(item.TypeFlags, item.Codename) {
		var retained bool
		s.buyback, s.buybackNext, retained = retainSale(s.c, s.npc.RefObjID, item, q.Quantity, restore*uint64(q.Quantity))
		if !retained {
			return false
		}
	}
	s.balance += s.credit
	s.response = wire.NewWriter(10).U8(1).U8(9).U8(q.SourceSlot).U16(q.Quantity).U32(q.NpcGID).U8(uint8(len(s.buyback) - 1)).Payload()
	return true
}

/*
================
sellTradeGoods

The trade-goods tail of a sale: the run's price and profit
(tradeSaleValue), the party's shares (tradeRewards), the job-war word
and the ten-percent pool credit. The seller's credit becomes their own
share of the payout.
================
*/
func (s *commerceSettlement) sellTradeGoods(item inventory.Item) bool {
	rt := s.rt
	part := item
	part.Quantity = s.q.Quantity
	var profit int64
	var priced bool
	// One snapshot of the live tunables prices the sale and splits it.
	settings := tunables.Current()
	s.credit, profit, s.collected, priced = rt.tradeSaleValue(s.division, s.c, s.npc, part, settings)
	if !priced {
		return false
	}
	s.honorHot = rt.saleRouteHot(s.npc, part, rt.Now())
	s.payouts = rt.tradeRewards(s.division, s.c, s.roster, commerce.TradeRewardInput{Credit: int64(s.credit), Profit: profit},
		settings)
	for _, payout := range s.payouts {
		if payout.Gold < 0 || uint64(payout.Gold) > math.MaxInt64-goldOf(payout.character) {
			return false
		}
	}
	s.tradeArrival = enterworld.DressedJob(s.c) == domain.JobTrader
	// Port-only (SRO_JOB_WAR): a sale of the run's goods tells
	// the event its stars; ordinary goods tell it nothing.
	s.jobWarSold = rt.jobWarSaleInDoor(s.npc, item.TradeOwner, item.Codename, item.TypeFlags, s.q.Quantity)
	if profit > 0 {
		s.weeklyCredit = s.credit
		// D7 (jobwar_goods.go): marked goods never score job honor.
		if !jobWarMarked(item.TradeOwner) {
			s.honorProfit, s.honorJob = profit, enterworld.DressedJob(s.c)
		}
		// The reference server routes the same ten-percent contribution to the
		// shard's hunter pool for traders or thief pool for thieves.
		if !s.settledPool.Credit(s.c.Job.Type, int64(float64(s.credit)*0.1)) {
			return false
		}
	}
	s.credit = uint64(s.payouts[0].Gold)
	return true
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
