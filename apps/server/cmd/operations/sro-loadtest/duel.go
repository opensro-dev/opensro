/*
===========================================================================

duel.go - the ranked duel run: scenario in, bots out, report checked

Port-only test tooling for SRO_PVP_QUEUE (docs/features/PVP_QUEUE.md),
a duel mode of the load tool beside the arena mode: the same loopback
guard, sign-in and transport, each bot playing one match
(duel_bot.go). It never runs against anything but an isolated local
stack (target.go refuses the rest).

Run recipe (a scratch world, never the shared one):

 1. Start a local stack on a scratch world with the live flags and the
    queue on:
	  source <(sro-live-env)
	  export SRO_PVP_QUEUE=on SRO_LOCAL_STATE_ROOT=$PWD/temp/duel-world
	  (tail -f /dev/null | node scripts/local/run.mjs > temp/duel-stack.log 2>&1 &)
 2. Provision the accounts and characters (the staircase's path):
	  go run ./cmd/operations/sro-loadtest -provision \
	    -provision-token-file temp/duel-world/cluster/agent-provisioning-token \
	    -accounts temp/duel-accounts.json -out temp/duel-run -sessions 1 -hold 1s
 3. Stop the stack and raise each character to the PvP floor (level
    20) with the operator's own character tooling on the scratch
    world, then start it again.
 4. Run one scenario per case, each with its own characters (use a
    fresh pair for each run):
	  go run ./cmd/operations/sro-loadtest -duel temp/duel-1v1.json \
	    -accounts temp/duel-accounts.json -out temp/duel-run/1v1
    For a boundary check pair an idle bot with a warmup bot. Choose
    a spot with a clear path past 50 m. The test needs two crossings.
    For a slow scene load give one bot "arriveDelayMs": 32000; it
    answers its arena teleport that late (BR-261214-2055-7405).
    duel-report.json carries every bot's row and the checks; each bot's
    duel-<name>.jsonl its decoded 0x3FE1 frames. The run exits 1 when a
    check fails.

===========================================================================
*/

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"opensro.online/server/internal/game/item/wire"
)

// defaultDuelMinutes bounds a whole run: the queue, nine rounds at most
// and the trip home, with room to spare.
const defaultDuelMinutes = 25

// The countdown a match opens with (action/pvpduel.go
// pvpDuelCountdownMs) and the slack its first frame may have lost on
// the way: the frame is sent as the fighters arrive.
const (
	duelCountdownMs      = 30_000
	duelCountdownSlackMs = 5_000
)

// duelArriveDelayMaxMs bounds a scenario's late arrival: past the
// countdown and its slack the run would only measure a timeout.
const duelArriveDelayMaxMs = 120_000

// duelHomeReach is how near its queue spot a fighter must land, in game
// units (3 m).
const duelHomeReach = 30.0

// The modes a bot may queue for (wire 0x7FE1 join).
const (
	duelMode1v1 = 1
	duelMode2v2 = 2
)

/*
================
duelScenario
================
*/
type duelScenario struct {
	Bots           []duelBotSpec `json:"bots"`
	TimeoutMinutes int           `json:"timeoutMinutes,omitempty"`
}

/*
================
loadDuelScenario
================
*/
func loadDuelScenario(path string) (duelScenario, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return duelScenario{}, err
	}
	var scenario duelScenario
	if err := json.Unmarshal(data, &scenario); err != nil {
		return duelScenario{}, fmt.Errorf("%s: %w", path, err)
	}
	if len(scenario.Bots) == 0 {
		return duelScenario{}, fmt.Errorf("%s names no bots", path)
	}
	for index, bot := range scenario.Bots {
		if err := checkDuelSpec(bot); err != nil {
			return duelScenario{}, fmt.Errorf("%s: bot %d: %w", path, index, err)
		}
	}
	if scenario.TimeoutMinutes <= 0 {
		scenario.TimeoutMinutes = defaultDuelMinutes
	}
	return scenario, nil
}

/*
================
checkDuelSpec
================
*/
func checkDuelSpec(bot duelBotSpec) error {
	if bot.Account == "" || bot.Password == "" || bot.Character == "" {
		return fmt.Errorf("needs account, password and character")
	}
	if bot.ArriveDelayMs < 0 || bot.ArriveDelayMs > duelArriveDelayMaxMs {
		return fmt.Errorf("%s arrives %d ms late; 0 to %d", bot.Character, bot.ArriveDelayMs, duelArriveDelayMaxMs)
	}
	if bot.Mode != duelMode1v1 && bot.Mode != duelMode2v2 {
		return fmt.Errorf("%s queues for mode %d; only 1 (1v1) and 2 (2v2) run", bot.Character, bot.Mode)
	}
	switch bot.Role {
	case duelRoleFight, duelRoleIdle, duelRoleLeash, duelRoleWarmup, duelRoleLogout:
		return nil
	}
	return fmt.Errorf("%s plays role %q; fight, idle, leash, warmup or logout", bot.Character, bot.Role)
}

