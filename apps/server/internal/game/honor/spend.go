/*
===========================================================================

spend.go - the Honor Shop's debit and what a daily cap reads of it

Port-only, not native (SRO_ACTIVITY_HONOR). A purchase debits the
permanent balance from inside the door that delivers the goods, and
notes the ledger row under the shop's source or, for an earned good
with a daily cap (wave 1 slice 3, commerce/honorcaps.go), under the
good's own source; SpentToday sums one such source over the honor day,
the same 04:00 UTC day the earn caps count (EarnDayWindow). Split out
of engine.go on its own responsibility boundary.

===========================================================================
*/
package honor

import (
	"fmt"
	"math"

	"opensro.online/server/internal/domain"
)

/*
================
SpendInDoor

Debits cost from the permanent balance of c and notes the ledger row,
from inside the door that delivers what was bought (UpdateHonorInDoor):
the caller's door commits both or neither. The weekly score and the
ranking are never touched. The row is noted under source: SourceShop,
or an earned good's own source, which its daily cap counts (SpentToday).
False (nothing changed) when the balance is short; the caller checks it
(Balance) before it changes anything, since a refused door keeps no
rollback. Never takes mu.
================
*/
func (e *Engine) SpendInDoor(c *domain.Character, cost uint64, source, ref string) bool {
	if c == nil || cost == 0 || cost > math.MaxInt64 {
		return false
	}
	now := e.deps.Now()
	weekMs := e.config.WeekStart(now)
	_, spent := e.deps.Store.UpdateHonorInDoor(e.deps.Division, c.ID,
		func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			if current.Balance < int64(cost) {
				return current, domain.HonorLedgerRow{}, false
			}
			next := current
			next.Balance -= int64(cost)
			return next, domain.HonorLedgerRow{
				AtMs: now.UnixMilli(), Source: source, Ref: ref, BalanceDelta: -int64(cost),
				WeeklyAfter: weeklyIn(current, weekMs), BalanceAfter: next.Balance, WeekMs: weekMs,
			}, true
		})
	return spent
}

/*
================
SpendNotice

The notice a committed purchase leaves its buyer.
================
*/
func SpendNotice(cost uint64, balance int64) string {
	return fmt.Sprintf(spendNotice, cost, pointUnit(cost), balance)
}

/*
================
SpentToday

The honor one character spent under source in the current honor day.
Read outside any door: the store's window takes its own lock.
================
*/
func (e *Engine) SpentToday(c *domain.Character, source string) (uint64, error) {
	if c == nil {
		return 0, nil
	}
	fromMs, toMs := EarnDayWindow(e.deps.Now().UnixMilli())
	sum, err := e.deps.Store.HonorSourceWindow(e.deps.Division, source, c.ID, fromMs, toMs)
	if err != nil {
		return 0, err
	}
	return uint64(max(-sum, 0)), nil
}

/*
================
AccountSpentToday

SpentToday over every character of c's account. A character with no
account id answers for itself.
================
*/
func (e *Engine) AccountSpentToday(c *domain.Character, source string) (uint64, error) {
	if c == nil || c.AccountID == "" {
		return e.SpentToday(c, source)
	}
	fromMs, toMs := EarnDayWindow(e.deps.Now().UnixMilli())
	sum, err := e.deps.Store.HonorAccountSourceWindow(e.deps.Division, source, c.AccountID, fromMs, toMs)
	if err != nil {
		return 0, err
	}
	return uint64(max(-sum, 0)), nil
}
