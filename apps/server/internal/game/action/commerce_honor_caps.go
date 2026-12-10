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
	honorCapNotice     = "You can buy %d %s a day. The honor day starts at 04:00 UTC."
	honorCapReadNotice = "The purchase could not be checked against today's limit. Try again."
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
	cap, member, capped := commerce.HonorDailyCapFor(offer.Ref.Codename)
	if !capped {
		return nil
	}
	used, err := rt.honorCapUsed(c, cap)
	if err != nil {
		log.Errorf("commerce: daily cap of %s unread for %s: %v", offer.Ref.Codename, c.Name, err)
		return honorCapRefused(honorCapReadNotice)
	}
	wanted := commerce.HonorCapUses(member, offer.HonorAmount()*uint64(q.Quantity))
	if used+wanted <= cap.Limit {
		return nil
	}
	return honorCapRefused(fmt.Sprintf(honorCapNotice, cap.Limit, cap.Label))
}

/*
================
honorCapUsed

The uses of a cap's goods one character bought in the current honor day.
================
*/
func (rt *Runtime) honorCapUsed(c *enterworld.Character, cap commerce.HonorDailyCap) (uint64, error) {
	var used uint64
	for _, member := range cap.Members {
		spent, err := rt.HonorWallet.SpentToday(c, commerce.HonorShopSource(member.Codename))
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

The generic refusal plus the private line that says why.
================
*/
func honorCapRefused(notice string) *OpResult {
	result := failureResult(wire.ErrCodeInvalidRequest)
	result.Frames = append(result.Frames, wire.PrivateLineFrame(honor.NoticeSender, notice))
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
	if _, _, capped := commerce.HonorDailyCapFor(offer.Ref.Codename); !capped {
		return honor.SourceShop
	}
	return commerce.HonorShopSource(offer.Ref.Codename)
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
