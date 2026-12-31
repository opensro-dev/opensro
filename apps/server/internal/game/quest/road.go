/*
===========================================================================

road.go - Road to 100. Optional one-time contracts on the manager quest table.

===========================================================================
*/
package quest

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
)

const (
	EnvRoad       = "SRO_ROAD_TO_100"
	RoadCap       = 100
	roadStart     = 90
	roadShareType = 5
)

/*
================
RequiredManagerRows

RequiredManagerRows allows an older staged build when chapters are off.
================
*/
func RequiredManagerRows() []string {
	codes := make([]string, 0, len(dailyQuestRows))
	road := RoadEnabled()
	for _, row := range dailyQuestRows {
		if !row.Road || road {
			codes = append(codes, row.Codename)
		}
	}
	return codes
}

/*
================
RoadEnabled

RoadEnabled gates new offers only. Accepted contracts survive a rollback.
================
*/
func RoadEnabled() bool {
	return strings.EqualFold(strings.TrimSpace(os.Getenv(EnvRoad)), "on")
}

/*
================
validateRoad

validateRoad prevents a repeatable, transferable or mixed award.
================
*/
func (row DailyQuestRow) validateRoad() error {
	r := row.Rewards
	if !row.Road && r.SkillExp == 0 {
		return nil
	}
	if !row.Road || row.Objective.Kind != dailyObjectiveKill || row.MinLevel < roadStart || row.MaxLevel != RoadCap-1 ||
		r.Exp <= 0 || r.SkillExp <= 0 || r.SkillPoints != 0 || r.JobExp != 0 || r.Honor != 0 || r.Gold != 0 {
		return fmt.Errorf("invalid Road to 100 contract %s", row.Codename)
	}
	return nil
}

/*
================
payQuestExperience

payQuestExperience refuses a missing fixed grant, never repricing a contract as a normal quest.
================
*/
func (rt *Runtime) payQuestExperience(c *enterworld.Character, def *Definition) ([]wire.Frame, bool) {
	grant := rt.ApplyExperience
	if def.Road {
		grant = rt.ApplyRoadExperience
	}
	if grant == nil {
		return nil, false
	}
	return grant(c, def.RewardExp, def.RewardSkillExp, 0)
}

/*
================
creditRoadEscort

creditRoadEscort runs inside the existing payout transaction. Only the first
hunter base or thief sale of the day can finish one already active chapter.
Earlier credits cannot be reused by taking another quest after the payout.
================
*/
func (rt *Runtime) creditRoadEscort(c *enterworld.Character) []wire.Frame {
	keys := c.PaidJobWarKeys()
	last := len(keys) - 1
	day := fmt.Sprintf(jobWarDayFormat, rt.dailyToday())
	if last < 0 || !jobwar.ParticipatedOn(keys[last:], day) || jobwar.ParticipatedOn(keys[:last], day) {
		return nil
	}
	for index, record := range c.ActiveQuests {
		def, ok := rt.Defs.ByRefID(record.RefID)
		if !ok || !def.Road || recordProgress(record) >= def.KillCount {
			continue
		}
		updated, _ := withJournalTargets(c, def, BuildActiveQuestRecord(def, def.KillCount))
		c.ActiveQuests[index] = updated
		return missionProgressFrames(def, record, updated)
	}
	return nil
}

/*
================
RoadContracts

Expose the authored rows for the catalogue consistency check.
================
*/
func RoadContracts() []DailyQuestRow {
	var rows []DailyQuestRow
	for _, row := range dailyQuestRows {
		if row.Road && row.Enabled {
			rows = append(rows, row)
		}
	}
	return rows
}
