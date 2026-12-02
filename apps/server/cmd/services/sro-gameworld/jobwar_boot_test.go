/*
===========================================================================

jobwar_boot_test.go - the Job War controller's boot and restarts

What a crash or a restart leaves (an open run, an unsettled one, a load
bonus written through but not yet flushed) and what a data file that
does not load does at boot. Driven like jobwar_test.go, whose fakes and
helpers it uses.

===========================================================================
*/
package main

import (
	"os"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/jobwar"
	pjobwar "opensro.online/server/internal/platform/jobwar"
)

/*
================
TestJobWarBootSettlesOpenRun

A run the store still holds on the road (a crash) with a hunter at 12
minutes of presence: the boot settles it as interrupted (the base
payout is written) and never spawns a Behemoth for it.
================
*/
func TestJobWarBootSettlesOpenRun(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	storeDir := t.TempDir()
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	lib, err := loadJobWarLibrary(file, nil, nil)
	if err != nil {
		t.Fatalf("library: %v", err)
	}
	const runID = "20261124-1100-test"
	ledger := jobwar.NewLedger(runID, lib.cfg, lib.cfg.Routes[jobWarTestRoute])
	ledger.Sample(0, 12*time.Minute.Milliseconds(), newFakeJobWarWorld().samples, false)
	snapshot, err := ledger.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	crashed, err := pjobwar.Open(storeDir, func() time.Time { return clock.at })
	if err != nil {
		t.Fatal(err)
	}
	crashed.SaveRun(runID, jobWarTestRoute, uint8(jobwar.PhaseRoad), snapshot)
	if err := crashed.Close(); err != nil {
		t.Fatal(err)
	}

	war, actor, _ := jobWarTestController(t, file, storeDir, clock)
	for i := 0; i < 5; i++ {
		jobWarTickAt(war, clock)
		clock.at = clock.at.Add(time.Second)
	}
	if actor.spawns != 0 {
		t.Fatalf("a Behemoth spawned for a restored run (%d)", actor.spawns)
	}
	rows := war.store.Unpaid(jobWarTestHunter)
	if len(rows) != 1 || rows[0].Kind != jobwar.PayoutHunterBase || rows[0].Reward.Gold != 100 || rows[0].RunID != runID {
		t.Fatalf("unpaid rows = %+v, want the hunter base of %s", rows, runID)
	}
	open, err := war.store.OpenRuns()
	if err != nil || len(open) != 0 {
		t.Fatalf("open runs after boot = %v (%v)", open, err)
	}
}

/*
================
TestJobWarRebootSettlesUnsettledRun

Every payout write fails, then the process dies: the run was never
stored done, so the next boot settles it and writes its rows.
================
*/
func TestJobWarRebootSettlesUnsettledRun(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	storeDir := t.TempDir()
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	setup := jobWarTestSetup(t, file, storeDir, clock)
	setup.openStore = jobWarFailingStore(1 << 20)
	war, _, _ := jobWarTestOpen(t, setup)
	runID := jobWarRunToEnd(t, war, clock)
	war.work()
	if err := war.store.Close(); err != nil {
		t.Fatal(err)
	}

	rebooted, actor, _ := jobWarTestController(t, file, storeDir, clock)
	rows := rebooted.store.Unpaid(jobWarTestHunter)
	if len(rows) != 1 || rows[0].RunID != runID || rows[0].Kind != jobwar.PayoutHunterBase {
		t.Fatalf("rows after the reboot = %+v", rows)
	}
	if jobWarStoredOpen(t, rebooted, runID) || actor.spawns != 0 {
		t.Fatalf("after the reboot: stored open %v, spawns %d", jobWarStoredOpen(t, rebooted, runID), actor.spawns)
	}
}

