/*
===========================================================================

itemmall_free.go - the Silk goods an account may take once for nothing

Port-only, custom (SRO_FREE_GOODS_URL, game/freegoods). For an account
that has free goods, every Silk good it did not take yet is listed at no price.
Such a listing has a package id of its own: a confirmation left open while the
account leaves the list, or after the good was taken, is refused and never charged.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

// freeGoodMark sets a free listing's package id apart (buyerMall takes bit 29).
const freeGoodMark = 1 << 28

/*
================
withFreeGoods

The catalogue as this buyer sees it. If the store cannot say what was taken,
everything keeps its price.
================
*/
func (rt *Runtime) withFreeGoods(c *domain.Character, catalog *commerce.MallCatalog) *commerce.MallCatalog {
	if rt.FreeGoods == nil || c == nil || !rt.FreeGoods(c.AccountID) {
		return catalog
	}
	taken, err := rt.FreeGoodsTaken(c)
	if err != nil {
		log.WithError(err).Error("mall: free goods unknown, every good keeps its price")
		return catalog
	}
	offers := append([]commerce.MallPackage(nil), catalog.Offers...)
	for i := range offers {
		if p := &offers[i]; forSilkAlone(*p) && !taken[p.Code] {
			p.Worth, p.Silk = p.Silk, 0
			p.PackageID ^= freeGoodMark
			p.PurchaseLimit, p.AllowsPoints, p.CurrencyMask = 1, false, mallSilkCurrency
		}
	}
	return &commerce.MallCatalog{Tabs: catalog.Tabs, Offers: offers}
}

/*
================
forSilkAlone

Timed goods stay out: they come back every few days, so once means nothing.
================
*/
func forSilkAlone(p commerce.MallPackage) bool {
	return p.Code != "" && p.Silk > 0 && p.GiftSilk == 0 && p.HonorPrice == 0 && p.GoldPrice == 0 && p.EarnedDays == 0
}

/*
================
PushMall

Sends a character its mall list again after its account's free goods changed.
An absent one reads it on entering.
================
*/
func (rt *Runtime) PushMall(division string, c *enterworld.Character) {
	if rt.mallCatalog == nil || rt.mallAuthority == nil || rt.PushCharacterFrames == nil {
		return
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	balance, err := rt.mallAuthority.MallBalance(c)
	if err != nil {
		return
	}
	list := rt.mallProjection(division, c, balance, rt.mallHonorBalance(rt.characterSnapshot(division, c)), nil)
	list.Pushed = true
	frame, err := encodeMall(list)
	if err != nil {
		return
	}
	rt.PushCharacterFrames(division, c.Name, []wire.Frame{frame})
}
