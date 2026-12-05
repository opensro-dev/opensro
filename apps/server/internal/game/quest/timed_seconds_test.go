/*
===========================================================================

timed_seconds_test.go - timed quests count in-world seconds

A quest's time limit runs only while its holder is in the world: the
seconds left are kept in the record and resumed at the next entry
(#5740). The holder's tick takes one second off per second; offline
time is never spent. At zero the quest aborts and says its time-out
words.

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
TestTimedQuestCountsOnlyInWorldSeconds

A 30-second timed quest survives 29 in-world seconds with one second
left and aborts on the 30th, saying its time-out words. A record saved
by an older binary (whole minutes, no seconds) resumes with its saved
minutes converted to seconds instead of reading expired.
================
*/
func TestTimedQuestCountsOnlyInWorldSeconds(t *testing.T) {
	clientdata.RequireGameData(t)
	rt := testRuntime(t)
	base, _ := rt.Defs.ByCodename("QSP_ALL_POTION_1")
	def := *base
	def.TimeLimitSeconds = 30
	def.TimeoutSymbol = "SN_TIMEOUT"
	def.KindByte = 1
	rt.Defs.byRefID[def.RefID] = &def
	rt.Defs.byCodename[def.Codename] = &def
	c := questCharacter()
	if _, err := rt.StartQuest(c, def.Codename); err != nil {
		t.Fatal(err)
	}
	if got := c.ActiveQuests[0].RemainingSeconds; got != 30 {
		t.Fatalf("accepted timed quest holds %d seconds, want 30", got)
	}
	for second := 0; second < 29; second++ {
		rt.AdvanceSecond(c)
	}
	if len(c.ActiveQuests) != 1 || c.ActiveQuests[0].RemainingSeconds != 1 {
		t.Fatalf("after 29 in-world seconds: %+v", c.ActiveQuests)
	}
	frames := rt.AdvanceSecond(c)
	if len(c.ActiveQuests) != 0 {
		t.Fatal("timed quest survived its last second")
	}
	said := false
	for _, frame := range frames {
		if frame.Opcode == 0x36bf {
			said = true
		}
	}
	if !said {
		t.Fatal("timeout said no time-out words")
	}
	legacy := questCharacter()
	if _, err := rt.StartQuest(legacy, def.Codename); err != nil {
		t.Fatal(err)
	}
	legacy.ActiveQuests[0].RemainingSeconds = 0
	legacy.ActiveQuests[0].RemainingMinutes = 2
	rt.AdvanceSecond(legacy)
	if legacy.ActiveQuests[0].RemainingSeconds != 119 || legacy.ActiveQuests[0].RemainingMinutes != 0 {
		t.Fatalf("legacy minutes did not resume as seconds: %+v", legacy.ActiveQuests[0])
	}
	if frames := rt.AdvanceSecond(legacy); len(frames) != 0 && legacy.ActiveQuests[0].RemainingSeconds != 118 {
		t.Fatalf("resumed timer stalled: %+v", legacy.ActiveQuests[0])
	}
}