/*
================
jobWarSeedOpenRun

Stores runID as a crashed run on the road (the store left open), with
the fake world's hunter at 12 minutes of presence under the config of
file.
================
*/
func jobWarSeedOpenRun(t *testing.T, file, storeDir, runID string, clock *jobWarTestClock) {
	t.Helper()
	lib, err := loadJobWarLibrary(file, nil, nil)
	if err != nil {
		t.Fatalf("library: %v", err)
	}
	ledger := jobwar.NewLedger(runID, lib.cfg, lib.cfg.Routes[jobWarTestRoute])
	ledger.Sample(0, 12*time.Minute.Milliseconds(), newFakeJobWarWorld().samples, false)
	snapshot, err := ledger.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	crashed, err := pjobwar.Open(storeDir, func() time.Time { return clock.at })
	if err != nil {
		t.Fatal(err)
	}
	crashed.SaveRun(runID, jobWarTestRoute, uint8(jobwar.PhaseRoad), snapshot)
	if err := crashed.Close(); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestJobWarBadDataFileBootsIdle

A data file that does not load never stops the boot: the event stays
idle (no scheduled run, no start), status names the load error, and a
crashed run waits for its rewards. A reload of the fixed file loads it;
the store goroutine then restores the ledgers (the crashed run settles
with the file's rewards) and a start runs again.
================
*/
func TestJobWarBadDataFileBootsIdle(t *testing.T) {
	const runID = "20261124-1100-test"
	file := jobWarTestFiles(t, jobWarTestConfig)
	storeDir := t.TempDir()
	clock := &jobWarTestClock{at: jobWarTestClockAt(t, "19:49:30")}
	jobWarSeedOpenRun(t, file, storeDir, runID, clock)
	broken := strings.Replace(jobWarTestConfig, `"radius": 600`, `"radius": -5`, 1)
	if err := os.WriteFile(file, []byte(broken), 0o644); err != nil {
		t.Fatal(err)
	}

	war, actor, _ := jobWarTestController(t, file, storeDir, clock)
	if reply := jobWarGMSays(t, war, clock, jobWarOpStatus, 0); !strings.Contains(reply, "not loaded") || !strings.Contains(reply, "radius") {
		t.Fatalf("status = %q, want the load error named", reply)
	}
	for _, at := range []string{"19:50:00", "20:00:00", "20:01:00"} {
		clock.at = jobWarTestClockAt(t, at)
		jobWarTickAt(war, clock)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpStart, 0); !strings.Contains(reply, "refused") {
		t.Fatalf("start with no data file = %q", reply)
	}
	if actor.spawns != 0 || war.run != nil {
		t.Fatalf("an idle event ran (spawns %d)", actor.spawns)
	}
	if rows := war.store.Unpaid(jobWarTestHunter); len(rows) != 0 {
		t.Fatalf("the crashed run settled without its rewards: %+v", rows)
	}

	if err := os.WriteFile(file, []byte(jobWarTestConfig), 0o644); err != nil {
		t.Fatal(err)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpReload, 0); !strings.Contains(reply, "reloaded") {
		t.Fatalf("reload of the fixed file = %q", reply)
	}
	war.work()
	rows := war.store.Unpaid(jobWarTestHunter)
	if len(rows) != 1 || rows[0].RunID != runID || rows[0].Kind != jobwar.PayoutHunterBase || rows[0].Reward.Gold != 100 {
		t.Fatalf("rows after the reload = %+v, want the crashed run's hunter base", rows)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpStart, 0); !strings.Contains(reply, "started") {
		t.Fatalf("start after the reload = %q", reply)
	}
	clock.at = clock.at.Add(time.Second)
	if jobWarTickAt(war, clock); actor.spawns != 1 {
		t.Fatalf("spawns after the start = %d, want 1", actor.spawns)
	}
}

/*
================
TestJobWarThiefSaleSurvivesACrash

A thief's sale is written through, then the process dies before the
next flush (the stored ledger holds no sale). The reboot replays it:
the cut run settles with the thief's row for those two stars, and a
sale on the restored run (inside its new window) issues only what it
adds, under the next sequence.
================
*/
func TestJobWarThiefSaleSurvivesACrash(t *testing.T) {
	config := strings.Replace(jobWarTestConfig, `"rewards": {`, `"rewards": {`+jobWarTestSaleRewards, 1)
	file := jobWarTestFiles(t, config)
	storeDir := t.TempDir()
	clock := &jobWarTestClock{at: jobWarTestClockAt(t, "12:00:00")}
	war, _, _ := jobWarTestController(t, file, storeDir, clock)
	jobWarGMSays(t, war, clock, jobWarOpStart, 0)
	for i := 0; i < 3; i++ {
		clock.at = clock.at.Add(time.Second)
		jobWarTickAt(war, clock)
	}
	thief := jobWarTestThiefEngaged(t, war)
	runID := war.run.ID
	// The store goroutine's flush: the run is stored on the road, no sale.
	war.work()
	(jobWarHooks{war: war}).GoodsSold(thief, runID, 2*jobwar.MicroStarsPerStar, clock.at)

	// The crash: no flush, no Close; a new process opens the same store.
	clock.at = clock.at.Add(time.Minute)
	rebooted, _, _ := jobWarTestController(t, file, storeDir, clock)
	rows := thiefSaleRows(rebooted, runID)
	if len(rows) != 1 || rows[0].Seq != 1 || rows[0].Reward != (jobwar.Reward{Gold: 24_000_000, Honor: 4}) {
		t.Fatalf("thief rows after the reboot %+v, want the replayed two stars", rows)
	}
	(jobWarHooks{war: rebooted}).GoodsSold(thief, runID, jobwar.MicroStarsPerStar, clock.at)
	rows = thiefSaleRows(rebooted, runID)
	if len(rows) != 2 || rows[1].Seq != 2 || rows[1].Reward != (jobwar.Reward{Gold: 12_000_000, Honor: 2}) {
		t.Fatalf("thief rows after a late sale %+v, want seq 2 for the one star it adds", rows)
	}
}
