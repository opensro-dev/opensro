/*
===========================================================================

winter.go - So-ok's wallet reward for completed groups of winter gifts

===========================================================================
*/
package honor

import (
	"fmt"
	"math"
	"time"

	"opensro.online/server/internal/domain"
)

const WinterGiftsPerAward = 5

// WinterTrade invokes credit once after planning the gifts that fit, while
// holding the character update. No more fallible work follows credit.
type WinterTrade func(credit func(uint32) error) error

type WinterReceipt struct {
	Gifts            uint32
	Progress         uint64
	Granted, Balance int64
	// Capped: the day's honor caps cut the points.
	Capped bool
}

/*
================
SettleWinterExchange

Keep the normal engine -> character lock order. Read any configured caps
before entering the character update. Pay through UpdateHonorInDoor so the
inventory, progress, balance and ledger reach disk together. An empty bag
on a replay cannot advance the counter a second time.
================
*/
func (e *Engine) SettleWinterExchange(c *domain.Character, season int64, trade WinterTrade) (WinterReceipt, error) {
	if c == nil || c.ID <= 0 || trade == nil {
		return WinterReceipt{}, ErrInvalidAward
	}
	price := e.config.RewardFor(SourceServerMission)
	if price <= 0 || !e.config.Enabled {
		return WinterReceipt{}, trade(nil)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	now := e.deps.Now()
	if err := e.catchUpLocked(now); err != nil {
		return WinterReceipt{}, fmt.Errorf("%w: %v", ErrScheduleBehind, err)
	}
	e.pruneLocked(now.UnixMilli())
	award := Award{CharacterID: c.ID, Source: SourceServerMission, Points: math.MaxInt64}
	room, err := e.earnableLocked(award, now.UnixMilli())
	if err != nil {
		return WinterReceipt{}, err
	}

	var receipt WinterReceipt
	var due int64
	err = trade(func(gifts uint32) error {
		prior := c.WinterHonorGifts
		if c.WinterHonorStart != season {
			prior = 0
		}
		total := prior + uint64(gifts)
		if total < prior {
			return ErrInvalidAward
		}
		groups := total/WinterGiftsPerAward - prior/WinterGiftsPerAward
		if groups > uint64(math.MaxInt64/price) {
			return ErrInvalidAward
		}
		due = int64(groups) * price
		receipt = WinterReceipt{Gifts: gifts, Progress: total % WinterGiftsPerAward, Granted: min(due, room.points), Capped: due > room.points}
		if receipt.Granted > 0 {
			if err := e.creditWinterInDoor(c.ID, season, total, now, &receipt); err != nil {
				return err
			}
		}
		c.WinterHonorStart, c.WinterHonorGifts = season, total
		return nil
	})
	if due > 0 {
		award.Points = due
		e.observeAward(award, AwardResult{Granted: receipt.Granted, Capped: receipt.Capped}, err)
	}
	if err != nil {
		return WinterReceipt{}, err
	}
	if e.Observe != nil && receipt.Gifts > 0 {
		e.Observe(SourceServerMission, "gifts", int64(receipt.Gifts))
	}
	return receipt, nil
}

// creditWinterInDoor leaves all weekly fields intact, including tie order.
func (e *Engine) creditWinterInDoor(id, season int64, total uint64, now time.Time, receipt *WinterReceipt) error {
	ref := fmt.Sprintf("server-mission:exchange:%d:%d:%d", id, season, total)
	key := rewardKey{source: SourceServerMission, ref: ref, charID: id}
	if _, seen := e.seen[key]; seen {
		return ErrAwardRefused
	}
	next, ok := e.deps.Store.UpdateHonorInDoor(e.deps.Division, id, func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
		if current.Balance > math.MaxInt64-receipt.Granted {
			return current, domain.HonorLedgerRow{}, false
		}
		current.Balance += receipt.Granted
		week := e.config.WeekStart(now)
		return current, domain.HonorLedgerRow{AtMs: now.UnixMilli(), Source: SourceServerMission, Ref: ref, BalanceDelta: receipt.Granted,
			BalanceAfter: current.Balance, WeeklyAfter: weeklyIn(current, week), WeekMs: week}, true
	})
	if !ok {
		return ErrAwardRefused
	}
	receipt.Balance = next.Balance
	e.seen[key] = now.UnixMilli()
	return nil
}
