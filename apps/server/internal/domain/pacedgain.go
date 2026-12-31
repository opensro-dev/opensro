/*
===========================================================================

pacedgain.go - price an EXP gain level by level (port-only, not native)

The closed beta multiplies an EXP gain by a pace that differs per level: on
the beta shard 748 at level 89 and about 4 at level 90. A gain can be worth
several levels, so the pace of the level it starts at must not carry through
the levels above: one unique killed at level 89 would then buy five of the
levels the next band makes slow. Each part of a gain is worth the pace of the
level that part fills. Characters and attack pets share this walk, and a
reward paid beside the EXP (skill EXP) is split over the same parts.

===========================================================================
*/
package domain

import "math/big"

// maxPacedGain bounds a priced gain; the wire's own clamp is far below it.
const maxPacedGain = float64(1 << 62)

/*
================
PacedGain

What a native gain is worth to a holder at this level with held EXP toward
the next one. A gain that stays inside its level is the plain product. A level
the table does not price takes the rest of the gain, and a pace below one
never shrinks it. Losses and an absent pace return the gain unchanged.

What is left of the gain is carried up as an exact fraction: a rounded one
could leave the holder a point short of a level the gain just fills.
================
*/
func PacedGain(pace func(level int64) float64, required func(level int64) (int64, bool), level, held, gain int64) int64 {
	return PacedShares(pace, required, level, held, gain, func(int64, float64) {})
}

/*
================
PacedShares

PacedGain, telling visit each level the gain reaches and the share of the
native gain spent there. The shares add up to one; a gain that stays inside
its level is one share of exactly 1. A gain PacedGain leaves unchanged is
spent at the level it was made.
================
*/
func PacedShares(pace func(level int64) float64, required func(level int64) (int64, bool), level, held, gain int64, visit func(level int64, share float64)) int64 {
	if pace == nil || gain <= 0 {
		visit(level, 1)
		return gain
	}
	whole := new(big.Rat).SetInt64(gain)
	share := func(part *big.Rat) float64 {
		value, _ := new(big.Rat).Quo(part, whole).Float64()
		return value
	}
	rest, paid := new(big.Rat).SetInt64(gain), int64(0)
	for ; ; level++ {
		rate := new(big.Rat).SetFloat64(max(pace(level), 1))
		need, known := required(level)
		room := max(need-held, 0)
		worth, _ := new(big.Rat).Mul(rest, rate).Float64()
		if !known || need <= 0 || worth < float64(room) {
			visit(level, share(rest))
			return paid + int64(min(worth, maxPacedGain))
		}
		spent := new(big.Rat).Quo(new(big.Rat).SetInt64(room), rate)
		if spent.Cmp(rest) > 0 {
			spent.Set(rest)
		}
		visit(level, share(spent))
		rest.Sub(rest, spent)
		paid, held = paid+room, 0
	}
}
