// Paid cargo receipts and account-wide delivery rewards. Published maps are immutable.
package domain

import (
	"maps"
	"math"
	"slices"
	"time"
)

const (
	DeliveryBasis       uint64 = 10_000_000
	DeliveryWindow             = 45 * time.Minute
	deliveryNumerator          = 3
	deliveryDenominator        = 4
)

type DeliveryAccounts map[string]DeliveryAccount
type DeliveryAccount struct {
	Receipts  map[string]CargoReceipt
	Recent    []DeliverySlice
	Progress  uint64
	Serial    uint64
	BonusGold uint64
	Remainder uint64
}
type CargoReceipt struct{ Units, Paid uint64 }
type DeliverySlice struct {
	At    int64
	Basis uint64
}
type DeliveryResult struct {
	Bonus, Honor, Progress, Serial, Paid uint64
	// Capped: the day's honor caps cut the points.
	Capped bool
}

func (p *TradeRewardPool) delivery(account string) DeliveryAccount {
	if p.Deliveries == nil {
		return DeliveryAccount{}
	}
	return (*p.Deliveries)[account]
}
func (p *TradeRewardPool) saveDelivery(account string, a DeliveryAccount) {
	next := DeliveryAccounts{}
	if p.Deliveries != nil {
		next = maps.Clone(*p.Deliveries)
	}
	next[account] = a
	p.Deliveries = &next
}

// Record the exact amount debited, including tax. Replacement purchases supersede lost loads.
func (p *TradeRewardPool) BuyCargo(account, key string, units, paid, held uint64) {
	if units == 0 || paid == 0 || account == "" {
		return
	}
	a := p.delivery(account)
	r := a.Receipts[key]
	if held < r.Units {
		r = CargoReceipt{}
	}
	if paid > math.MaxInt64-r.Paid || units > math.MaxUint32-r.Units {
		return
	}
	a.Receipts = maps.Clone(a.Receipts)
	if a.Receipts == nil {
		a.Receipts = map[string]CargoReceipt{}
	}
	a.Receipts[key] = CargoReceipt{r.Units + units, r.Paid + paid}
	p.saveDelivery(account, a)
}

// Consume receipts on losing and home sales too. Partial sales cannot reuse a paid unit.
func (p *TradeRewardPool) SellCargo(account, key string, units, credit uint64, at time.Time) DeliveryResult {
	a := p.delivery(account)
	r, ok := a.Receipts[key]
	if !ok || units == 0 || r.Units == 0 {
		return DeliveryResult{}
	}
	a.Receipts = maps.Clone(a.Receipts)
	delete(a.Receipts, key)
	if units > r.Units {
		p.saveDelivery(account, a)
		return DeliveryResult{}
	}
	paid := r.Paid/r.Units*units + (r.Paid%r.Units)*units/r.Units
	if units < r.Units {
		a.Receipts[key] = CargoReceipt{r.Units - units, r.Paid - paid}
	}
	var result DeliveryResult
	if credit > paid && paid > 0 {
		result = a.reward(paid, at.UnixMilli())
	}
	p.saveDelivery(account, a)
	return result
}
func (a *DeliveryAccount) reward(paid uint64, now int64) DeliveryResult {
	left := DeliveryBasis
	recent := make([]DeliverySlice, 0, len(a.Recent)+1)
	for _, s := range a.Recent {
		if s.At <= now-DeliveryWindow.Milliseconds() {
			continue
		}
		recent = append(recent, s)
		left -= min(left, s.Basis)
	}
	basis := min(paid, left)
	if basis > 0 {
		recent = append(recent, DeliverySlice{now, basis})
	}
	a.Recent = slices.Clip(recent)
	numerator := basis*deliveryNumerator + a.Remainder
	a.Remainder = numerator % deliveryDenominator
	// Honor tracks delivered value independently of the rolling gold allowance.
	a.Progress += paid
	points := a.Progress / DeliveryBasis
	a.Progress %= DeliveryBasis
	a.Serial += points
	a.BonusGold += numerator / deliveryDenominator
	return DeliveryResult{Bonus: numerator / deliveryDenominator, Honor: points, Progress: a.Progress, Serial: a.Serial, Paid: paid}
}
