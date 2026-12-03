/*
===========================================================================

jobwar_gm_test.go - the Job War GM console (/LOADMONSTER of ref 22476)

Driven like jobwar_test.go (whose fakes and helpers it uses): each GM
op goes through the GM carrier and is answered by the next tick.

===========================================================================
*/
package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

/*
================
TestJobWarGMStartRefusedWhileLive

A GM start runs the next route at once; a second start while it walks
is refused, and the GM is told either way.
================
*/
func TestJobWarGMStartRefusedWhileLive(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, actor, _ := jobWarTestController(t, file, t.TempDir(), clock)
	if reply := jobWarGMSays(t, war, clock, jobWarOpStart, 0); !strings.Contains(reply, "started") {
		t.Fatalf("start reply = %q", reply)
	}
	clock.at = clock.at.Add(time.Second)
	if reply := jobWarGMSays(t, war, clock, jobWarOpStart, 1); !strings.Contains(reply, "refused") {
		t.Fatalf("second start reply = %q", reply)
	}
	if actor.spawns != 1 {
		t.Fatalf("spawns = %d, want 1", actor.spawns)
	}
}

/*
================
TestJobWarGMReloadInvalidKeepsConfig

A reload of a file that does not parse is refused and named to the GM;
the config in force stays.
================
*/
func TestJobWarGMReloadInvalidKeepsConfig(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, _, _ := jobWarTestController(t, file, t.TempDir(), clock)
	broken := strings.Replace(jobWarTestConfig, `"radius": 600`, `"radius": -5`, 1)
	if err := os.WriteFile(file, []byte(broken), 0o644); err != nil {
		t.Fatal(err)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpReload, 0); !strings.Contains(reply, "refused") {
		t.Fatalf("reload reply = %q", reply)
	}
	if got := war.config().Radius; got != 600 {
		t.Fatalf("radius after a refused reload = %v, want 600", got)
	}
}

/*
================
TestJobWarGMReplies

status, who and a tune each answer the GM; the tune reaches the switch
it names.
================
*/
func TestJobWarGMReplies(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, actor, _ := jobWarTestController(t, file, t.TempDir(), clock)
	if reply := jobWarGMSays(t, war, clock, jobWarOpStatus, 0); !strings.Contains(reply, "no run") {
		t.Fatalf("idle status = %q", reply)
	}
	jobWarGMSays(t, war, clock, jobWarOpStart, 0)
	for i := 0; i < 4; i++ {
		clock.at = clock.at.Add(time.Second)
		jobWarTickAt(war, clock)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpStatus, 0); !strings.Contains(reply, jobWarTestRoute) {
		t.Fatalf("status = %q", reply)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpWho, 0); !strings.Contains(reply, "Hunter") {
		t.Fatalf("who = %q", reply)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpTuneDamage, 25); !strings.Contains(reply, "25") || actor.damagePct != 25 {
		t.Fatalf("tune damage = %q, switch %d", reply, actor.damagePct)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpTuneRadius, 30); !strings.Contains(reply, "300") || war.config().Radius != 300 {
		t.Fatalf("tune radius = %q, radius %v", reply, war.config().Radius)
	}
}

/*
================
TestJobWarGMReloadRefusedWhileLive

A reload while a run is live is refused and says why: the file's new
radius and damage stay out (the shard switches and the rules under the
live run do not move). Once the run is stopped the same file loads.
================
*/
func TestJobWarGMReloadRefusedWhileLive(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, actor, _ := jobWarTestController(t, file, t.TempDir(), clock)
	jobWarGMSays(t, war, clock, jobWarOpStart, 0)
	damage := actor.damagePct
	retuned := strings.Replace(jobWarTestConfig, `"radius": 600`, `"radius": 700, "load": {"damagePct": 33}`, 1)
	if err := os.WriteFile(file, []byte(retuned), 0o644); err != nil {
		t.Fatal(err)
	}
	clock.at = clock.at.Add(time.Second)
	if reply := jobWarGMSays(t, war, clock, jobWarOpReload, 0); !strings.Contains(reply, "refused") || !strings.Contains(reply, "live") {
		t.Fatalf("reload while live = %q, want refused because a run is live", reply)
	}
	if got := war.config().Radius; got != 600 || actor.damagePct != damage {
		t.Fatalf("after a refused reload: radius %v, damage switch %d (want 600, %d)", got, actor.damagePct, damage)
	}
	clock.at = clock.at.Add(time.Second)
	jobWarGMSays(t, war, clock, jobWarOpStop, 0)
	clock.at = clock.at.Add(time.Second)
	if reply := jobWarGMSays(t, war, clock, jobWarOpReload, 0); !strings.Contains(reply, "reloaded") {
		t.Fatalf("reload with no run = %q", reply)
	}
	if got := war.config().Radius; got != 700 || actor.damagePct != 33 {
		t.Fatalf("after the reload: radius %v, damage switch %d (want 700, 33)", got, actor.damagePct)
	}
}
