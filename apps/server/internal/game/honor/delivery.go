// Foreign deliveries credit the wallet in the same store transaction as cargo and gold.
package honor

import (
	"fmt"
	"math"
	"opensro.online/server/internal/domain"
)

const SourceDelivery = "trade-delivery"

func (e *Engine) CreditDeliveryInDoor(c *domain.Character, result domain.DeliveryResult) bool {
	if !e.config.Enabled || result.Honor == 0 || result.Honor > math.MaxInt64 {
		return false
	}
	now := e.deps.Now()
	week := e.config.WeekStart(now)
	amount := int64(result.Honor)
	ref := fmt.Sprintf("delivery/%d/%d", c.ID, result.Serial)
	_, ok := e.deps.Store.UpdateHonorInDoor(e.deps.Division, c.ID, func(h domain.CharacterHonor, account string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
		if account != c.AccountID || h.Balance > math.MaxInt64-amount {
			return h, domain.HonorLedgerRow{}, false
		}
		h.Balance += amount
		return h, domain.HonorLedgerRow{AtMs: now.UnixMilli(), Source: SourceDelivery, Ref: ref, BalanceDelta: amount, BalanceAfter: h.Balance, WeeklyAfter: weeklyIn(h, week), WeekMs: week}, true
	})
	return ok
}

// DeliveryNotice uses the same earned-point prefix as other wallet notices.
func DeliveryNotice(r domain.DeliveryResult, balance uint64) string {
	bonus := ""
	if r.Bonus > 0 {
		bonus = fmt.Sprintf(" +%d gold", r.Bonus)
	}
	if r.Honor > 0 {
		return fmt.Sprintf("You earned %d %s. Delivery%s | Balance %d", r.Honor, pointUnit(r.Honor), bonus, balance)
	}
	return fmt.Sprintf("Delivery%s | %d gold to next Activity Honor Point", bonus, domain.DeliveryBasis-r.Progress)
}
