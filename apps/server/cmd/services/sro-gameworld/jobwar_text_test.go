/*
===========================================================================

jobwar_text_test.go - what players and GMs read of a job war run

Port-only, not native (SRO_JOB_WAR). Players read the event as the
caravan, named after its drawn animal once it departs, and the road by
its title; no run id, no waypoint
count, no route key or "Job War" reaches them. The GM's start and stop
replies are as plain; /jobwar status keeps its technical details.

===========================================================================
*/
package main

import (
	"strings"
	"testing"
	"time"
)

// jobWarTestTitle is the route title the titled test config gives the
// test road.
const jobWarTestTitle = "Alpha to Omega"

/*
================
TestJobWarNoticesAreForPlayers

A scheduled run of a titled road: every shard notice names the caravan,
those after the departure its drawn animal, the announcements the
road's title, and none carries the run
id, the route key or the feature's internal name.
================
*/
func TestJobWarNoticesAreForPlayers(t *testing.T) {
	config := strings.Replace(jobWarTestConfig, `"file": "routes/test.json",`, `"file": "routes/test.json", "title": "`+jobWarTestTitle+`",`, 1)
	file := jobWarTestFiles(t, config)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 19, 49, 30, 0, time.UTC)}
	war, _, world := jobWarTestController(t, file, t.TempDir(), clock)
	runID := jobWarRunToEnd(t, war, clock)
	if len(world.announced) == 0 {
		t.Fatal("no notice")
	}
	departed := false
	for _, notice := range world.announced {
		if !strings.Contains(notice, "caravan") {
			t.Errorf("notice %q does not name the caravan", notice)
		}
		departed = departed || strings.Contains(notice, "has left")
		if departed && !strings.Contains(notice, "The "+jobWarTestAnimal+" caravan") {
			t.Errorf("notice %q after the departure does not name the %s caravan", notice, jobWarTestAnimal)
		}
		for _, internal := range []string{runID, "Job War", "test road", "waypoint", "region"} {
			if strings.Contains(notice, internal) {
				t.Errorf("notice %q shows %q", notice, internal)
			}
		}
	}
	if !strings.Contains(world.announced[0], jobWarTestTitle) {
		t.Errorf("first announcement %q does not name the road %q", world.announced[0], jobWarTestTitle)
	}
}

/*
================
TestJobWarGMStartStopReplies

The GM's start and stop answers name the caravan and the road's title,
nothing technical. The untitled test road reads as its key title-cased.
================
*/
func TestJobWarGMStartStopReplies(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, _, _ := jobWarTestController(t, file, t.TempDir(), clock)
	if reply := jobWarGMSays(t, war, clock, jobWarOpStart, 0); reply != "Caravan started: Test." {
		t.Fatalf("start reply = %q", reply)
	}
	clock.at = clock.at.Add(time.Second)
	if reply := jobWarGMSays(t, war, clock, jobWarOpStop, 0); reply != "Caravan stopped: Test; it settles with what was acquired." {
		t.Fatalf("stop reply = %q", reply)
	}
}

/*
================
TestJobWarGMForcesTheAnimal

/jobwar animal N forces the next caravans' animal (1-based in
monster.JobWarActors) and names it; 0 draws again; a count past the
table is refused and changes nothing.
================
*/
func TestJobWarGMForcesTheAnimal(t *testing.T) {
	file := jobWarTestFiles(t, jobWarTestConfig)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, actor, _ := jobWarTestController(t, file, t.TempDir(), clock)
	if reply := jobWarGMSays(t, war, clock, jobWarOpAnimal, 4); reply != "Job War: the next caravans are the Rhinoceros." || actor.forced != 23257 {
		t.Fatalf("animal 4: reply %q, forced %d", reply, actor.forced)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpAnimal, 9); reply != "Job War: animal: 0 (drawn) or 1-4." || actor.forced != 23257 {
		t.Fatalf("animal 9: reply %q, forced %d", reply, actor.forced)
	}
	if reply := jobWarGMSays(t, war, clock, jobWarOpAnimal, 0); reply != "Job War: the next caravans draw their animal." || actor.forced != 0 {
		t.Fatalf("animal 0: reply %q, forced %d", reply, actor.forced)
	}
}
