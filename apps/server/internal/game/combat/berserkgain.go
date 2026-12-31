// Berserk gauge rates from the active skill ranks at kill time.
package combat

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/paramkeeper"
)

/*
================
BerserkGainPercent

Sum independent hwir sources before applying the keeper limit. Zero leaves
the base roll alone. Recheck equipment even when the ranks are cached.
================
*/
func BerserkGainPercent(c *domain.Character, skills enterworld.SkillDataSource, items enterworld.ItemRefSource, crown uint32) uint32 {
	if c == nil || skills == nil {
		return crown
	}
	total := uint64(crown)
	rows := learnedRankRowsCached(c, skills)
	for i := range rows {
		row := &rows[i]
		rate := row.PassiveParameters.BerserkGainPercent
		if rate == 0 || !row.PassiveParameters.Pinned || row.ChainSub {
			continue
		}
		if row.Reqi.Present && (items == nil || ReqiRefusal(c, items, row.Reqi) != 0) {
			continue
		}
		total += uint64(rate)
	}
	def, _ := paramkeeper.NativeDefinition(paramkeeper.BerserkGain)
	return uint32(min(total, uint64(def.Maximum)))
}