/*
================
duelMain

The -duel entry: the loopback guard first, then the run. Returns the
process exit code.
================
*/
func duelMain(cfg runConfig, scenarioPath, outDir string, allowRemote bool) int {
	for _, target := range []string{cfg.agentURL, cfg.gameURL} {
		if err := checkTargetURL(target, allowRemote); err != nil {
			fmt.Fprintf(os.Stderr, "target: %v\n", err)
			return 2
		}
	}
	scenario, err := loadDuelScenario(scenarioPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "duel: %v\n", err)
		return 2
	}
	if outDir == "" {
		fmt.Fprintln(os.Stderr, "usage: -duel needs -out")
		return 2
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "out: %v\n", err)
		return 1
	}
	report, err := runDuel(cfg, scenario, outDir)
	for _, check := range report.Checks {
		fmt.Printf("duel check %-14s %v %s\n", check.Name, check.OK, check.Detail)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "duel: %v\n", err)
		return 1
	}
	return 0
}

/*
================
duelReport
================
*/
type duelReport struct {
	StartedAt time.Time       `json:"startedAt"`
	Seconds   float64         `json:"seconds"`
	Bots      []duelBotReport `json:"bots"`
	Checks    []arenaCheck    `json:"checks"`
	Passed    bool            `json:"passed"`
}

