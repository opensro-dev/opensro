/*
===========================================================================

arena.go - the Battle Arena run: scenario in, bots out, report checked

Port-only test tooling for #3910, an arena mode of the load tool: the
same loopback guard, sign-in, tickets and transport as the staircase
(bot.go enterBot), but each bot plays one arena cycle
(arena_bot.go). It never runs against anything but an isolated local
stack (target.go refuses the rest).

Run recipe (a scratch world, never the shared one):

 1. Start a local stack on a scratch world with the live flags,
    SRO_BATTLE_ARENA=on and a registration window a few minutes out:
	  source <(sro-live-env)
	  export SRO_BATTLE_ARENA=on SRO_LOCAL_STATE_ROOT=$PWD/temp/arena-world
	  export SRO_BATTLE_ARENA_SCHEDULE='random@HH:MM=score+flag'
	  (tail -f /dev/null | node scripts/local/run.mjs > temp/arena-stack.log 2>&1 &)
 2. Provision the accounts and characters (the staircase's provisioning
    path) from the scenario's accounts:
	  go run ./cmd/operations/sro-loadtest -provision \
	    -provision-token-file temp/arena-world/cluster/agent-provisioning-token \
	    -accounts temp/arena-accounts.json -out temp/arena-run -sessions 1 -hold 1s
 3. Write the job suits' rows (one bot signs in and reads the published
    item references; nothing is hard-coded):
	  go run ./cmd/operations/sro-loadtest -arena temp/arena.json -arena-suits temp/arena-suits \
	    -accounts temp/arena-accounts.json -out temp/arena-run
 4. Stop the stack; give each character the level, the suit written
    in step 3 and the job its scenario row names, grant GM to the rows
    marked gm, and restart the stack. No tool in the tree does this
    step: use the operator's own character tooling on the scratch world.
 5. Run the scenario:
	  go run ./cmd/operations/sro-loadtest -arena temp/arena.json \
	    -accounts temp/arena-accounts.json -out temp/arena-run
    arena-report.json carries every bot's row and the checks; each
    bot's arena-<name>.jsonl its decoded 0x34D2 frames. The run exits
    1 when a check fails.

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

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/gamedata"
)

// defaultArenaMinutes bounds a whole run: the registration window,
// the match (twenty minutes) and the way back, with room to spare.
const defaultArenaMinutes = 45

// An arena run's twenty bots log in together; a refusal as starting or
// busy is waited out (loginPatiently) this many times, each wait the
// agent's own (its busy answer's Retry-After is six seconds).
const (
	arenaLoginRetries = 10
	loginBusyWait     = 6 * time.Second
)

// jobSuitSlot is the equipment slot a job suit is worn in (the
// player's slot-8 suit the spawn row and the job war read).
const jobSuitSlot = 8

/*
================
arenaScenario
================
*/
type arenaScenario struct {
	Bots           []arenaBotSpec `json:"bots"`
	TimeoutMinutes int            `json:"timeoutMinutes,omitempty"`
	// Navigation plans walks over the built movement authority; off,
	// the bots step straight.
	Navigation bool `json:"navigation"`
	// SuitPrefix is the race and sex prefix of the job suits the
	// provisioning reads (ITEM_CH_M_ for the level 90 build).
	SuitPrefix string `json:"suitPrefix,omitempty"`
}

/*
================
loadArenaScenario
================
*/
func loadArenaScenario(path string) (arenaScenario, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return arenaScenario{}, err
	}
	var scenario arenaScenario
	if err := json.Unmarshal(data, &scenario); err != nil {
		return arenaScenario{}, fmt.Errorf("%s: %w", path, err)
	}
	if len(scenario.Bots) == 0 {
		return arenaScenario{}, fmt.Errorf("%s names no bots", path)
	}
	for index, bot := range scenario.Bots {
		if bot.Account == "" || bot.Password == "" || bot.Character == "" {
			return arenaScenario{}, fmt.Errorf("%s: bot %d needs account, password and character", path, index)
		}
		if int(bot.Rule) != battlearena.RuleScore && int(bot.Rule) != battlearena.RuleFlag {
			return arenaScenario{}, fmt.Errorf("%s: bot %s applies for rule %d; only Score (1) and Flag (2) run", path, bot.Character, bot.Rule)
		}
		if int(bot.Mode) > battlearena.ModeJob {
			return arenaScenario{}, fmt.Errorf("%s: bot %s applies for mode %d", path, bot.Character, bot.Mode)
		}
	}
	if scenario.TimeoutMinutes <= 0 {
		scenario.TimeoutMinutes = defaultArenaMinutes
	}
	if scenario.SuitPrefix == "" {
		scenario.SuitPrefix = "ITEM_CH_M_"
	}
	return scenario, nil
}

