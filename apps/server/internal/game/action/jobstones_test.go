/*
===========================================================================

jobstones_test.go - Shining Stones by job honor (SRO_JOB_EQUIPMENT)

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/jobhonor"
)

/*
================
stoneTestRig

A character of a job and level with room in the bag, on a server with job
honor and job gear, whose draws come out at draw.
================
*/
func stoneTestRig(t *testing.T, job, level uint8, draw int) (*Runtime, *enterworld.Character) {
	t.Helper()
	c := testCharacter()
	c.AccountID = "stone-account"
	c.Job = domain.CharacterJob{Type: job, Grade: level, Alias: "Alias"}
	items := testItems()
	for i, grade := range "ABCDE" {
		code := "ITEM_TRADE_MATERIAL_LIGHTSTONE_" + string(grade)
		items[code] = &enterworld.ItemRef{RefObjID: uint32(9300 + i), Codename: code, TypeIDs: [4]int64{3, 3, 11, 12}}
	}
	rt, _ := newTestRuntime(c, items)
	ledger, err := jobhonor.Open(t.TempDir(), func() time.Time { return stoneTestDay })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ledger.Close() })
	rt.JobHonor, rt.JobGear = ledger, true
	rt.jobStones.roll = func(int) int { return draw }
	rt.characterAdmissions.Store(simulation.WorldKey(testDivision, c.Name), populationAdmission{division: testDivision, name: c.Name})
	return rt, c
}

var stoneTestDay = time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)

/*
================
stonesOf

The Shining Stones in c's bag, by grade.
================
*/
func stonesOf(c *enterworld.Character) map[string]int64 {
	const prefix = "ITEM_TRADE_MATERIAL_LIGHTSTONE_"
	stones := map[string]int64{}
	for _, row := range c.MissionInventory {
		if len(row.Codename) == len(prefix)+1 && row.Codename[:len(prefix)] == prefix {
			stones[row.Codename[len(prefix):]] += row.StackCount
		}
	}
	return stones
}

/*
================
TestJobHonorPaysShiningStones

A stone for each hundred points kept, and the rest is the chance of one more.
The tick pays, and pays once.
================
*/
func TestJobHonorPaysShiningStones(t *testing.T) {
	for _, tc := range []struct {
		points, draw int
		want         int64
	}{{250, 49, 3}, {250, 50, 2}, {20, 19, 1}, {20, 20, 0}, {200, 0, 2}} {
		rt, c := stoneTestRig(t, domain.JobThief, 3, tc.draw)
		if kept := rt.awardJobHonor(c.AccountID, c.ID, domain.JobThief, tc.points, stoneTestDay); kept != tc.points {
			t.Fatalf("kept %d of %d", kept, tc.points)
		}
		if got := stonesOf(c); len(got) != 0 {
			t.Fatalf("paid before the tick: %v", got)
		}
		rt.advanceJobStones()
		rt.advanceJobStones()
		if got := stonesOf(c)["B"]; got != tc.want {
			t.Fatalf("%d points at a draw of %d: %d stones, want %d", tc.points, tc.draw, got, tc.want)
		}
	}
}

/*
================
TestShiningStonesFollowTheHonorCap

Points over the account's day are not kept, so they pay nothing.
================
*/
func TestShiningStonesFollowTheHonorCap(t *testing.T) {
	rt, c := stoneTestRig(t, domain.JobHunter, 7, 99)
	for range 6 {
		rt.awardJobHonor(c.AccountID, c.ID, domain.JobHunter, 250, stoneTestDay)
	}
	rt.advanceJobStones()
	if got := stonesOf(c)["E"]; got != 8 {
		t.Fatalf("a full day paid %d stones, want 8: two for each of its four runs", got)
	}
}

/*
================
TestWhoGetsNoShiningStones

A trader has no gear, the switch may be off, and a character who left the job
since then is not paid for it.
================
*/
func TestWhoGetsNoShiningStones(t *testing.T) {
	for name, change := range map[string]func(rt *Runtime, c *enterworld.Character) uint8{
		"trader": func(_ *Runtime, c *enterworld.Character) uint8 {
			c.Job.Type = domain.JobTrader
			return domain.JobTrader
		},
		"switch off": func(rt *Runtime, _ *enterworld.Character) uint8 { rt.JobGear = false; return domain.JobThief },
		"other job":  func(_ *Runtime, c *enterworld.Character) uint8 { c.Job.Type = domain.JobHunter; return domain.JobThief },
		"AI thief":   func(_ *Runtime, c *enterworld.Character) uint8 { c.RuntimeOnly = true; return domain.JobThief },
	} {
		rt, c := stoneTestRig(t, domain.JobThief, 3, 0)
		job := change(rt, c)
		if kept := rt.awardJobHonor(c.AccountID, c.ID, job, 200, stoneTestDay); kept != 200 {
			t.Fatalf("%s: kept %d", name, kept)
		}
		rt.advanceJobStones()
		if got := stonesOf(c); len(got) != 0 {
			t.Fatalf("%s: paid %v", name, got)
		}
	}
}
