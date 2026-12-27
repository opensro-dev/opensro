/*
===========================================================================

commerce_quotes.go - merchant quotations from the transaction price owner

Goods publish a bounded quantity table: all 47 v1.150 goods have stack caps
10 or 40. This preserves whole-quantity rounding, tax and party shares.

===========================================================================
*/
package action

import (
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
)

// A display quote is produced by the same pricing owner as the transaction.
// The browser refreshes it when opening a sale; native 706D still revalidates
// the current item and tax under the authority door. It never trusts this price.
/*
================
shopSaleQuote
================
*/
type shopSaleQuote struct {
	Disposal  string   `json:"disposal,omitempty"`
	Retire    bool     `json:"retire,omitempty"`
	CosGID    uint32   `json:"cosGid,omitempty"`
	Totals    []string `json:"totals,omitempty"`
	Prices    []string `json:"prices,omitempty"`
	Taxes     []string `json:"taxes,omitempty"`
	NoBuyback bool     `json:"noBuyback"`
	Slot      uint8    `json:"slot"`
	Ref       uint32   `json:"refObjId"`
	Quantity  uint16   `json:"quantity"`
	Price     string   `json:"price"`
}

/*
================
saleQuoteContext

What every quote of one merchant visit shares: the seller, the
merchant, the party roster, one snapshot of the live tunables
(tradesale.go) and the held storage additions that sell for 0
(#5291, expansion.go).
================
*/
type saleQuoteContext struct {
	challenge      disposalChallenge
	division       string
	character      *enterworld.Character
	npc            simulation.NpcDef
	roster         tradeRoster
	settings       *tunables.Settings
	spentAdditions map[uint32]bool
}

/*
================
shopSaleQuotes
================
*/
func (rt *Runtime) shopSaleQuotes(division string, c *enterworld.Character, npc simulation.NpcDef) []shopSaleQuote {
	quotes := []shopSaleQuote{}
	ctx := saleQuoteContext{division: division, character: c, npc: npc, roster: rt.commerceRoster(division, c),
		settings: tunables.Current(), spentAdditions: rt.unusableStorageAdditions(c)}
	rt.deps.Read(division, func() {
		for i := 1; i < len(ctx.roster.members); i++ {
			ctx.roster.members[i] = ctx.roster.members[i].Snapshot()
		}
	})
	if rt.HonorWallet != nil {
		ctx.challenge = rt.beginDisposal(simulation.WorldKey(division, c.Name), c.ID, npc.ObjectID)
	}
	for _, item := range invItemsFromBag(c) {
		if item.Slot < inventory.EquipmentSlotEnd {
			continue
		}
		if quote, ok := rt.saleQuote(&ctx, 0, item); ok {
			quotes = append(quotes, quote)
		}
	}
	if c.ActiveCOS == nil || !c.ActiveCOS.Summoned || c.ActiveCOS.Container == nil {
		return quotes
	}
	cos := c.ActiveCOS
	for _, item := range invItemsFromRowsWithin(cos.Container.Rows, int64(cos.Container.Capacity)) {
		if quote, ok := rt.saleQuote(&ctx, cos.GID, item); ok {
			quotes = append(quotes, quote)
		}
	}
	return quotes
}

/*
================
saleQuote

One carried item's quote, or false when the merchant would refuse it.
cosGID is 0 for the character's own bag.
================
*/
func (rt *Runtime) saleQuote(ctx *saleQuoteContext, cosGID uint32, item inventory.Item) (shopSaleQuote, bool) {
	ref, found := rt.deps.ItemReferences().ItemRefByCodename(item.Codename)
	if !found || ref == nil || ref.RefObjID != item.RefObjID || ref.TypeFlags() != item.TypeFlags {
		return shopSaleQuote{}, false
	}
	// The spent set is read from the seller's own bag: applyCommerce
	// settles a COS sale without it, so a COS-carried item keeps the
	// plain admission rule instead of a 0 quote the sale would refuse.
	spent := cosGID == 0 && ctx.spentAdditions[item.RefObjID]
	if item.CharacterBound || !spent && unsellableItem(ref, item) {
		if cosGID != 0 || rt.tradeAdmission(ctx.division, ctx.character, ctx.npc, item) != 0 {
			return shopSaleQuote{}, false
		}
		return ctx.challenge.quote(ref, item)
	}
	if item.ForgeBound && !nasrun.IsSpirit(item.TypeFlags) || fellowCarriesLoad(item.Summon) {
		return shopSaleQuote{}, false
	}
	if !commerceItemSaleAdmitted(ref, item) && !spent {
		return shopSaleQuote{}, false
	}
	// Port-only (#3906): a non-empty Magic Cube cannot be sold; omit
	// its quote so the client does not arm a confirm the server
	// would refuse with 01:8E.
	if rt.MagicCube && wire.IsMagicCube(item.TypeFlags) && item.Data > 0 {
		return shopSaleQuote{}, false
	}
	if rt.tradeAdmission(ctx.division, ctx.character, ctx.npc, item) != 0 {
		return shopSaleQuote{}, false
	}
	price, _, valid := rt.Commerce.SalePrices(ref, item.MagicOptions, rt.commerceTax(ctx.division, ctx.npc, ctx.character))
	if commerceFreeSale(item, spent) {
		// The quote shows the 0 the sale will pay (#3308, #5291).
		price = 0
	}
	quote := shopSaleQuote{CosGID: cosGID, NoBuyback: commerceNoBuyback(item.TypeFlags, item.Codename), Slot: item.Slot,
		Ref: item.RefObjID, Quantity: item.Quantity, Price: strconv.FormatUint(price, 10)}
	if !valid {
		return shopSaleQuote{}, false
	}
	if !inventory.IsTradeGoods(item.TypeFlags) {
		return quote, true
	}
	goods, ok := rt.tradeGoodsTotals(ctx, item)
	if !ok {
		return shopSaleQuote{}, false
	}
	quote.Totals = goods.totals
	quote.Price = goods.totals[0]
	// A row that owes nothing in a taxed town names its zero, so a whole
	// load still adds up on the client.
	if rt.grantTaxRate(ctx.division, ctx.npc, ctx.character) != 0 {
		quote.Prices, quote.Taxes = goods.prices, goods.taxes
	}
	return quote, true
}