/*
================
arenaMain

The -arena entry: the loopback guard first, then either the suits or
the run. Returns the process exit code.
================
*/
func arenaMain(cfg runConfig, scenarioPath, suitsDir, outDir string, allowRemote bool) int {
	for _, target := range []string{cfg.agentURL, cfg.gameURL} {
		if err := checkTargetURL(target, allowRemote); err != nil {
			fmt.Fprintf(os.Stderr, "target: %v\n", err)
			return 2
		}
	}
	scenario, err := loadArenaScenario(scenarioPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "arena: %v\n", err)
		return 2
	}
	if suitsDir != "" {
		if err := writeArenaSuits(cfg, scenario, suitsDir); err != nil {
			fmt.Fprintf(os.Stderr, "arena suits: %v\n", err)
			return 1
		}
		fmt.Printf("arena suits: wrote %s\n", suitsDir)
		return 0
	}
	if outDir == "" {
		fmt.Fprintln(os.Stderr, "usage: -arena needs -out")
		return 2
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "out: %v\n", err)
		return 1
	}
	report, err := runArena(cfg, scenario, outDir)
	for _, check := range report.Checks {
		fmt.Printf("arena check %-28s %v %s\n", check.Name, check.OK, check.Detail)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "arena: %v\n", err)
		return 1
	}
	return 0
}

/*
================
arenaReport
================
*/
type arenaReport struct {
	StartedAt time.Time        `json:"startedAt"`
	Seconds   float64          `json:"seconds"`
	Bots      []arenaBotReport `json:"bots"`
	Checks    []arenaCheck     `json:"checks"`
	Passed    bool             `json:"passed"`
}

/*
================
arenaCheck
================
*/
type arenaCheck struct {
	Name   string `json:"name"`
	OK     bool   `json:"ok"`
	Detail string `json:"detail,omitempty"`
}

