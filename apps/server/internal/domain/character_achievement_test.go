/*
===========================================================================

character_achievement_test.go - the achievement state rules (#3502)

Progress starts nil, advances one at a time up to the required
value and caps there, completions record once, and a clone detaches
from the source so two copies never share progress.

===========================================================================
*/
package domain

import "testing"

/*
================
TestAchievementAdvanceCapsAtRequired

An untracked character carries no state; advancing creates it,
counts up to the required value and holds there.
================
*/
func TestAchievementAdvanceCapsAtRequired(t *testing.T) {
	var c Character
	if got := c.AchievementProgressFor(26); got != 0 {
		t.Fatalf("untouched progress = %d, want 0", got)
	}
	if c.Achievements != nil {
		t.Fatal("a read created achievement state")
	}
	for want := uint32(1); want <= 3; want++ {
		if got := c.AdvanceAchievement(26, 3); got != want {
			t.Fatalf("advance = %d, want %d", got, want)
		}
	}
	if got := c.AdvanceAchievement(26, 3); got != 3 {
		t.Fatalf("advance past required = %d, want the cap 3", got)
	}
	if got := c.AdvanceAchievement(27, 1); got != 1 {
		t.Fatalf("second condition advance = %d, want 1", got)
	}
	if got := c.AchievementProgressFor(27); got != 1 {
		t.Fatalf("second condition progress = %d, want 1", got)
	}
}

/*
================
TestAchievementCompletionRecordsOnce

Completion reports whether this call completed the achievement;
a second completion neither reports nor duplicates the id.
================
*/
func TestAchievementCompletionRecordsOnce(t *testing.T) {
	var c Character
	if c.AchievementCompleted(13) {
		t.Fatal("an untouched character completed an achievement")
	}
	if !c.CompleteAchievement(13) {
		t.Fatal("the first completion did not report")
	}
	if c.CompleteAchievement(13) {
		t.Fatal("the second completion reported")
	}
	if got := len(c.Achievements.Completed); got != 1 {
		t.Fatalf("completed rows = %d, want 1", got)
	}
	if !c.AchievementCompleted(13) {
		t.Fatal("the completed achievement does not read back")
	}
}

/*
================
TestAchievementCloneDetaches

Advancing a clone must not move the source's progress: the state
is a detached copy, not a shared pointer.
================
*/
func TestAchievementCloneDetaches(t *testing.T) {
	var source Character
	source.AdvanceAchievement(26, 10)
	source.CompleteAchievement(13)
	clone := CloneCharacter(&source)
	clone.AdvanceAchievement(26, 10)
	if got := source.AchievementProgressFor(26); got != 1 {
		t.Fatalf("source progress after clone advance = %d, want 1", got)
	}
	if got := clone.AchievementProgressFor(26); got != 2 {
		t.Fatalf("clone progress = %d, want 2", got)
	}
	clone.CompleteAchievement(14)
	if source.AchievementCompleted(14) {
		t.Fatal("the source gained the clone's completion")
	}
}