/*
================
runDuel

Plays the scenario's bots at once and writes the report; a failed
check is returned as the error.
================
*/
func runDuel(cfg runConfig, scenario duelScenario, outDir string) (duelReport, error) {
	// The arena's kit resolves the base attack when a bot names none.
	kit, err := arenaResources(arenaScenario{Bots: []arenaBotSpec{{}}})
	if err != nil {
		return duelReport{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(scenario.TimeoutMinutes)*time.Minute)
	defer cancel()
	report := duelReport{StartedAt: time.Now(), Bots: make([]duelBotReport, len(scenario.Bots))}
	var wg sync.WaitGroup
	for index, spec := range scenario.Bots {
		log, err := os.Create(filepath.Join(outDir, "duel-"+spec.Character+".jsonl"))
		if err != nil {
			return duelReport{}, err
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer log.Close()
			report.Bots[index] = newDuelBot(spec, cfg, kit, log).run(ctx, index)
		}()
	}
	wg.Wait()
	report.Seconds = time.Since(report.StartedAt).Seconds()
	report.Checks = checkDuelRun(report.Bots)
	report.Passed = true
	for _, check := range report.Checks {
		report.Passed = report.Passed && check.OK
	}
	data, err := json.MarshalIndent(report, "", "\t")
	if err != nil {
		return report, err
	}
	if err := os.WriteFile(filepath.Join(outDir, "duel-report.json"), data, 0o644); err != nil {
		return report, err
	}
	if !report.Passed {
		return report, fmt.Errorf("duel checks failed (duel-report.json)")
	}
	return report, nil
}

//============================================================================
// Checks
//============================================================================

/*
================
checkDuelRun

What a run must show, each check naming the bots that broke it.
================
*/
func checkDuelRun(bots []duelBotReport) []arenaCheck {
	byName := map[string]duelBotReport{}
	for _, bot := range bots {
		byName[bot.Character] = bot
	}
	rules := []struct {
		name string
		bad  func(duelBotReport) string
	}{
		{"ran", duelRan},
		{"matched", duelMatched},
		{"countdown", duelCountdown},
		{"saw", duelSaw},
		{"verdict", duelVerdict},
		{"mirrored", func(bot duelBotReport) string { return duelMirrored(bot, byName) }},
		{"elo", duelElo},
		{"leash", duelLeash},
		{"forfeit", func(bot duelBotReport) string { return duelForfeit(bot, byName) }},
		{"home", duelHome},
		{"board", duelBoard},
	}
	checks := make([]arenaCheck, 0, len(rules))
	for _, rule := range rules {
		check := arenaCheck{Name: rule.name, OK: true}
		for _, bot := range bots {
			check = failOn(check, bot.Character, rule.bad(bot))
		}
		checks = append(checks, check)
	}
	return checks
}

/*
================
failOn

Adds one bot's broken rule to a check; an empty reason leaves it.
================
*/
func failOn(check arenaCheck, character, reason string) arenaCheck {
	if reason == "" {
		return check
	}
	check.OK = false
	if check.Detail != "" {
		check.Detail += "; "
	}
	check.Detail += character + ": " + reason
	return check
}

// The checks' rules: each returns why a bot breaks it, or "".

func duelRan(bot duelBotReport) string {
	if bot.FailedStage == "" {
		return ""
	}
	return bot.FailedStage + ": " + bot.Error
}

func duelMatched(bot duelBotReport) string {
	if !bot.Queued || bot.Refusal != nil {
		return "never queued"
	}
	if len(bot.Opponents) == 0 {
		return "no opponent named"
	}
	return ""
}

func duelCountdown(bot duelBotReport) string {
	if bot.FirstPhase != wire.PvpDuelPhaseCountdown {
		return fmt.Sprintf("the match opened in phase %d", bot.FirstPhase)
	}
	if bot.FirstPhaseLeftMs > duelCountdownMs || bot.FirstPhaseLeftMs+duelCountdownSlackMs < duelCountdownMs {
		return fmt.Sprintf("the countdown opened at %d ms", bot.FirstPhaseLeftMs)
	}
	return ""
}

func duelSaw(bot duelBotReport) string {
	if bot.Role != duelRoleFight || bot.SawFoe {
		return ""
	}
	return "no opponent stood in its scene during a round"
}

func duelVerdict(bot duelBotReport) string {
	if bot.Role == duelRoleLogout || bot.Outcome != nil {
		return ""
	}
	return "no result"
}

func duelMirrored(bot duelBotReport, byName map[string]duelBotReport) string {
	if bot.Outcome == nil {
		return ""
	}
	for _, name := range bot.Opponents {
		them, ok := byName[name]
		if !ok || them.Outcome == nil {
			continue
		}
		if mirrorOutcome(*bot.Outcome) != *them.Outcome {
			return fmt.Sprintf("outcome %d against %s's %d", *bot.Outcome, name, *them.Outcome)
		}
	}
	return ""
}

func duelElo(bot duelBotReport) string {
	if bot.Outcome == nil {
		return ""
	}
	switch {
	case *bot.Outcome == wire.PvpDuelWin && bot.Delta <= 0,
		*bot.Outcome == wire.PvpDuelLoss && bot.Delta >= 0,
		*bot.Outcome == wire.PvpDuelVoid && bot.Delta != 0:
		return fmt.Sprintf("outcome %d moved the rating by %d", *bot.Outcome, bot.Delta)
	}
	return ""
}

func duelLeash(bot duelBotReport) string {
	if bot.Role != duelRoleLeash && bot.Role != duelRoleWarmup {
		return ""
	}
	if bot.Role == duelRoleWarmup && !bot.WarmupReturn {
		return "no warmup return before the fight"
	}
	if !bot.LeashWarned {
		return "walked out unwarned"
	}
	if bot.Outcome == nil || *bot.Outcome != wire.PvpDuelLoss {
		return "the walk-out did not lose the match"
	}
	return ""
}

func duelForfeit(bot duelBotReport, byName map[string]duelBotReport) string {
	for _, name := range bot.Opponents {
		if byName[name].Role != duelRoleLogout {
			continue
		}
		if bot.Outcome == nil || *bot.Outcome != wire.PvpDuelWin {
			return name + " logged out and the match was not won"
		}
	}
	return ""
}

func duelHome(bot duelBotReport) string {
	if bot.Outcome == nil {
		return ""
	}
	if bot.HomeUnits == nil || *bot.HomeUnits > duelHomeReach {
		return "not carried back to where it queued"
	}
	return ""
}

func duelBoard(bot duelBotReport) string {
	if bot.Outcome == nil {
		return ""
	}
	if bot.Board == nil {
		return "no own row on the board"
	}
	if bot.Board.Rating != bot.Rating {
		return fmt.Sprintf("board rating %d, result rating %d", bot.Board.Rating, bot.Rating)
	}
	return ""
}

/*
================
mirrorOutcome

The opponent's outcome for one side's: a win faces a loss, a void a
void.
================
*/
func mirrorOutcome(outcome uint8) uint8 {
	switch outcome {
	case wire.PvpDuelWin:
		return wire.PvpDuelLoss
	case wire.PvpDuelLoss:
		return wire.PvpDuelWin
	}
	return outcome
}