/*
================
runArena

Plays the scenario's bots at once and writes the report; a failed
check is returned as the error.
================
*/
func runArena(cfg runConfig, scenario arenaScenario, outDir string) (arenaReport, error) {
	kit, err := arenaResources(scenario)
	if err != nil {
		return arenaReport{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(scenario.TimeoutMinutes)*time.Minute)
	defer cancel()
	report := arenaReport{StartedAt: time.Now(), Bots: make([]arenaBotReport, len(scenario.Bots))}
	var wg sync.WaitGroup
	for index, spec := range scenario.Bots {
		log, err := openBotLog(outDir, spec.Character)
		if err != nil {
			return arenaReport{}, err
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer log.Close()
			report.Bots[index] = newArenaBot(spec, cfg, kit, log).run(ctx, index)
		}()
	}
	wg.Wait()
	report.Seconds = time.Since(report.StartedAt).Seconds()
	report.Checks = checkArenaRun(report.Bots)
	report.Passed = true
	for _, check := range report.Checks {
		report.Passed = report.Passed && check.OK
	}
	data, err := json.MarshalIndent(report, "", "\t")
	if err != nil {
		return report, err
	}
	if err := os.WriteFile(filepath.Join(outDir, "arena-report.json"), data, 0o644); err != nil {
		return report, err
	}
	if !report.Passed {
		return report, fmt.Errorf("arena checks failed (arena-report.json)")
	}
	return report, nil
}

/*
================
arenaKit

What every bot of a run shares, read once from the built server
projection: the route planner, the base attack per race (nil when
every bot names its own) and the shape of an active effect's entry on
a spawn row.
================
*/
type arenaKit struct {
	planner pathPlanner
	attack  func(race string) uint32
	effects wire.SpawnSkillShape
}

/*
================
arenaResources

The run's kit over the built server projection (gamedata.Resolve, the
GameWorld's own resolver). Without navigation the planner steps
straight. The skill data is always read: a buffed player's spawn row
can only be read through it.
================
*/
func arenaResources(scenario arenaScenario) (arenaKit, error) {
	kit := arenaKit{planner: straightPlanner{}}
	paths, err := gamedata.Resolve()
	if err != nil {
		return kit, fmt.Errorf("game data: %w", err)
	}
	if scenario.Navigation {
		kit.planner = newNavPlanner(paths.WorldAuthorityDir)
	}
	source := enterworld.NewTextdataSkills(paths.TextdataDir)
	if err := source.Load(); err != nil {
		return kit, fmt.Errorf("skill data: %w", err)
	}
	kit.effects = func(skillID uint32) (bool, bool) {
		row, ok := source.SkillByID(skillID)
		return ok && row.SpawnToken, ok && row.SpawnStatus
	}
	for _, bot := range scenario.Bots {
		if bot.AttackSkill == 0 {
			kit.attack = func(race string) uint32 { return baseAttackSkill(source, race) }
			break
		}
	}
	return kit, nil
}

/*
================
baseAttackSkill

The race's one-hand base attack (the second of its default skills,
after the bare-hand punch: the sword or blade base the level 90 build
wields), 0 when the skill data lacks it.
================
*/
func baseAttackSkill(source enterworld.SkillCodenameSource, race string) uint32 {
	defaults := enterworld.DefaultSkillCodenames(race)
	if len(defaults) < 2 {
		return 0
	}
	row, ok := source.SkillByCodename(defaults[1])
	if !ok {
		return 0
	}
	return row.ID
}

/*
================
checkArenaRun

The run's assertions, over the bots' rows alone:

  - every bot that applied got its result;
  - every result agrees with the final scores the bot saw and its side
    (the clock's verdict, battlearena.Verdict / ResultFor);
  - the coins are the mode's table (battlearena.Coins);
  - every paid result carried skill EXP.

A bot the server refused is reported, not failed: the refusal is the
answer it was asked to check.
================
*/
func checkArenaRun(bots []arenaBotReport) []arenaCheck {
	results := arenaCheck{Name: "every-bot-got-a-result", OK: true}
	verdicts := arenaCheck{Name: "results-match-the-scores", OK: true}
	coins := arenaCheck{Name: "coins-match-the-mode-table", OK: true}
	exp := arenaCheck{Name: "skill-exp-paid", OK: true}
	fail := func(check *arenaCheck, format string, args ...any) {
		check.OK = false
		if check.Detail != "" {
			check.Detail += "; "
		}
		check.Detail += fmt.Sprintf(format, args...)
	}
	for _, bot := range bots {
		if bot.Refusal != nil {
			continue
		}
		if bot.FailedStage != "" || bot.Outcome == nil {
			fail(&results, "%s: %s %s", bot.Character, bot.FailedStage, bot.Error)
			continue
		}
		result, known := resultOfWire(*bot.Outcome)
		if !known {
			fail(&verdicts, "%s: outcome byte %d", bot.Character, *bot.Outcome)
			continue
		}
		if bot.Side != nil {
			want := battlearena.ResultFor(battlearena.Verdict([2]int{int(bot.ScoreA), int(bot.ScoreB)}), *bot.Side)
			if want != result {
				fail(&verdicts, "%s: side %d saw %d-%d but got result %d", bot.Character, *bot.Side, bot.ScoreA, bot.ScoreB, result)
			}
		}
		if want := battlearena.Coins(int(bot.Mode), result); bot.Coins == nil || int(*bot.Coins) != want {
			fail(&coins, "%s: mode %d result %d paid %v coins, want %d", bot.Character, bot.Mode, result, bot.Coins, want)
		}
		if bot.SkillExp == nil || *bot.SkillExp == 0 {
			fail(&exp, "%s: no skill EXP", bot.Character)
		}
	}
	return []arenaCheck{results, verdicts, coins, exp}
}

/*
================
resultOfWire

The result a result frame's outcome byte names.
================
*/
func resultOfWire(outcome uint8) (int, bool) {
	switch outcome {
	case battlearena.WireWin:
		return battlearena.ResultWin, true
	case battlearena.WireLose:
		return battlearena.ResultLose, true
	case battlearena.WireDraw:
		return battlearena.ResultDraw, true
	}
	return 0, false
}

/*
================
writeArenaSuits

Signs the scenario's first bot in, reads the published item
references and writes the thief and hunter suits it finds for the
scenario's race prefix as equipment rows (slot 8), for the
provisioning script to put on the characters. Nothing is hard-coded:
a references set without the suits fails here, by name.
================
*/
func writeArenaSuits(cfg runConfig, scenario arenaScenario, dir string) error {
	spec := scenario.Bots[0]
	ctx, cancel := context.WithTimeout(context.Background(), 2*cfg.timeout)
	defer cancel()
	entered, row := enterBot(ctx, cfg, botAccount{ID: spec.Account, Password: spec.Password, Character: spec.Character}, 0, nil)
	if entered == nil {
		return fmt.Errorf("sign-in for the item references: %s %s", row.FailedStage, row.Error)
	}
	defer entered.conn.close()
	boot, err := parseBootstrap(entered.blob)
	if err != nil {
		return err
	}
	items := boot.RefItemSnapshot
	if boot.References != nil && boot.References.Path != "" {
		file, err := fetchReferences(cfg.gameURL+boot.References.Path, cfg.timeout)
		if err != nil {
			return err
		}
		items = append(items, file.RefItemSnapshot...)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	for job, word := range map[string]string{"thief": "THIEF", "hunter": "HUNTER"} {
		suit, ok := suitRow(items, scenario.SuitPrefix, word)
		if !ok {
			return fmt.Errorf("the item references carry no %sTRADE_%s_* suit", scenario.SuitPrefix, word)
		}
		data, err := json.MarshalIndent(domain.InventoryRow{
			Slot: jobSuitSlot, RefObjID: suit.RefObjID, Codename: suit.Codename, TypeFlags: suit.TypeFlags,
			VarianceBits: "0", StackCount: 1,
		}, "", "\t")
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, "suit-"+job+".json"), data, 0o644); err != nil {
			return err
		}
	}
	return nil
}
