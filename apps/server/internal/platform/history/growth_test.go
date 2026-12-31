/*
===========================================================================

growth_test.go - the hourly sums of what a character earned

===========================================================================
*/
package history

import (
	"path/filepath"
	"testing"
	"time"
)

// growthHour is a full hour, so minutes added to it stay in one row.
var growthHour = time.UnixMilli(0).Add(500_000 * time.Hour)

/*
================
growthRow

The one row of a character at a level in an hour; zero when there is none.
================
*/
func growthRow(t *testing.T, j *Journal, character int64, hour time.Time, level int64) Growth {
	t.Helper()
	g := Growth{CharacterID: character, Level: level}
	rows, err := j.db.Query(`SELECT character,gains,exp,exp_lost,skill_exp,skill_points,most_levels,balance
 FROM growth WHERE character_id=? AND hour=? AND level=?`, character, hour.UnixMilli(), level)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		if err := rows.Scan(&g.Character, &g.Gains, &g.Exp, &g.ExpLost, &g.SkillExp, &g.SkillPoints, &g.MostLevels, &g.Balance); err != nil {
			t.Fatal(err)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return g
}

/*
================
TestGrowthSumsAnHourAcrossCheckpoints

Gains of one hour and level are one row, also when a checkpoint falls between
them. Another level is another row, and the balance is the last one.
================
*/
func TestGrowthSumsAnHourAcrossCheckpoints(t *testing.T) {
	j := testJournal(t)
	now := growthHour.Add(30 * time.Minute)
	gain := func(at time.Duration, g Growth) {
		g.CharacterID, g.Character = 7, "Hero"
		j.RecordGrowth(growthHour.Add(at), g)
	}
	gain(time.Minute, Growth{Level: 41, Exp: 100, SkillExp: 900, SkillPoints: 2, Balance: 12})
	gain(2*time.Minute, Growth{Level: 41, ExpLost: 30, Balance: 12})
	if err := j.checkpoint(now.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	gain(20*time.Minute, Growth{Level: 41, Exp: 50, SkillExp: 400, SkillPoints: 1, Balance: 5})
	gain(21*time.Minute, Growth{Level: 44, Exp: 9000, MostLevels: 3, Balance: 5})
	if err := j.checkpoint(now.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	want := Growth{CharacterID: 7, Character: "Hero", Level: 41, Gains: 3, Exp: 150, ExpLost: 30, SkillExp: 1300, SkillPoints: 3, Balance: 5}
	if got := growthRow(t, j, 7, growthHour, 41); got != want {
		t.Fatalf("level 41 row %+v, want %+v", got, want)
	}
	want = Growth{CharacterID: 7, Character: "Hero", Level: 44, Gains: 1, Exp: 9000, MostLevels: 3, Balance: 5}
	if got := growthRow(t, j, 7, growthHour, 44); got != want {
		t.Fatalf("level 44 row %+v, want %+v", got, want)
	}
}

/*
================
TestGrowthOutlivesAFailedCheckpoint

What a failed checkpoint took goes into the next one, together with what came
in after it.
================
*/
func TestGrowthOutlivesAFailedCheckpoint(t *testing.T) {
	j := testJournal(t)
	j.RecordGrowth(growthHour, Growth{CharacterID: 7, Level: 41, SkillPoints: 2, Balance: 12})
	if _, err := j.db.Exec(`ALTER TABLE growth RENAME TO away`); err != nil {
		t.Fatal(err)
	}
	if err := j.checkpoint(growthHour.UnixMilli()); err == nil {
		t.Fatal("a checkpoint without its table succeeded")
	}
	if _, err := j.db.Exec(`ALTER TABLE away RENAME TO growth`); err != nil {
		t.Fatal(err)
	}
	j.RecordGrowth(growthHour, Growth{CharacterID: 7, Level: 41, SkillPoints: 1, Balance: 13})
	if err := j.checkpoint(growthHour.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	if got := growthRow(t, j, 7, growthHour, 41); got.SkillPoints != 3 || got.Gains != 2 || got.Balance != 13 {
		t.Fatalf("after a failed checkpoint the row is %+v, want 3 skill points in 2 gains, 13 held", got)
	}
}

/*
================
TestGrowthRowsGoByAgeOnly
================
*/
func TestGrowthRowsGoByAgeOnly(t *testing.T) {
	j := testJournal(t)
	j.RecordGrowth(growthHour, Growth{CharacterID: 7, Level: 41, SkillPoints: 2})
	for _, step := range []struct {
		age  time.Duration
		want int64
	}{{growthRetention, 1}, {growthRetention + time.Millisecond, 0}} {
		if err := j.checkpoint(growthHour.Add(step.age).UnixMilli()); err != nil {
			t.Fatal(err)
		}
		if got := growthRow(t, j, 7, growthHour, 41).Gains; got != step.want {
			t.Fatalf("at age %v the row holds %d gains, want %d", step.age, got, step.want)
		}
	}
}

/*
================
TestClosingWritesTheLastGrowth

A clean stop loses nothing, and the next start reads the same table.
================
*/
func TestClosingWritesTheLastGrowth(t *testing.T) {
	path := filepath.Join(t.TempDir(), "history.sqlite")
	j, err := Open(path, "gameworld", "d1", "test")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	j.RecordGrowth(now, Growth{CharacterID: 7, Level: 41, SkillPoints: 2})
	if err := j.Close(); err != nil {
		t.Fatal(err)
	}
	if j, err = Open(path, "gameworld", "d1", "test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = j.Close() })
	if got := growthRow(t, j, 7, now.Truncate(time.Hour), 41); got.SkillPoints != 2 {
		t.Fatalf("after a restart the row is %+v, want 2 skill points", got)
	}
}
