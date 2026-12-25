/*
===========================================================================

itemmall_access.go - per-account warehouse offer and protected checkout

===========================================================================
*/
package action

import (
	"fmt"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

// Give the second price its own identity so a stale confirmation can
// never debit Honor after a sibling buys the first expansion.
/*
================
buyerMall

The catalogue at this buyer's own prices.
================
*/
func (rt *Runtime) buyerMall(division string, c *domain.Character) *commerce.MallCatalog {
	return rt.withFreeGoods(c, rt.limitedMall(division, c))
}

/*
================
limitedMall
================
*/
func (rt *Runtime) limitedMall(division string, c *domain.Character) *commerce.MallCatalog {
	if rt.storageAuthority == nil {
		return rt.mallCatalog
	}
	var view *commerce.MallCatalog
	var room domain.AccountStorage
	for i, p := range rt.mallCatalog.Offers {
		if p.SecondHonor == 0 && p.EarnedDays == 0 {
			continue
		}
		if view == nil {
			current, err := rt.storageAuthority.AccountStorage(c)
			if err != nil {
				return rt.mallCatalog
			}
			room = current
			view = &commerce.MallCatalog{Tabs: rt.mallCatalog.Tabs, Offers: append([]commerce.MallPackage(nil), rt.mallCatalog.Offers...)}
		}
		if p.SecondHonor > 0 && (room.WarehouseDiscountUsed || room.ExpansionUses > 0) {
			p.HonorPrice = p.SecondHonor
			p.PackageID ^= 1 << 29
		}
		if p.EarnedDays > 0 {
			if until := room.MallRenewals[domain.MallRenewalKey(division, c.ID, p.Contents[0].Ref.Codename)]; until > rt.Now().Unix() {
				p.AvailableAt = until
			}
		}
		view.Offers[i] = p
	}
	if view != nil {
		return view
	}
	return rt.mallCatalog
}

// Commit the bound voucher, gold and shared discount receipt together.
// No store reads are allowed from the transaction callback.
/*
================
firstWarehouse
================
*/
func (p *mallHonorPurchase) firstWarehouse() bool {
	if p.rt.storageAuthority == nil || p.goldCost == 0 || p.quote.Quantity != 1 {
		return false
	}
	buyer := p.c
	p.honor = p.rt.HonorWallet.Balance(buyer)
	defer func() { p.c = buyer }()
	_, err := p.rt.storageAuthority.TransactStorage(buyer, func(next *domain.Character, room *domain.AccountStorage) error {
		if room.WarehouseDiscountUsed || room.ExpansionUses != 0 {
			p.refusal = wire.ErrCodeStorageAdditionLimit
			return fmt.Errorf("mall: warehouse discount spent")
		}
		p.c = next
		if !p.settle() {
			return fmt.Errorf("mall: warehouse purchase refused")
		}
		room.WarehouseDiscountUsed = true
		return nil
	})
	return err == nil
}
