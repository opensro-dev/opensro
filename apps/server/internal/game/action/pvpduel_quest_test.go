/*
===========================================================================

pvpduel_quest_test.go - the PvP daily's count at the verdict

Port-only, custom. A match the duel completes counts once for each
fighter's pvp daily quest (UpdateQuestPvpMatch), inside the fighter's
door; a forfeit never completes a match, so it never counts.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
questCountingRig

A duel rig whose quest hook records the characters it counted.
================
*/
func questCountingRig(t *testing.T) (*duelRig, *recordingMatchObserver, map[int64]int) {
	t.Helper()
	r, observer := observedRig(t)
	counted := map[int64]int{}
	r.rt.UpdateQuestPvpMatch = func(c *enterworld.Character) ([]wire.Frame, bool) {
		counted[c.ID]++
		return nil, true
	}
	return r, observer, counted
}

/*
================
TestPvpDuelQuestCountsCompletedMatch

A completed 1v1 counts once for each of its two fighters, and a second
finish or the trip home counts nothing more.
================
*/
func TestPvpDuelQuestCountsCompletedMatch(t *testing.T) {
	r, observer, counted := questCountingRig(t)
	match := r.startOneVsOne(t)
	r.playToVerdict(t, match, observer)
	if len(counted) != 2 || counted[r.chars[0].ID] != 1 || counted[r.chars[1].ID] != 1 {
		t.Fatalf("counted %v, want each fighter once", counted)
	}
	r.rt.pvpDuelFinish(match, 0, r.clock.NowMs())
	r.tick(pvpDuelOverMs * time.Millisecond)
	if counted[r.chars[0].ID] != 1 || counted[r.chars[1].ID] != 1 {
		t.Fatalf("counted %v after a second finish, want each fighter once", counted)
	}
}

/*
================
TestPvpDuelQuestSkipsForfeit

A logout forfeit is not a completed match: nobody's daily counts it.
================
*/
func TestPvpDuelQuestSkipsForfeit(t *testing.T) {
	r, _, counted := questCountingRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	r.rt.pvpDuelLogoutLeave(testDivision, r.chars[1].Name)
	if match.phase != wire.PvpDuelPhaseOver {
		t.Fatalf("phase %d, want the forfeit's verdict", match.phase)
	}
	if len(counted) != 0 {
		t.Fatalf("a forfeit counted %v", counted)
	}
}
