package main

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/jobwar"
)

func TestJobWarChatCommands(t *testing.T) {
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, actor, _ := jobWarTestController(t, jobWarTestFiles(t, jobWarTestConfig), t.TempDir(), clock)
	game := &gameplayPlane{jobWar: war}
	if game.caravanCommand("other", "GM", 7, "start") == "" {
		t.Fatal("wrong division")
	}
	send := func(op string) {
		if msg := game.caravanCommand(jobWarTestDivision, "GM", 7, op); msg != "" {
			t.Fatal(msg)
		}
		clock.at = clock.at.Add(time.Second)
		jobWarTickAt(war, clock)
	}
	send("start")
	if !war.isLive() || actor.spawns != 1 {
		t.Fatal("start")
	}
	first := war.run
	send("start")
	if war.run != first || actor.spawns != 1 {
		t.Fatal("duplicate start")
	}
	send("restart")
	if first.Phase != jobwar.PhaseDone || !war.isLive() || war.run.ID == first.ID || actor.spawns != 2 || !war.known(first.ID) {
		t.Fatal("restart did not preserve the old ledger and replace the run")
	}
	send("stop")
	send("stop")
	if war.isLive() || actor.spawns != 2 {
		t.Fatal("stop")
	}
	send("restart")
	if !war.isLive() || actor.spawns != 3 {
		t.Fatal("restart when idle")
	}
}
