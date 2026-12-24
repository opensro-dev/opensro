/*
===========================================================================

commerce_honor_caps.go - the earned goods' daily caps at the counter

Port-only, custom (wave 1 slice 3, commerce/honorcaps.go). Before the
purchase door, a buy of a capped earned good (an offer bound to its
buyer whose item has a daily cap) is refused with a private notice when
the day's uses plus this buy's pass the cap. The ledger is read here,
outside the door, because the store's window takes its own lock; the
buy lock (honorMu) holds from this read through the door's debit, so no
second buy slips between them. Inside the door the debit is noted under
the good's own source, which the next read counts at once.

===========================================================================
*/
package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The notices a refused capped buy leaves.
const (
	honorCapNotice        = "You can buy %d %s a day. The honor day starts at 04:00 UTC."
	honorCapAccountNotice = "Your account can buy %d %s a day. The honor day starts at 04:00 UTC."
	honorCapReadNotice    = "The purchase could not be checked against today's limit. Try again."
)

/*
================
honorCapRefusal

The refusal of a buy over its daily cap, or nil when the buy may go on:
not a buy, no Activity Honor, not an earned good, or room left today.
================
*/
func (rt *Runtime) honorCapRefusal(c *enterworld.Character, npc simulation.NpcDef, q wire.ItemMoveRequest) *OpResult {
	if q.MovementType != wire.MoveTypeShopBuy || rt.HonorWallet == nil || c == nil {
		return nil
	}
	offer, found := rt.shopOfferAt(npc, q.ShopTab, q.ShopSlot)
	if !found || !offer.CharacterBound {
		return nil
	}
	return rt.honorCapRefusalFor(c, offer.Ref.Codename, offer.HonorAmount()*uint64(q.Quantity))
}

/*
================
honorCapRefusalFor

The refusal of spending honor on an earned good over its daily cap, or
nil when the good has no cap or the day has room. The Honor Shop's
counter and the Item Mall's honor goods (itemmall_honor.go) share it,
so one day's cap counts both.
================
*/
func (rt *Runtime) honorCapRefusalFor(c *enterworld.Character, codename string, honor uint64) *OpResult {
	return rt.honorCapsRefusal(c, commerce.HonorCapDemands([]commerce.MallHonorShare{{Codename: codename, Honor: honor}}, 1), wire.ErrCodeInvalidRequest)
}

/*
================
honorCapsRefusal

The refusal of a purchase whose summed uses (commerce.HonorCapDemands)
pass a daily cap's room for the day, or nil when every cap has room.
limitCode is the refusal a full cap answers; an unread ledger answers
the generic refusal.
================
*/
func (rt *Runtime) honorCapsRefusal(c *enterworld.Character, demands []commerce.HonorCapDemand, limitCode uint8) *OpResult {
	for _, demand := range demands {
		used, err := rt.honorCapUsed(c, demand.Cap)
		if err != nil {
			log.Errorf("commerce: daily cap %s unread for %s: %v", demand.Cap.Label, c.Name, err)
			return honorCapRefused(wire.ErrCodeInvalidRequest, honorCapReadNotice)
		}
		if used+demand.Uses > demand.Cap.Limit {
			return honorCapRefused(limitCode, honorCapText(demand.Cap))
		}
	}
	return nil
}

/*
================
honorCapText

The refusal's words, naming who shares the cap.
================
*/
func honorCapText(cap commerce.HonorDailyCap) string {
	if cap.PerAccount {
		return fmt.Sprintf(honorCapAccountNotice, cap.Limit, cap.Label)
	}
	return fmt.Sprintf(honorCapNotice, cap.Limit, cap.Label)
}

/*
================
honorCapUsed

The uses of a cap's goods the character, or its account when the cap is
the account's, bought in the current honor day.
================
*/
func (rt *Runtime) honorCapUsed(c *enterworld.Character, cap commerce.HonorDailyCap) (uint64, error) {
	spentToday := rt.HonorWallet.SpentToday
	if cap.PerAccount {
		spentToday = rt.HonorWallet.AccountSpentToday
	}
	var used uint64
	for _, member := range cap.Members {
		spent, err := spentToday(c, commerce.HonorShopSource(member.Codename))
		if err != nil {
			return 0, err
		}
		used += commerce.HonorCapUses(member, spent)
	}
	return used, nil
}

/*
================
honorCapRefused

The refusal code plus the status line that says why.
================
*/
func honorCapRefused(code uint8, notice string) *OpResult {
	result := failureResult(code)
	result.Frames = append(result.Frames, wire.StatusNotificationFrame(notice))
	return &result
}

/*
================
honorSpendSource

The ledger source an offer's honor spend is noted under: a capped
earned good's own, else the shop's.
================
*/
func honorSpendSource(offer commerce.Offer) string {
	if !offer.CharacterBound || offer.Ref == nil {
		return honor.SourceShop
	}
	return earnedGoodSource(offer.Ref.Codename)
}

/*
================
earnedGoodSource

The ledger source of honor spent on an earned good: a capped good's
own, which its cap counts, else the shop's.
================
*/
func earnedGoodSource(codename string) string {
	if _, _, capped := commerce.HonorDailyCapFor(codename); !capped {
		return honor.SourceShop
	}
	return commerce.HonorShopSource(codename)
}

/*
================
shopOfferAt

The offer on one shelf slot of an NPC's shop.
================
*/
func (rt *Runtime) shopOfferAt(npc simulation.NpcDef, tab, slot uint8) (commerce.Offer, bool) {
	var found commerce.Offer
	var ok bool
	rt.eachShopOffer(npc, func(t uint8, o commerce.Offer) {
		if t == tab && o.Slot == slot {
			found, ok = o, true
		}
	})
	return found, ok
}
