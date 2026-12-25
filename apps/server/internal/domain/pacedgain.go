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

// maxPacedGain bounds a priced gain; the wire's own clamp is far below it.
const maxPacedGain = float64(1 << 62)

/*
================
PacedGain

What a native gain is worth to a holder at this level with held EXP toward
the next one. A gain that stays inside its level is the plain product. A level
the table does not price takes the rest of the gain. Losses and an absent pace
return the gain unchanged.
================
*/
func PacedGain(pace func(level int64) float64, required func(level int64) (int64, bool), level, held, gain int64) int64 {
	if pace == nil || gain <= 0 {
		return gain
	}
	rate, paid := pace(level), int64(0)
	worth := float64(gain) * rate
	for {
		need, known := required(level)
		room := max(need-held, 0)
		if !known || need <= 0 || worth < float64(room) {
			return paid + int64(min(worth, maxPacedGain))
		}
		// The rest moves up a level: restate it at that level's pace. Equal
		// paces divide to exactly 1, so an even stretch loses no point.
		next := pace(level + 1)
		worth = (worth - float64(room)) * (next / rate)
		paid, held, rate = paid+room, 0, next
		level++
	}
}
