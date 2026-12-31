/*
===========================================================================

goldbonus.go - reward-owner gold modifiers at ground publication

The drop generator owns probability, randomness and heap identity. This final
quantity adjustment reads the winner's live keeper and runs before persistence,
so neither the killing blow nor the eventual picker can steal the bonus.

===========================================================================
*/
package action

import (
	"math"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
)

/*
================
applyMonsterGoldBonus

The reference server divides B6 by 100, spills the fraction, and multiplies gold
stock by 1+bonus before publishing. Item stacks and drop probability are
unchanged. The prepared slice belongs exclusively to this kill transaction.
A socket stone's share (#3911) is not paid for a unique, as the stone says.
================
*/
func (rt *Runtime) applyMonsterGoldBonus(division string, owner *enterworld.Character, unique bool, planned []grounditem.Item) {
	if len(planned) == 0 {
		return
	}
	stats, _, err := rt.playerCombatStats(division, owner)
	if err != nil {
		return
	}
	percent, _ := stats.Param(itemParamGoldDrop)
	if !unique {
		percent += float32(stats.LentGoldPercent)
	}
	if percent <= 0 {
		return
	}
	fraction := float32(float64(percent) / 100)
	for i := range planned {
		if !planned[i].IsGold() {
			continue
		}
		amount := float64(planned[i].GoldAmount) * (1 + float64(fraction))
		// Port inference: cap exceptional combined bonuses at the wire's
		// unsigned quantity ceiling rather than permitting integer wrap.
		planned[i].GoldAmount = uint32(min(amount, math.MaxUint32))
	}
}
