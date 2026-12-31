/*
===========================================================================

pvp_objective.go - the PvP daily's objective: PvP Queue matches fought

Port-only, custom. An ObjectivePvpMatch quest counts the PvP Queue
matches the character fought to their verdict (match.completed: first to
three round wins, or the round cap), whatever the verdict: a win, a loss
or a void draw alike. The PvP Queue alone decides what a valid match is
(owner, 2026-12-13, the PvP Championship mission's rule): the quest adds
no check of its own. Forfeits (leash, logout) never complete a match, so
they never reach the updater.

The progress is the record's counter, as a kill objective's: it starts
at 0 at the acceptance (a match fought before it does not count) and
PvpMatchUpdater adds one per completed match, inside the duel's door
(game/action pvpduel_match.go), up to KillCount. A daily once done stays
done until it is turned in.

===========================================================================
*/
package quest

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
Runtime.PvpMatchUpdater

The updater the duel runs inside its door for each fighter of a match it
completed: every active ObjectivePvpMatch quest not yet done counts one
more match, and its progress is sent. Opens no door of its own.
================
*/
func (rt *Runtime) PvpMatchUpdater() func(*enterworld.Character) ([]wire.Frame, bool) {
	return func(c *enterworld.Character) ([]wire.Frame, bool) {
		if c == nil || c.DeletePending {
			return nil, false
		}
		var frames []wire.Frame
		for index, record := range c.ActiveQuests {
			def, ok := rt.Defs.ByRefID(record.RefID)
			if !ok || def.Objective != ObjectivePvpMatch {
				continue
			}
			progress := recordProgress(record)
			if progress >= def.KillCount {
				continue
			}
			updated, _ := withJournalTargets(c, def, BuildActiveQuestRecord(def, progress+1))
			c.ActiveQuests[index] = updated
			frames = append(frames, missionProgressFrames(def, record, updated)...)
		}
		return frames, len(frames) > 0
	}
}
