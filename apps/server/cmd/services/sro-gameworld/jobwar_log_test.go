/*
===========================================================================

jobwar_log_test.go - every end of a job war run says why in the log

Port-only, not native (SRO_JOB_WAR). A lost Behemoth or a run past its
budget is a fault and logs at Warn with where it was; a GM stop, a
shutdown, an arrival and the end of the road are the plan and log at
Info.

===========================================================================
*/
package main

import (
	"strings"
	"testing"
	"time"

	log "github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"

	"opensro.online/server/internal/game/jobwar"
)

/*
================
jobWarLogEntry

The first job war log entry whose message holds want; nil if none.
================
*/
func jobWarLogEntry(hook *logtest.Hook, want string) *log.Entry {
	for _, entry := range hook.AllEntries() {
		if strings.Contains(entry.Message, want) {
			return entry
		}
	}
	return nil
}

/*
================
jobWarStartedRun

A GM-started run ticked onto the road: the Behemoth spawned and its
position tracked.
================
*/
func jobWarStartedRun(t *testing.T, at time.Time) (*jobWar, *fakeJobWarActor, *jobWarTestClock) {
	t.Helper()
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: at}
	war, actor, _ := jobWarTestController(t, file, t.TempDir(), clock)
	jobWarGMSays(t, war, clock, jobWarOpStart, 0)
	for i := 0; i < 3 && (war.run == nil || war.run.GID == 0); i++ {
		clock.at = clock.at.Add(time.Second)
		jobWarTickAt(war, clock)
	}
	if war.run == nil || war.run.GID == 0 || war.run.Phase != jobwar.PhaseRoad {
		t.Fatal("the GM-started run is not on the road")
	}
	return war, actor, clock
}

/*
================
TestJobWarLogsWhyARunEnds

A Behemoth the simulation lost: a Warn naming the reason, the gid, the
last tracked position and the waypoint walked to. A GM stop: an Info
naming the reason. A run to its end: an Info for the arrival and one for
the end of the road.
================
*/
func TestJobWarLogsWhyARunEnds(t *testing.T) {
	hook := logtest.NewGlobal()
	defer hook.Reset()

	war, actor, clock := jobWarStartedRun(t, time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC))
	gid := war.run.GID
	delete(actor.hp, gid)
	clock.at = clock.at.Add(time.Second)
	jobWarTickAt(war, clock)
	lost := jobWarLogEntry(hook, "run interrupted (lost)")
	if lost == nil {
		t.Fatal("no log line for the lost Behemoth")
	}
	if lost.Level != log.WarnLevel || lost.Data["gid"] != gid || !strings.Contains(lost.Message, "walking to waypoint") ||
		!strings.Contains(lost.Message, "region") {
		t.Fatalf("lost Behemoth logged at %s: %q %v", lost.Level, lost.Message, lost.Data)
	}

	hook.Reset()
	war, _, clock = jobWarStartedRun(t, time.Date(2026, time.November, 24, 13, 0, 0, 0, time.UTC))
	clock.at = clock.at.Add(time.Second)
	jobWarGMSays(t, war, clock, jobWarOpStop, 0)
	stop := jobWarLogEntry(hook, "run interrupted (stop)")
	if stop == nil || stop.Level != log.InfoLevel {
		t.Fatalf("GM stop logged as %+v", stop)
	}

	hook.Reset()
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock = &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	war, _, _ = jobWarTestController(t, file, t.TempDir(), clock)
	jobWarRunToEnd(t, war, clock)
	for _, want := range []string{"run arrived", "run ended"} {
		if entry := jobWarLogEntry(hook, want); entry == nil || entry.Level != log.InfoLevel {
			t.Errorf("%q logged as %+v", want, entry)
		}
	}
}
