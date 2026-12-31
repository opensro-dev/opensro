/*
===========================================================================

growth.go - what each character earned, by the hour

Port-only operator evidence. A level event says where a character stands, not
how it got there: when several levels came at once and the skill points were
paid wrong, nothing told how many were missing. Every committed EXP or
skill-point gain is added to one row per character, hour and level.

Gameplay only adds to a map in memory; the journal's checkpoint writes the
rows, so a kill never waits for the disk. A crash loses at most one
CheckpointPeriod. The rows live outside the raw events and their limits: no
flood of log lines can push them out, only their age.

===========================================================================
*/
package history

import (
	"database/sql"
	"time"
)

// growthRetention is how long the hourly rows stay, like the raw events' age.
const growthRetention = eventRetention

// growthSchema creates the table. Level is the one the character stood at
// after the gain; most_levels the most levels a single gain brought.
const growthSchema = `CREATE TABLE IF NOT EXISTS growth (
 character_id INTEGER NOT NULL, hour INTEGER NOT NULL, level INTEGER NOT NULL, character TEXT NOT NULL,
 gains INTEGER NOT NULL, exp INTEGER NOT NULL, exp_lost INTEGER NOT NULL, skill_exp INTEGER NOT NULL,
 skill_points INTEGER NOT NULL, most_levels INTEGER NOT NULL, balance INTEGER NOT NULL,
 PRIMARY KEY (character_id, hour, level)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS growth_hour ON growth(hour);`

/*
================
Growth

One committed gain, or a row's sum of them. Balance is the skill points held
after the last one, so what was spent in between can be worked out.
================
*/
type Growth struct {
	CharacterID           int64
	Character             string
	Level                 int64
	Gains, MostLevels     int64
	Exp, ExpLost          int64
	SkillExp, SkillPoints int64
	Balance               int64
}

/*
================
growthKey
================
*/
type growthKey struct {
	character, hour, level int64
}

/*
================
add

Sums an earlier and a later part of the same row; the later one's name and
balance stand.
================
*/
func (g Growth) add(later Growth) Growth {
	later.Gains += g.Gains
	later.MostLevels = max(later.MostLevels, g.MostLevels)
	later.Exp += g.Exp
	later.ExpLost += g.ExpLost
	later.SkillExp += g.SkillExp
	later.SkillPoints += g.SkillPoints
	return later
}

/*
================
RecordGrowth

Adds one gain at its time. It runs inside the character's transaction, so it
only touches the map.
================
*/
func (j *Journal) RecordGrowth(at time.Time, gain Growth) {
	if j == nil || gain.CharacterID == 0 {
		return
	}
	gain.Gains = 1
	key := growthKey{gain.CharacterID, at.Truncate(time.Hour).UnixMilli(), gain.Level}
	j.growthMu.Lock()
	defer j.growthMu.Unlock()
	if j.growth == nil {
		j.growth = map[growthKey]Growth{}
	}
	j.growth[key] = j.growth[key].add(gain)
}

/*
================
takeGrowth

Hands the pending sums to a checkpoint.
================
*/
func (j *Journal) takeGrowth() map[growthKey]Growth {
	j.growthMu.Lock()
	defer j.growthMu.Unlock()
	pending := j.growth
	j.growth = nil
	return pending
}

/*
================
returnGrowth

A failed checkpoint gives its sums back, under what came in meanwhile.
================
*/
func (j *Journal) returnGrowth(pending map[growthKey]Growth) {
	j.growthMu.Lock()
	defer j.growthMu.Unlock()
	if j.growth == nil {
		j.growth = pending
		return
	}
	for key, earlier := range pending {
		later, both := j.growth[key]
		if both {
			earlier = earlier.add(later)
		}
		j.growth[key] = earlier
	}
}

/*
================
writeGrowth
================
*/
func writeGrowth(tx *sql.Tx, pending map[growthKey]Growth, now int64) error {
	for key, g := range pending {
		if _, err := tx.Exec(`INSERT INTO growth(character_id,hour,level,character,gains,exp,exp_lost,skill_exp,skill_points,most_levels,balance)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(character_id,hour,level) DO UPDATE SET character=excluded.character, gains=gains+excluded.gains,
 exp=exp+excluded.exp, exp_lost=exp_lost+excluded.exp_lost, skill_exp=skill_exp+excluded.skill_exp,
 skill_points=skill_points+excluded.skill_points, most_levels=MAX(most_levels,excluded.most_levels), balance=excluded.balance`,
			key.character, key.hour, key.level, g.Character, g.Gains, g.Exp, g.ExpLost, g.SkillExp, g.SkillPoints, g.MostLevels, g.Balance); err != nil {
			return err
		}
	}
	_, err := tx.Exec(`DELETE FROM growth WHERE hour < ?`, now-growthRetention.Milliseconds())
	return err
}
