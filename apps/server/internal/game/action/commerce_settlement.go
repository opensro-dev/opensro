/*
===========================================================================

commerce_settlement.go - one merchant trade inside its settlement door

The door body applyCommerce (commerce.go) hands to deps.SettleTrade:
the working inventory and balance, the buy and the sale, and the
outcome the caller reads back after the commit. Split out of
commerce.go on its own responsibility boundary (the source-size gate).

===========================================================================
*/
package action

import (
	"math"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
)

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
	disposed inventory.Item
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
	delivery    domain.DeliveryResult
	// deliveryRoom is read before the door (delivery.go).
	deliveryRoom uint64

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
	honorSource    string
	honorItem      string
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
	honorOwner  string
	sellerEXP   int64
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
	// Port-only, custom (SRO_SERVER_MISSIONS, tradedelivery_observer.go):
	// the sale's intercity delivery, told to the observer at the end of
	// the door.
	delivered domain.TradeDeliveryGoods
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
	s.jobWarSold = jobWarSale{}
	s.delivered = domain.TradeDeliveryGoods{}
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
			if s.rt.ObserveHonor != nil {
				s.rt.ObserveHonor("npc-short", s.honorItem, 1)
			}
			s.refusal = wire.ErrCodeNotEnoughHonor
			return false
		}
		s.honorRemaining, s.honorMembers, s.honorDebited = remaining, members, true
	}
	if s.honorCost > 0 && rt.HonorWallet != nil && !rt.HonorWallet.SpendInDoor(c, s.honorCost, s.honorSource, honorSpendRef(s.npc.RefObjID, q)+"/item/"+s.honorItem) {
		if s.rt.ObserveHonor != nil {
			s.rt.ObserveHonor("npc-short", s.honorItem, 1)
		}
		s.refusal = wire.ErrCodeNotEnoughHonor
		return false
	}
	if !s.commitDeliveryHonor() {
		return false
	}
	if s.isCOS {
		s.container.Rows = rowsFromInvItems(s.inv.Items())
	} else {
		rows := rowsFromInvItems(s.inv.Items())
		if s.honorCost > 0 {
			rt.issueGachaCards(c, c.MissionInventory, rows, "honor-npc")
		}
		c.MissionInventory = rows
	}
	setGold(c, s.balance)
	c.Buyback, c.BuybackNext = s.buyback, s.buybackNext
	if q.MovementType == wire.MoveTypeShopSell {
		frames = append(frames, rt.buybackFrame(c, q.NpcGID, s.npc.RefObjID, 0, nil, ""))
	}
	var recipients []RecipientFrames
	for _, payout := range s.payouts {
		if payout.character.ID != c.ID {
			setGold(payout.character, goldOf(payout.character)+uint64(payout.Gold))
		}
		experience, credited := rt.addJobExperience(s.division, payout.character, payout.Experience)
		if payout.character.ID == c.ID {
			if credited {
				s.sellerEXP = payout.Experience
			}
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
	s.observeTradeDelivery()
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
	s.honorSource = honorSpendSource(*offer)
	if offer.Ref != nil {
		s.honorItem = offer.Ref.Codename
	}
	unit, valid := offerUnitPrice(*offer, rt.offerTax(*offer, rt.commerceTax(s.division, s.npc, s.c)))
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
			if s.rt.ObserveHonor != nil {
				s.rt.ObserveHonor("npc-short", s.honorItem, 1)
			}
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
	dest, grantErr := commerce.GrantPackage(s.inv, contents, q.Quantity, capacity, commerce.GrantMarks{CharacterBound: offer.CharacterBound, RewardSale: offer.CharacterBound && s.honorCost > 0, NowUnix: rt.Now().Unix()})
	if grantErr != nil {
		s.refusal = commerceFailureCode(grantErr)
		return false
	}
	// The coins leave once the goods have their slots (arenastore.go).
	if !spendArenaCoins(s.inv, *offer, q.Quantity) {
		return false
	}
	s.balance -= cost
	if s.boughtGoods && len(contents) == 1 {
		s.recordCargo(contents[0], cost)
	}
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
		// The skin change scroll's honor rises with its buyer's changes
		// (skinchange_rules.go); every other offer pays its price.
		honorPrice := skinScrollHonorPrice(s.c, offer)
		if honorPrice > math.MaxUint32/quantity {
			return false
		}
		s.honorCost = honorPrice * quantity
		if s.honorCost > s.availableHonor {
			if s.rt.ObserveHonor != nil {
				s.rt.ObserveHonor("npc-short", s.honorItem, 1)
			}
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
	// cannot be sold to a merchant, from bag or COS bag alike. A
	// sealed Devil's Spirit is the exception: it sells for 0, so the
	// seal guards nothing at the merchant (commerceItemSaleAdmitted).
	if item.ForgeBound && !nasrun.IsSpirit(item.TypeFlags) {
		s.refusal = wire.ErrCodeCannotDealAtShop
		return false
	}
	// Port-only, custom (wave 1): an earned character-bound copy is
	// not sold for gold either, so earned goods never turn into gold.
	if item.CharacterBound || q.Disposal != 0 {
		s.refusal = wire.ErrCodeCannotDealAtShop
		return s.dispose(item)
	}
	// Port-only, later-native (v1.696; #4797): a Fellow scroll that still
	// wears gear or holds stored skill EXP refuses the merchant, as a Magic
	// Cube holding elixirs does, so a sale never destroys what it carries.
	if fellowCarriesLoad(item.Summon) {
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
	price, restore, priced := rt.Commerce.SalePrices(ref, item.MagicOptions, rt.commerceTax(s.division, s.npc, s.c))
	if !priced || price > math.MaxInt64/uint64(q.Quantity) || restore > math.MaxInt64/uint64(q.Quantity) {
		return false
	}
	// Port-only, not native (#3308): what the starter kit hands
	// out free carries no merchant value while its switch is on
	// (enterworld.FreeGrantItem owns the list). The sale still
	// succeeds and clears the bag, and the buyback restore
	// price is untouched.
	if commerceFreeSale(item, s.spentAdditions[item.RefObjID]) {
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
	s.noteTradeDelivery(item)
	if profit > 0 {
		s.weeklyCredit = s.credit
		// D7 (jobwar_goods.go): marked goods never score job honor.
		if !jobWarMarked(item.TradeOwner) {
			s.honorProfit, s.honorJob, s.honorOwner = profit, enterworld.DressedJob(s.c), item.TradeOwner
		}
		// The reference server routes the same ten-percent contribution to the
		// shard's hunter pool for traders or thief pool for thieves.
		if !s.settledPool.Credit(s.c.Job.Type, int64(float64(s.credit)*0.1)) {
			return false
		}
	}
	s.credit = uint64(s.payouts[0].Gold)
	return s.rewardDelivery(part, profit)
}
