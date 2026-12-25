/*
===========================================================================

itemmall_honor.go - the Item Mall's Honor Shop goods, paid in honor and gold

Port-only, custom (owner 2026-12-11, commerce/mallhonor.go). While the
earned goods list, the goods a switch took off the silk mall for the
Honor Shop are listed in the mall again at the Honor Shop's price, and
the Honor Shop stops selling them. A purchase of one never touches
silk: inside the buyer's own door the Activity Honor and the gold are
checked against the live record, the package is granted bound to its
buyer as every earned good is (honorgoods.go), and the gold and the
honor leave with it, or nothing moves. The day's caps are read before
the door under the shop's buy lock (honorMu), as the Honor Shop's
counter reads them, and the honor is noted under each good's own ledger
source, so one day's cap counts both doors.

===========================================================================
*/
package action

import (
	"fmt"
	"maps"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// mallHonorDoor names the purchase's character door.
const mallHonorDoor = "mall honor purchase"

/*
================
relistHonorGoods

Lists again, for honor and gold, the withheld packages of loaded the
Honor Shop sells (commerce.MallCatalog.RelistForHonor), and moves what
the mall still sells for silk but the wardrobe to honor and gold
(ConvertForHonor, owner 2026-12-12). Returns the codenames moved, which
the Honor Shop stops selling, so each good is sold in one place.
Without prices (the switch off) the mall stays as loaded and nothing
moves.
================
*/
func relistHonorGoods(catalog *commerce.MallCatalog, loaded []commerce.MallPackage, rules MallRules) map[string]bool {
	if len(rules.HonorPrices) == 0 {
		return nil
	}
	relisted := catalog.RelistForHonor(loaded, rules.HonorPrices)
	converted := catalog.ConvertForHonor(rules.HonorPrices, rules.SilkRate)
	catalog.PriceAccessGoods()
	moved := make(map[string]bool, len(relisted)+len(converted))
	maps.Copy(moved, relisted)
	maps.Copy(moved, converted)
	log.Infof("mall: %d Honor Shop good(s) back in the mall for Activity Honor and gold, %d silk good(s) moved to them (%s, port-only)",
		len(relisted), len(converted), commerce.EnvHonorEarnGoods)
	return moved
}

/*
================
withdrawMallHonorGoods

Takes the goods the mall now sells for honor off the Honor Shop's tabs.
================
*/
func (rt *Runtime) withdrawMallHonorGoods(moved map[string]bool) {
	if len(moved) == 0 || rt.Commerce == nil {
		return
	}
	withdrawn := rt.Commerce.WithholdEarnedGoods(moved)
	log.Infof("mall: %d Honor Shop offer(s) withdrawn for the mall's honor goods (%s, port-only)", withdrawn, commerce.EnvHonorEarnGoods)
}

/*
================
mallHonorBalance

The buyer's Activity Honor for the mall's wallet while the mall sells
goods for it; nil, and no field, otherwise.
================
*/
func (rt *Runtime) mallHonorBalance(c *enterworld.Character) *uint64 {
	if rt.HonorWallet == nil || len(rt.MallHonorPrices) == 0 || c == nil {
		return nil
	}
	balance := rt.HonorWallet.Balance(c)
	return &balance
}

/*
================
splitHonorOffers

The silk offers and the honor offers, each in catalogue order. The silk
list is never nil: the client requires the array. An account-bound offer
(commerce/mallsilkpets.go) also carries the style mark on the wire: a tab
older than accountBound reads that one and says "no resale" instead of
promising a tradable item. A current tab prefers accountBound.
================
*/
func splitHonorOffers(all []commerce.MallPackage) (silk, honorOffers, access []commerce.MallPackage) {
	silk = make([]commerce.MallPackage, 0, len(all))
	for _, offer := range all {
		if offer.EarnedDays > 0 || offer.GoldPrice > 0 && offer.HonorPrice == 0 {
			access = append(access, offer)
			continue
		}
		if offer.HonorPrice > 0 {
			honorOffers = append(honorOffers, offer)
			continue
		}
		offer.StyleBound = offer.StyleBound || offer.AccountBound
		if offer.Worth > 0 {
			offer.StyleBound, offer.AccountBound = false, false // both marks promise a price
		}
		silk = append(silk, offer)
	}
	return silk, honorOffers, access
}

/*
================
mallHonorPurchase

One mall purchase paid in honor and gold: the request, its quote, each
good's share of the honor and the two costs, then what the door hands
back after its commit.
================
*/
type mallHonorPurchase struct {
	rt        *Runtime
	c         *enterworld.Character
	request   wire.MallPurchase
	quote     commerce.MallQuote
	shares    []commerce.MallHonorShare
	honorCost uint64
	goldCost  uint64
	refusal   uint8
	balance   domain.MallBalance
	response  []byte
	delivery  []shopInventoryRow
	reference wire.Frame
	public    []wire.Frame
	gold      uint64
	honor     uint64
}

/*
================
purchaseMallForHonor

The purchase of an honor-priced mall package (HandleMallPurchase routes
it here after its quote). The caller holds the division lock; the shop's
buy lock follows it, in the order the Honor Shop's counter takes them.
================
*/
func (rt *Runtime) purchaseMallForHonor(division string, character, snapshot *enterworld.Character,
	request wire.MallPurchase, quote commerce.MallQuote) OpResult {
	if rt.HonorWallet == nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	// The purchase spends no silk, so the balance the answer's mall frame
	// shows is read first: the client matches its receipt against that
	// frame, and a purchase whose frame could not be built would end the
	// session instead of showing the goods. The store knows the live
	// record only, as the silk purchase reads it (HandleMallBalance): a
	// snapshot read "unknown character" and refused every honor good
	// (owner 2026-12-12: no feedback for a short balance).
	balance, err := rt.mallAuthority.MallBalance(character)
	if err != nil {
		log.Errorf("mall: balance unread before %s's honor purchase: %v", snapshot.Name, err)
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	rt.honorMu.Lock()
	defer rt.honorMu.Unlock()
	quantity := uint64(quote.Quantity)
	p := &mallHonorPurchase{
		rt: rt, c: character, request: request, quote: quote,
		shares:    commerce.MallHonorShares(*quote.Offer, rt.MallHonorPrices),
		honorCost: quote.Offer.HonorPrice * quantity,
		goldCost:  quote.Offer.GoldPrice * quantity,
		refusal:   wire.ErrCodeInvalidRequest,
		balance:   balance,
	}
	if p.honorCost == 0 {
		p.shares = nil
	}
	if quote.Offer.Prestige {
		p.shares = []commerce.MallHonorShare{{Codename: quote.Offer.Contents[0].Ref.Codename, Honor: quote.Offer.HonorPrice}}
	}
	// The mall's own dialog names a full cap: it covers the message log
	// where the status line prints (BR-261217-2113).
	if refused := rt.honorCapsRefusal(snapshot, commerce.HonorCapDemands(p.shares, quantity), wire.ErrCodeHonorDailyLimit); refused != nil {
		if rt.ObserveHonor != nil {
			rt.ObserveHonor("mall-limit", quote.Offer.Contents[0].Ref.Codename, 1)
		}
		return *refused
	}
	rt.Pending.Clear(grounditem.PendingKey(division, character.Name))
	if quote.Offer.SecondHonor > 0 && p.honorCost == 0 {
		if !p.firstWarehouse() {
			return failureResult(p.refusal)
		}
	} else if !rt.deps.Update(character, mallHonorDoor, p.settle) {
		return failureResult(p.refusal)
	}
	return OpResult{Frames: p.frames(division), Broadcast: p.public}
}

/*
================
mallHonorPurchase.settle

The door: the live honor and gold cover the costs, the package lands
bound in the bag, and the gold and the honor leave with it. A refusal
leaves the record untouched and names its cause.
================
*/
func (p *mallHonorPurchase) settle() bool {
	rt, c := p.rt, p.c
	if c.DeletePending {
		return false
	}
	if p.honorCost > 0 && rt.HonorWallet.Balance(c) < p.honorCost {
		if rt.ObserveHonor != nil {
			rt.ObserveHonor("mall-short", p.quote.Offer.Contents[0].Ref.Codename, 1)
		}
		p.refusal = wire.ErrCodeNotEnoughHonor
		return false
	}
	gold := goldOf(c)
	if gold < p.goldCost {
		if rt.ObserveHonor != nil {
			rt.ObserveHonor("mall-gold-short", p.quote.Offer.Contents[0].Ref.Codename, 1)
		}
		p.refusal = wire.ErrCodeNotEnoughGold
		return false
	}
	bagEnd := inventory.BagEnd(c)
	before := invItemsFromBag(c)
	inv := inventory.New(before, bagEnd)
	offer := p.quote.Offer
	supply := offer.AccountSupply && p.goldCost > 0 && p.honorCost == 0 && offer.AccountSupplyEligible()
	marks := commerce.GrantMarks{CharacterBound: true, RewardSale: p.honorCost > 0, AccountSupply: supply, NowUnix: rt.Now().Unix()}
	capacity := uint16(bagEnd - inventory.EquipmentSlotEnd)
	destinations, err := commerce.GrantPackage(inv, p.quote.Offer.Contents, p.quote.Quantity, capacity, marks)
	if err != nil {
		p.refusal = commerceFailureCode(err)
		return false
	}
	if !p.project(inv.Items(), before, destinations) {
		return false
	}
	if p.honorCost > 0 {
		source, ok := commerce.MallHonorDebit(p.shares, p.quote.Offer.HonorPrice)
		if !ok {
			return false
		}
		if !rt.HonorWallet.SpendInDoor(c, p.honorCost, source, mallHonorSpendRef(p.request)+"/item/"+p.quote.Offer.Contents[0].Ref.Codename) {
			if rt.ObserveHonor != nil {
				rt.ObserveHonor("mall-short", p.quote.Offer.Contents[0].Ref.Codename, 1)
			}
			p.refusal = wire.ErrCodeNotEnoughHonor
			return false
		}
	}
	rows := rowsFromInvItems(inv.Items())
	if p.honorCost > 0 {
		rt.issueGachaCards(c, c.MissionInventory, rows, "honor-mall")
	}
	c.MissionInventory = rows
	setGold(c, gold-p.goldCost)
	p.gold = gold - p.goldCost
	if p.quote.Offer.SecondHonor == 0 || p.honorCost > 0 {
		p.honor = rt.HonorWallet.Balance(c)
	}
	return true
}

/*
================
mallHonorPurchase.project

The answer and the bag rows the delivery shows, built inside the door
before anything is written: a failure refuses the purchase.
================
*/
func (p *mallHonorPurchase) project(after, before []inventory.Item, destinations []uint8) bool {
	response, err := wire.EncodeMallPurchaseResult(p.request, destinations)
	if err != nil {
		return false
	}
	delivery, err := p.rt.shopInventoryRows(after, before)
	if err != nil {
		return false
	}
	p.response, p.delivery = response, delivery
	p.reference = p.rt.commerceReferences(after, before)
	p.public = p.rt.publicCommerceReferences(after, before)
	return true
}

/*
================
mallHonorPurchase.frames

The answer in the silk purchase's order: the item reference, the mall
with its delivery, the move response, then the gold and the honor spent.
A mall frame that does not encode drops the delivery rows the client
needs, so it is a programmer error logged loudly; the response still
goes out.
================
*/
func (p *mallHonorPurchase) frames(division string) []wire.Frame {
	mall, err := p.rt.mallFrame(division, p.c, p.balance, &p.honor, p.delivery)
	if err != nil {
		log.Errorf("mall: frame unencoded after %s's honor purchase: %v", p.c.Name, err)
	}
	frames := []wire.Frame{p.reference, mall,
		{Opcode: wire.OpItemMoveResponse, Payload: p.response},
		{Opcode: wire.OpPointsUpdate, Payload: wire.GoldRefresh{Balance: p.gold}.Encode()}}
	if p.honorCost > 0 {
		frames = append(frames, wire.StatusNotificationFrame(honor.SpendNotice(p.honorCost, int64(p.honor))))
	}
	return frames
}

/*
================
mallHonorSpendRef

The honor ledger's reference for a mall purchase: its address and
quantity, as an Honor Shop buy names its counter's.
================
*/
func mallHonorSpendRef(q wire.MallPurchase) string {
	return fmt.Sprintf("mall%d/shop%d/tab%d/slot%d/x%d", q.Group, q.Shop, q.Tab, q.Slot, q.Quantity)
}
