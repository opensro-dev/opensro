/*
===========================================================================

duel_test.go - the duel bot's frame reading and the run's checks

The events are encoded by the server's own wire functions, so a layout
change on either side fails here instead of in a live run.

===========================================================================
*/

package main

import (
	"io"
	"math"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

/*
================
TestDecodeDuelEventsRoundTrip
================
*/
func TestDecodeDuelEventsRoundTrip(t *testing.T) {
	at := time.Unix(100, 0)
	state, err := decodeDuelEvent(wire.EncodePvpDuelState(wire.PvpDuelState{
		Mode: 2, Phase: wire.PvpDuelPhaseFight, Round: 3, Ours: 2, Theirs: 1, PhaseLeftMs: 41_000,
		Region: 0x6A9C, X: 120.5, Z: 900.25, Radius: 50,
		Fighters: []wire.PvpDuelFighter{{Side: 0, Name: "Mine", Rating: 1016}, {Side: 1, Name: "Foe", Rating: 984}},
	}), at)
	if err != nil {
		t.Fatal(err)
	}
	if state.Kind != duelKindState || state.Round != 3 || state.Ours != 2 || state.Theirs != 1 || state.PhaseLeftMs != 41_000 {
		t.Fatalf("state = %+v", state)
	}
	if state.Center == nil || state.Center.Region != 0x6A9C || state.Center.X != 120.5 || state.Center.Z != 900.25 || state.Radius != 50 {
		t.Fatalf("centre = %+v radius %d", state.Center, state.Radius)
	}
	if names := theirNames(state); len(names) != 1 || names[0] != "Foe" {
		t.Fatalf("opponents = %v", names)
	}
	own := wire.PvpDuelBoardRow{Rank: 4, Name: "Mine", Level: 20, Rating: 1016, Wins: 1}
	board, err := decodeDuelEvent(wire.EncodePvpDuelBoard(wire.PvpDuelBoardPage{
		Mode: 1, Pages: 1, Total: 4, Rows: []wire.PvpDuelBoardRow{{Rank: 1, Name: "Top", Level: 30, Rating: 1100, Wins: 5, Losses: 1}}, Own: &own,
	}), at)
	if err != nil {
		t.Fatal(err)
	}
	if board.Total != 4 || len(board.Rows) != 1 || board.Rows[0].Name != "Top" || board.Own == nil || board.Own.Rating != 1016 {
		t.Fatalf("board = %+v", board)
	}
	cases := map[string][]byte{
		duelKindStatus:  wire.EncodePvpDuelStatus(wire.PvpDuelStatusInfo{QueuedMode: 1, WaitedMs: 3000, EstimateMs: 60_000}),
		duelKindRefusal: wire.EncodePvpDuelRefusal(wire.PvpDuelRefuseLevel),
		duelKindLeash:   wire.EncodePvpDuelLeash(true, 4200),
		duelKindResult:  wire.EncodePvpDuelResult(wire.PvpDuelWin, 16, 1016),
	}
	for kind, payload := range cases {
		event, err := decodeDuelEvent(payload, at)
		if err != nil || event.Kind != kind {
			t.Fatalf("%s decoded as %+v (%v)", kind, event, err)
		}
	}
	if _, err := decodeDuelEvent(wire.EncodePvpDuelResult(wire.PvpDuelWin, 16, 1016)[:3], at); err == nil {
		t.Fatal("a cut result decoded")
	}
}

/*
================
duelPair

Two bots that played each other, the first winning.
================
*/
func duelPair() []duelBotReport {
	win, loss := wire.PvpDuelWin, wire.PvpDuelLoss
	home := 3.0
	row := func(name, foe string, outcome *uint8, delta int16, rating uint16) duelBotReport {
		return duelBotReport{
			Character: name, Role: duelRoleFight, Queued: true, Opponents: []string{foe},
			FirstPhase: wire.PvpDuelPhaseCountdown, FirstPhaseLeftMs: 29_800,
			Outcome: outcome, Delta: delta, Rating: rating, HomeUnits: &home, SawFoe: true,
			Board: &duelBoardRow{Name: name, Rating: rating},
		}
	}
	return []duelBotReport{row("A", "B", &win, 16, 1016), row("B", "A", &loss, -16, 984)}
}

/*
================
TestCheckDuelRunCatchesEachBrokenRule
================
*/
func TestCheckDuelRunCatchesEachBrokenRule(t *testing.T) {
	failed := func(bots []duelBotReport) []string {
		var names []string
		for _, check := range checkDuelRun(bots) {
			if !check.OK {
				names = append(names, check.Name)
			}
		}
		return names
	}
	if broken := failed(duelPair()); len(broken) != 0 {
		t.Fatalf("a clean match broke %v", broken)
	}
	breaks := map[string]func([]duelBotReport){
		"countdown": func(b []duelBotReport) { b[0].FirstPhase = wire.PvpDuelPhaseFight },
		"mirrored":  func(b []duelBotReport) { b[1].Outcome = b[0].Outcome },
		"elo":       func(b []duelBotReport) { b[1].Delta = 5 },
		"home":      func(b []duelBotReport) { b[0].HomeUnits = nil },
		"board":     func(b []duelBotReport) { b[0].Board.Rating = 1000 },
		"verdict":   func(b []duelBotReport) { b[0].Outcome = nil },
		"forfeit":   func(b []duelBotReport) { b[0].Role, b[0].Outcome = duelRoleLogout, nil },
		"leash":     func(b []duelBotReport) { b[1].Role = duelRoleLeash },
		"saw":       func(b []duelBotReport) { b[1].SawFoe = false },
	}
	for want, breakIt := range breaks {
		bots := duelPair()
		breakIt(bots)
		if broken := strings.Join(failed(bots), ","); !strings.Contains(broken, want) {
			t.Errorf("breaking %s failed only %q", want, broken)
		}
	}
}

/*
================
TestDuelChaseGoalStaysShortAndInside

The 2026-12-11 run: the fighter read the idle foe at its position
probe's far-east click and walked there, out of the radius. A chase
leg is short, and it ends inside the radius whatever the foe's seen
position.
================
*/
func TestDuelChaseGoalStaysShortAndInside(t *testing.T) {
	const radius = 500
	center := fromWorldXZ(100_000, 0, 100_000)
	state := duelEvent{Center: &center, Radius: radius}
	self := fromWorldXZ(100_150, 0, 100_000)
	cx, cz := center.worldXZ()
	for _, foe := range []botPos{fromWorldXZ(102_000, 0, 100_000), fromWorldXZ(100_200, 0, 100_000), fromWorldXZ(99_850, 0, 100_400)} {
		goal := duelChaseGoal(self, foe, state)
		gx, gz := goal.worldXZ()
		if leg := self.distance(goal); leg > duelChaseLeg+1e-6 {
			t.Fatalf("a chase toward %+v walks %.1f units, want at most %.0f", foe, leg, duelChaseLeg)
		}
		if out := math.Hypot(gx-cx, gz-cz); out > radius-duelLeashMargin+1e-6 {
			t.Fatalf("a chase toward %+v ends %.1f units from the centre, want inside %d", foe, out, radius)
		}
	}
	if near := fromWorldXZ(100_200, 0, 100_000); duelChaseGoal(self, near, state).distance(near) > 1e-6 {
		t.Fatal("a foe in reach of one leg is not walked to")
	}
}

/*
================
TestDuelOpening
================
*/
func TestDuelOpening(t *testing.T) {
	held := duelEvent{Kind: duelKindState, Phase: wire.PvpDuelPhaseCountdown}
	if duelOpening(held) {
		t.Fatal("loading frame started the clock")
	}
	held.PhaseLeftMs = 30_000
	if !duelOpening(held) {
		t.Fatal("running countdown ignored")
	}
	if !duelOpening(duelEvent{Kind: duelKindResult}) {
		t.Fatal("early verdict ignored")
	}
	if duelCountdown(duelBotReport{FirstPhase: wire.PvpDuelPhaseCountdown, FirstPhaseLeftMs: 20_000}) == "" {
		t.Fatal("obsolete countdown passed")
	}
}

/*
================
TestDuelLateArrivalAnswersTheArenaTeleportLate

BR-261214-2055-7405: one fighter's scene came 32 s after its foe's. A
bot given arriveDelayMs answers the arena teleport (the first after it
queued, never its login scene) that late and every later one at
once; a scenario past the bound is refused.
================
*/
func TestDuelLateArrivalAnswersTheArenaTeleportLate(t *testing.T) {
	const delay = 40 * time.Millisecond
	bot := newDuelBot(duelBotSpec{Account: "a", Password: "p", Character: "Late", Mode: duelMode1v1,
		Role: duelRoleFight, ArriveDelayMs: int(delay / time.Millisecond)}, runConfig{}, arenaKit{}, io.Discard)
	sent := make(chan time.Time, 4)
	bot.arena.sendFrame = func(frame transport.Frame) error {
		if frame.Opcode == opGameReady {
			sent <- time.Now()
		}
		return nil
	}
	teleport := func() time.Time {
		bot.arena.mu.Lock()
		bot.arena.resetGen++
		bot.arena.mu.Unlock()
		at := time.Now()
		bot.arena.answerReentry()
		return at
	}
	login := teleport()
	select {
	case answered := <-sent:
		if answered.Sub(login) >= delay {
			t.Fatalf("the login scene waited %s", answered.Sub(login))
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the login scene was never answered")
	}
	bot.arena.delayNextReentry(delay)
	at := teleport()
	select {
	case answered := <-sent:
		if answered.Sub(at) < delay {
			t.Fatalf("the arena teleport was answered after %s, want at least %s", answered.Sub(at), delay)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the arena teleport was never answered")
	}
	at = teleport()
	select {
	case answered := <-sent:
		if answered.Sub(at) >= delay {
			t.Fatalf("the trip home waited %s", answered.Sub(at))
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the trip home was never answered")
	}
	for _, late := range []int{-1, duelArriveDelayMaxMs + 1} {
		spec := duelBotSpec{Account: "a", Password: "p", Character: "Late", Mode: duelMode1v1, Role: duelRoleFight, ArriveDelayMs: late}
		if checkDuelSpec(spec) == nil {
			t.Errorf("arriveDelayMs %d was admitted", late)
		}
	}
}
