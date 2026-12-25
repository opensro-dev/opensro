/*
===========================================================================

pacedgain.go - price an EXP gain level by level (port-only, not native)

The closed beta multiplies an EXP gain by a pace that differs per level: on
the beta shard 748 at level 89 and about 4 at level 90. A gain can be worth
several levels, so the pace of the level it starts at must not carry through
the levels above: one unique killed at level 89 would then buy five of the
levels the next band makes slow. Each part of a gain is worth the pace of the
level that part fills. Characters and attack pets share this walk.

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
	if pace == nil || gain <= 0 {
		return gain
	}
	rest, paid := new(big.Rat).SetInt64(gain), int64(0)
	for ; ; level++ {
		rate := new(big.Rat).SetFloat64(max(pace(level), 1))
		need, known := required(level)
		room := max(need-held, 0)
		worth, _ := new(big.Rat).Mul(rest, rate).Float64()
		if !known || need <= 0 || worth < float64(room) {
			return paid + int64(min(worth, maxPacedGain))
		}
		if rest.Sub(rest, new(big.Rat).Quo(new(big.Rat).SetInt64(room), rate)); rest.Sign() < 0 {
			rest.SetInt64(0)
		}
		paid, held = paid+room, 0
	}
}
