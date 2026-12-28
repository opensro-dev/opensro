/*
===========================================================================

mission_honor.go - private progress for the winter Snowflake exchange

===========================================================================
*/
package action

import (
	"fmt"
	"slices"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
)

/*
================
exchangeWinterGifts

Only the gifts So-ok actually hands over count. Keep the community gauge
outside both locks and use the same private notice as the Honor shop.
================
*/
func (rt *Runtime) exchangeWinterGifts(c *enterworld.Character, npc string) ([]wire.Frame, error) {
	ex := rt.christmasExchange()
	if rt.HonorAwards == nil || npc != ex.host || !ex.active(rt.Now()) {
		return rt.exchangeTokens(ex, c, npc)
	}
	start, _, _ := rt.Christmas.Window()
	var frames []wire.Frame
	var delivered uint32
	ex.exchanged = func(_ *enterworld.Character, n uint32) { delivered = n }
	receipt, err := rt.HonorAwards.SettleWinterExchange(c, start.UnixMilli(), func(credit func(uint32) error) error {
		ex.credit = credit
		var tradeErr error
		frames, tradeErr = rt.exchangeTokens(ex, c, npc)
		return tradeErr
	})
	if err != nil {
		return nil, err
	}
	if delivered > 0 {
		rt.reportWinterExchange(c, delivered)
	}
	if receipt.Gifts == 0 {
		return frames, nil
	}
	// Keep the NPC answer last, just like every other seasonal exchange.
	return slices.Insert(frames, len(frames)-1, wire.StatusNotificationFrame(winterHonorLine(receipt))), nil
}

/*
================
winterHonorLine

What an exchange earned, whether the day's limit cut it, and how far the
next award is. A status line holds 100 characters.
================
*/
func winterHonorLine(receipt honor.WinterReceipt) string {
	flakes := receipt.Progress * progression.ChristmasSnowflakesPerGift
	const needed = honor.WinterGiftsPerAward * progression.ChristmasSnowflakesPerGift
	switch {
	case receipt.Granted > 0 && receipt.Capped:
		return fmt.Sprintf("So-ok | +%d Honor to F10, daily limit reached | Balance %d | %d/%d Snowflakes", receipt.Granted, receipt.Balance, flakes, needed)
	case receipt.Granted > 0:
		return fmt.Sprintf("So-ok | +%d Honor to F10 | Balance %d | %d/%d Snowflakes", receipt.Granted, receipt.Balance, flakes, needed)
	case receipt.Capped:
		return fmt.Sprintf("So-ok | Today's Activity Honor limit is reached | %d/%d Snowflakes", flakes, needed)
	}
	return fmt.Sprintf("So-ok | %d/%d Snowflakes toward F10 Honor", flakes, needed)
}