/*
================
tradeGoodsTotals

The seller's gold for every amount 1..Quantity of a trade-goods stack,
through the same pricing and party split as the sale; false when any
amount cannot be priced or pays the seller below zero.
================
*/
func (rt *Runtime) tradeGoodsTotals(ctx *saleQuoteContext, item inventory.Item) (tradeGoodsQuote, bool) {
	var quote tradeGoodsQuote
	if item.Quantity == 0 || item.Quantity > maxTradeGoodsStack {
		return quote, false
	}
	for amount := uint16(1); amount <= item.Quantity; amount++ {
		part := item
		part.Quantity = amount
		credit, profit, tax, ok := rt.tradeSaleValue(ctx.division, ctx.character, ctx.npc, part, ctx.settings)
		if !ok {
			return quote, false
		}
		shares := rt.tradeRewards(ctx.division, ctx.character, ctx.roster,
			commerce.TradeRewardInput{Credit: int64(credit), Profit: profit}, ctx.settings)
		if shares[0].Gold < 0 {
			return quote, false
		}
		quote.add(shares[0].Gold, credit, tax)
	}
	return quote, true
}

// The client (5B6D22) tests RefObjData+A5, populated from itemdata column 17.
// Quote and commit share this O(1) policy: a monster drop need not occur in
// any shop catalogue. Missing/malformed authority never grants permission.
/*
================
commerceSaleAdmitted
================
*/
func commerceSaleAdmitted(ref *enterworld.ItemRef) bool {
	if ref == nil {
		return false
	}
	value, present := ref.NativeFields.Lookup("canSell")
	return present && value >= 1 && value <= 255 && value == float64(uint8(value))
}

/*
================
commerceItemSaleAdmitted

The sale permission for one carried item, shared by the quote and the
commit. Port-only, not native (SRO_NASRUN, #3456 3b): a Devil's Spirit
ignores its imported row (CanSell 0). Every copy - token, drop, sealed
or earned mall - is bought, and always for 0 (commerceFreeSale), so a
player can rid a bag of a second Spirit without the sale ever turning
tokens or Silk into gold (owner, 2026-12-06; before, only an earned-Silk
mall copy sold, #4459). v1.150 has no Spirit, so no native sale changes.
================
*/
func commerceItemSaleAdmitted(ref *enterworld.ItemRef, item inventory.Item) bool {
	if nasrun.IsSpirit(item.TypeFlags) {
		return true
	}
	return commerceSaleAdmitted(ref)
}

/*
================
commerceFreeSale

Whether a sale pays 0 gold: a starter-kit grant (#3308), a spent
addition (#5291), or a Devil's Spirit of any copy (commerceItemSaleAdmitted).
The quote and the commit read the same answer.
================
*/
func commerceFreeSale(item inventory.Item, spent bool) bool {
	return enterworld.FreeGrantItem(item.Codename) || spent || nasrun.IsSpirit(item.TypeFlags)
}

// v1.150 80B500 fills the reference registry checked by 563F40 on sales.
/*
================
commerceNoBuyback
================
*/
func commerceNoBuyback(flags uint16, codename string) bool {
	if flags&0x7fe == 0x46c || flags&0x7e == 0x4c || flags&0x7fe == 0x6ac {
		return true
	}
	name := strings.ToUpper(codename)
	for _, prefix := range []string{"ITEM_QNO", "ITEM_QTUTORIAL", "ITEM_QSP", "ITEM_QCX", "ITEM_ETC_E", "SN_ITEM_EVENT", "SN_ITEM_ETC_TAIWAN_50000_GOLD"} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}
