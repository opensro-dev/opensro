/*
===========================================================================

jobwar_gm.go - the Job War GM console (/jobwar over /LOADMONSTER 22476)

Port-only, not native (SRO_JOB_WAR). The POC's carrier stays: the
client sends /jobwar as /LOADMONSTER of the Behemoth's reference
(monster.JobWarActorRef), the type byte is the operation and the count
its value (JOB_WAR.md "GM console"). The GM lane only queues the
command (with the GM's id and position, read on the lane); the tick
applies it, so one goroutine owns the run, and every operation answers
the GM by a private notice. The gmcommand lane has already checked the
GM privilege and the staff grant. Tunes and reloads live in memory
only: a restart reads the file again.

The route recording (record on/off, ferry, mark) writes the POC's
waypoint lines to SRO_JOB_WAR_RECORD and SRO_JOB_WAR_MARKS, so a GM lays
a route by walking it.

===========================================================================
*/
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
jobWarOp

A /jobwar operation: the /LOADMONSTER type byte.
================
*/
type jobWarOp uint8

const (
	jobWarOpStart     jobWarOp = 1  // count: route index (1-based, sorted), 0: the next scheduled route
	jobWarOpHere      jobWarOp = 2  // start from the GM's position (count as start)
	jobWarOpStop      jobWarOp = 3  // interrupt the live run
	jobWarOpHeal      jobWarOp = 4  // the Behemoth to full HP
	jobWarOpAreaOn    jobWarOp = 5  // area skills may strike it
	jobWarOpAreaOff   jobWarOp = 6  // area skills skip it
	jobWarOpStatus    jobWarOp = 7  // one status line
	jobWarOpMark      jobWarOp = 8  // the GM's position as a route line
	jobWarOpReload    jobWarOp = 9  // read the data file again
	jobWarOpRecordOn  jobWarOp = 10 // trace the GM's walk
	jobWarOpRecordOff jobWarOp = 11 // stop the trace
	jobWarOpFerry     jobWarOp = 12 // the GM stands on a departure dock
	jobWarOpImmuneOn  jobWarOp = 13
	jobWarOpImmuneOff jobWarOp = 14
	jobWarOpWho       jobWarOp = 15 // the live run's participants
	jobWarOpSettle    jobWarOp = 16 // settle and pay the last stopped run now
	jobWarOpAnimal    jobWarOp = 17 // count: the next caravans' animal (1-based, monster.JobWarActors), 0: drawn

	jobWarOpRestart          jobWarOp = 18
	jobWarOpDebug            jobWarOp = 19
	jobWarOpTuneDamage       jobWarOp = 20 // count: damage taken, percent
	jobWarOpTuneHeaps        jobWarOp = 21 // count: heaps per load
	jobWarOpTuneQty          jobWarOp = 22 // count: goods per heap
	jobWarOpTuneCooldown     jobWarOp = 23 // count: immune seconds after a load
	jobWarOpTuneRadius       jobWarOp = 24 // count x jobWarRadiusStep units
	jobWarOpTuneContribution jobWarOp = 25 // count: minimum contribution, percent
)

/*
================
jobWarOpNames

Each known operation's name in the GM's replies and the log; an op not
listed here is refused.
================
*/
var jobWarOpNames = map[jobWarOp]string{
	jobWarOpDebug: "debug", jobWarOpRestart: "restart", jobWarOpStart: "start", jobWarOpHere: "here", jobWarOpStop: "stop", jobWarOpHeal: "heal",
	jobWarOpAreaOn: "aoe on", jobWarOpAreaOff: "aoe off", jobWarOpStatus: "status", jobWarOpMark: "mark",
	jobWarOpReload: "reload", jobWarOpRecordOn: "record on", jobWarOpRecordOff: "record off",
	jobWarOpFerry: "ferry", jobWarOpImmuneOn: "immune on", jobWarOpImmuneOff: "immune off",
	jobWarOpWho: "who", jobWarOpSettle: "settle", jobWarOpAnimal: "animal",
	jobWarOpTuneDamage: "tune damage", jobWarOpTuneHeaps: "tune heaps", jobWarOpTuneQty: "tune qty",
	jobWarOpTuneCooldown: "tune cooldown", jobWarOpTuneRadius: "tune radius", jobWarOpTuneContribution: "tune contribution",
}

const (
	// jobWarRadiusStep is the unit of the radius tune's count (a byte):
	// 10 world units, one metre.
	jobWarRadiusStep = 10
	// jobWarMaxPercent bounds the percent tunes.
	jobWarMaxPercent = 100
	// jobWarRecordUnits is the distance the traced GM walks between two
	// recorded points; jobWarRecordJumpUnits marks a teleport (a ferry, a
	// warp) in the log (the POC's values).
	jobWarRecordUnits     = 150
	jobWarRecordJumpUnits = 1000
	// jobWarWhoShown bounds the names one who reply lists.
	jobWarWhoShown = 20
)

/*
================
jobWarCommand

One queued GM operation: the GM's name, id and position (read on the
GM lane) and the count byte.
================
*/
type jobWarCommand struct {
	op    jobWarOp
	value int
	gm    string
	gmID  int64
	at    simulation.Spawn
}

/*
================
jobWarRecorder

The GM route trace and marks: who is traced, the last point, the
counts.
================
*/
type jobWarRecorder struct {
	gm    string
	last  simulation.Spawn
	count int
	marks int
}

//============================================================================

/*
================
jobWarGM

The GM lane's owner with /LOADMONSTER of the Behemoth's reference turned
into a /jobwar command; every other command is the action runtime's.
================
*/
type jobWarGM struct {
	gmLaneOwner
	war *jobWar
}

/*
================
jobWarGMPort

The GM lane's owner: wrapped when the event is on, untouched off.
================
*/
func (game *gameplayPlane) jobWarGMPort(owner gmLaneOwner) gmcommand.BodyStatusCommands {
	if game.jobWar == nil {
		return owner
	}
	return jobWarGM{gmLaneOwner: owner, war: game.jobWar}
}

/*
================
jobWarGM.LoadGMMonsters

Queues the /jobwar operation for the tick. An unknown operation or a
full queue is answered at once and refused.
================
*/
func (g jobWarGM) LoadGMMonsters(division, name string, id uint32, count, monsterType uint8) bool {
	if id != monster.JobWarActorRef {
		return g.gmLaneOwner.LoadGMMonsters(division, name, id, count, monsterType)
	}
	gmID, at, found := g.war.world.Locate(name)
	if !found {
		return false
	}
	command := jobWarCommand{op: jobWarOp(monsterType), value: int(count), gm: name, gmID: gmID, at: at}
	if _, known := jobWarOpNames[command.op]; !known {
		g.war.reply(gmID, fmt.Sprintf("Job War: unknown operation %d.", monsterType))
		return false
	}
	select {
	case g.war.commands <- command:
		return true
	default:
		g.war.reply(gmID, "Job War: the console is busy, try again.")
		return false
	}
}

/*
================
jobWar.reply

A GM answer sent outside the tick (the next tick delivers it).
================
*/
func (war *jobWar) reply(gmID int64, text string) {
	war.mu.Lock()
	defer war.mu.Unlock()
	war.outbox = append(war.outbox, jobWarNotice(war.setup.division, gmID, text))
}

//============================================================================

/*
================
jobWar.apply

Applies one GM command on the tick and answers the GM.
================
*/
func (war *jobWar) apply(command jobWarCommand, nowMs int64) []simulation.DivisionFrames {
	text, out := war.applyOp(command, nowMs)
	simulation.JobWarLog.WithField("gm", command.gm).Infof("jobwar: /jobwar %s %d: %s", jobWarOpNames[command.op], command.value, text)
	return append(out, jobWarNotice(war.setup.division, command.gmID, text))
}

/*
================
jobWar.applyOp

The operation itself; returns the GM's answer and any frames.
================
*/
func (war *jobWar) applyOp(command jobWarCommand, nowMs int64) (string, []simulation.DivisionFrames) {
	switch command.op {
	case jobWarOpDebug:
		return war.startDebug(command, nowMs), nil
	case jobWarOpRestart:
		return war.restart(command, nowMs)
	case jobWarOpStart, jobWarOpHere:
		return war.start(command, nowMs), nil
	case jobWarOpStop:
		if !war.isLive() {
			return "Job War: stop: no live run.", nil
		}
		out := war.handle(war.run.Interrupt(war.actor, jobwar.EndStop), nowMs)
		return fmt.Sprintf("Caravan stopped: %s; it settles with what was acquired.", war.routeTitle(war.run.Route)), out
	case jobWarOpHeal:
		if !war.isLive() || war.run.GID == 0 {
			return "Job War: heal: no Behemoth on the road.", nil
		}
		war.actor.Heal(war.run.GID)
		return "Job War: the Behemoth is healed.", nil
	case jobWarOpAreaOn, jobWarOpAreaOff:
		on := command.op == jobWarOpAreaOn
		war.mu.Lock()
		war.lib.cfg.Load.Area = on
		war.mu.Unlock()
		war.actor.SetArea(on)
		return fmt.Sprintf("Job War: area skills strike the Behemoth: %v.", on), nil
	case jobWarOpImmuneOn, jobWarOpImmuneOff:
		on := command.op == jobWarOpImmuneOn
		war.actor.SetImmune(on)
		return fmt.Sprintf("Job War: immune %v (a load's cooldown and the arrival still set it).", on), nil
	case jobWarOpStatus:
		return war.status(nowMs) + war.debugStatus(), nil
	case jobWarOpWho:
		return war.who(), nil
	case jobWarOpReload:
		return war.reload(), nil
	case jobWarOpSettle:
		return war.settleNow(), nil
	case jobWarOpAnimal:
		return war.forceAnimal(command.value), nil
	case jobWarOpMark, jobWarOpRecordOn, jobWarOpRecordOff, jobWarOpFerry:
		return war.recordOp(command), nil
	}
	return war.tune(command), nil
}

/*
================
jobWar.start

start and here: a run departing now, refused while one is live (one
Behemoth per shard). The count picks the route (jobWarLibrary.
routeNames, 1-based; 0 the next scheduled one, or the first by name). A
here run departs from the GM's position and joins the road at the
waypoint nearest the GM.
================
*/
func (war *jobWar) start(command jobWarCommand, nowMs int64) string {
	if war.isLive() {
		return fmt.Sprintf("Job War: start refused: the caravan %s is live (stop it first).", war.routeTitle(war.run.Route))
	}
	if war.loadErr != nil {
		return fmt.Sprintf("Job War: start refused: the data file is not loaded (%v); fix it and /jobwar reload.", war.loadErr)
	}
	if !war.restored.Load() {
		return "Job War: start refused: the ledgers are still being restored; try again in a moment."
	}
	lib := war.library()
	name, ok := war.pickRoute(lib, command.value, nowMs)
	if !ok {
		return fmt.Sprintf("Job War: start refused: no route %d (1..%d: %s).", command.value, len(lib.routes), strings.Join(lib.routeNames(), ", "))
	}
	route := lib.routes[name]
	if command.op == jobWarOpHere {
		cut, ok := jobWarRouteFrom(route, command.at)
		if !ok {
			return "Job War: here refused: the nearest waypoint is the destination."
		}
		route = cut
	}
	occ := jobwar.Occurrence{Slot: jobwar.Slot{Route: name}, Start: time.UnixMilli(nowMs).In(war.setup.loc)}
	if command.op == jobWarOpDebug {
		cfg := war.config()
		test := jobwar.NewRun(occ, route, cfg.Routes[name], cfg.Load, cfg.AnnounceMinutes)
		test.ID = fmt.Sprintf("%s-d%d", test.ID, nowMs)
		if _, installed := war.installRun(test, occ, "gm debug "+command.gm); !installed {
			return "Caravan debug already requested."
		}
		return fmt.Sprintf("Caravan started: %s.", war.routeTitle(test.Route))
	}
	run, ok := war.begin(occ, route, "gm "+command.gm)
	if !ok {
		return "Job War: start refused: a run of this road already ran this minute; try again in a minute."
	}
	return fmt.Sprintf("Caravan started: %s.", war.routeTitle(run.Route))
}

/*
================
jobWar.pickRoute

The route a start names: index 1..n into the sorted names, 0 the next
scheduled route (or the first by name with no schedule).
================
*/
func (war *jobWar) pickRoute(lib jobWarLibrary, index int, nowMs int64) (string, bool) {
	names := lib.routeNames()
	if index > 0 {
		if index > len(names) {
			return "", false
		}
		return names[index-1], true
	}
	now := time.UnixMilli(nowMs).In(war.setup.loc)
	if occ, ok := jobwar.NextOccurrence(lib.cfg, now, war.setup.loc); ok {
		return occ.Slot.Route, true
	}
	if len(names) == 0 {
		return "", false
	}
	return names[0], true
}

/*
================
jobWarRouteFrom

route joined from at: at first, then the road from the waypoint nearest
at. False when that waypoint is the last (nothing left to walk).
================
*/
func jobWarRouteFrom(route []jobwar.Waypoint, at simulation.Spawn) ([]jobwar.Waypoint, bool) {
	nearest := 0
	for i := range route {
		if simulation.WorldDistance2D(at, jobWarSpawnOf(route[i])) < simulation.WorldDistance2D(at, jobWarSpawnOf(route[nearest])) {
			nearest = i
		}
	}
	if nearest == len(route)-1 {
		return nil, false
	}
	start := jobwar.Waypoint{Name: "the GM's mark", Region: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z)}
	return append([]jobwar.Waypoint{start}, route[nearest:]...), true
}

/*
================
jobWar.status

One status line: the run (or none and the next scheduled one), the
Behemoth and the tuning in force.
================
*/
func (war *jobWar) status(nowMs int64) string {
	cfg := war.config()
	l := cfg.Load
	tuning := fmt.Sprintf("damage %d%%, heaps %d (max %d) x %d goods, cooldown %d s, radius %.0f, contribution %d%%, aoe %v",
		l.DamagePct, l.Heaps, l.HeapsMax, l.GoodsQty, l.CooldownS, cfg.Radius, l.MinContributionPct, l.Area)
	if !war.isLive() {
		next := "none scheduled"
		now := time.UnixMilli(nowMs).In(war.setup.loc)
		if occ, ok := jobwar.NextOccurrence(cfg, now, war.setup.loc); ok {
			next = fmt.Sprintf("%s at %s", occ.Slot.Route, occ.Start.Format(time.DateTime))
		}
		return fmt.Sprintf("Job War: no run live; next: %s; %s.%s%s", next, tuning, war.library().rejectedLine(), war.loadErrLine())
	}
	run := war.run
	hp := "no Behemoth"
	if cur, top, ok := war.actor.HP(run.GID); ok {
		hp = fmt.Sprintf("gid %d hp %d/%d", run.GID, cur, top)
	}
	participants := 0
	if l := war.ledger(); l != nil {
		participants = len(l.Earners())
	}
	return fmt.Sprintf("Job War: run %s on the %s road, %s at %s, %s, %d load(s), %d participant(s); %s.%s",
		run.ID, run.Route, jobWarPhaseName(run.Phase), jobWarWaypointName(run.Pose, run.Route), hp, run.Loads, participants, tuning,
		war.library().rejectedLine())
}

/*
================
jobWar.loadErrLine

The data file's load error for a GM reply ("" once a file loaded).
================
*/
func (war *jobWar) loadErrLine() string {
	if war.loadErr == nil {
		return ""
	}
	return fmt.Sprintf(" Data file not loaded (%v): the event is idle until /jobwar reload loads it.", war.loadErr)
}

/*
================
jobWar.who

The run's participants: name, role and what each acquired.
================
*/
func (war *jobWar) who() string {
	ledger := war.ledger()
	if ledger == nil {
		return "Job War: who: no run."
	}
	earners := ledger.Earners()
	parts := make([]string, 0, min(len(earners), jobWarWhoShown))
	for i, e := range earners {
		if i == jobWarWhoShown {
			parts = append(parts, fmt.Sprintf("+%d more", len(earners)-jobWarWhoShown))
			break
		}
		name := war.world.Name(e.CharID)
		if name == "" {
			name = fmt.Sprint(e.CharID)
		}
		role := "thief"
		if e.Role == jobwar.RoleHunter {
			role = "hunter"
		}
		state := fmt.Sprintf("%d kill(s)", e.Kills)
		if e.HunterBase {
			state += ", base"
		}
		if e.HunterBonus {
			state += ", bonus"
		}
		if micro := ledger.ThiefMicroStars(e.CharID); micro > 0 {
			state += fmt.Sprintf(", %.2f star(s) sold", float64(micro)/jobwar.MicroStarsPerStar)
		}
		if !e.Earning {
			state += ", stopped"
		}
		parts = append(parts, fmt.Sprintf("%s (%s, %s)", name, role, state))
	}
	return fmt.Sprintf("Job War: run %s, %d participant(s): %s.", war.run.ID, len(earners), strings.Join(parts, "; "))
}

/*
================
jobWar.reload

Reads the data file again, only while no run is live: a reload would
retune the shard switches, the daily cap, the sale window, the kill cap
and the load rating under the live run and drop the GM's tunes, and its
file reads would stall the tick. A file that does not load is refused
whole and the config in force stays; a good one applies the load
switches now and the rest to the next run. The first good file after an
idle open (loadErr) also queues the deferred boot.
================
*/
func (war *jobWar) reload() string {
	if war.isLive() {
		return fmt.Sprintf("Job War: reload refused: the caravan %s is live (stop it, or wait for its end); the config in force stays.",
			war.routeTitle(war.run.Route))
	}
	lib, err := loadJobWarLibrary(war.setup.file, war.setup.goods, war.setup.walkable)
	if err != nil {
		if war.loadErr != nil {
			war.loadErr = err
		}
		return fmt.Sprintf("Job War: reload refused (%v); the config in force stays.%s", err, war.loadErrLine())
	}
	war.mu.Lock()
	war.lib = lib
	war.mu.Unlock()
	war.loadErr = nil
	war.applySwitches(lib.cfg.Load)
	restoring := ""
	if !war.bootQueued {
		war.bootQueued = true
		war.enqueue(jobWarJob{kind: jobWarJobBoot})
		restoring = " The ledgers are being restored."
	}
	return fmt.Sprintf("Job War: reloaded, %d route(s), %d schedule slot(s).%s%s",
		len(lib.routes), len(lib.cfg.Schedule), restoring, lib.rejectedLine())
}

/*
================
jobWar.settleNow

Settles the last run again and pays its online earners now: a stopped
run's rows are already written (the store ignores a duplicate) and
paying is idempotent, so this only retries what is still unpaid.
================
*/
func (war *jobWar) settleNow() string {
	if war.isLive() {
		return fmt.Sprintf("Job War: settle refused: the caravan %s is live (stop it first).", war.routeTitle(war.run.Route))
	}
	if war.lastRunID == "" || !war.known(war.lastRunID) {
		return "Job War: settle: no run to settle."
	}
	war.enqueue(jobWarJob{kind: jobWarJobSettle, runID: war.lastRunID})
	return "Job War: the last caravan settles now; its online earners are paid."
}

/*
================
jobWar.tune

The live tunes (memory only). The value is the count byte.
================
*/
func (war *jobWar) tune(command jobWarCommand) string {
	value := command.value
	war.mu.Lock()
	cfg := &war.lib.cfg
	switch command.op {
	case jobWarOpTuneDamage:
		cfg.Load.DamagePct = max(1, min(value, jobWarMaxPercent))
	case jobWarOpTuneHeaps:
		cfg.Load.Heaps = max(1, value)
		cfg.Load.HeapsMax = max(cfg.Load.HeapsMax, cfg.Load.Heaps)
	case jobWarOpTuneQty:
		cfg.Load.GoodsQty = max(1, value)
	case jobWarOpTuneCooldown:
		cfg.Load.CooldownS = value
	case jobWarOpTuneRadius:
		cfg.Radius = float64(max(1, value) * jobWarRadiusStep)
	case jobWarOpTuneContribution:
		cfg.Load.MinContributionPct = min(value, jobWarMaxPercent)
	}
	now := *cfg
	war.mu.Unlock()
	war.applySwitches(now.Load)
	if war.isLive() {
		war.run.SetLoad(now.Load)
	}
	if l := war.ledger(); l != nil && war.isLive() {
		l.SetRadius(now.Radius)
	}
	return fmt.Sprintf("Job War: %s %d: damage %d%%, heaps %d (max %d) x %d goods, cooldown %d s, radius %.0f, contribution %d%%.",
		jobWarOpNames[command.op], value, now.Load.DamagePct, now.Load.Heaps, now.Load.HeapsMax, now.Load.GoodsQty,
		now.Load.CooldownS, now.Radius, now.Load.MinContributionPct)
}

//============================================================================

/*
================
jobWar.recordOp

mark, record on/off and ferry: the GM route recording.
================
*/
func (war *jobWar) recordOp(command jobWarCommand) string {
	switch command.op {
	case jobWarOpMark:
		war.rec.marks++
		line, err := jobWarAppendPoint(war.setup.marks, command.at, false)
		if err != nil {
			return fmt.Sprintf("Job War: mark %d not written (%v): %s", war.rec.marks, err, line)
		}
		return fmt.Sprintf("Job War: mark %d: %s", war.rec.marks, line)
	case jobWarOpRecordOn:
		if err := jobWarTruncate(war.setup.record); err != nil {
			return fmt.Sprintf("Job War: record refused (%v).", err)
		}
		war.rec.gm, war.rec.count = command.gm, 0
		war.recordPoint(command.at, false)
		return fmt.Sprintf("Job War: recording your walk, a point every %d units, in %s.", jobWarRecordUnits, war.setup.record)
	case jobWarOpRecordOff:
		war.rec.gm = ""
		return fmt.Sprintf("Job War: recording stopped, %d point(s) in %s.", war.rec.count, war.setup.record)
	}
	war.recordPoint(command.at, true)
	return fmt.Sprintf("Job War: point %d is a departure dock; the next point after the crossing is its arrival dock.", war.rec.count)
}

/*
================
jobWar.recordStep

One step of the trace: a point each jobWarRecordUnits the GM walked.
================
*/
func (war *jobWar) recordStep() {
	if war.rec.gm == "" || war.world == nil {
		return
	}
	_, at, ok := war.world.Locate(war.rec.gm)
	if !ok {
		return
	}
	moved := simulation.WorldDistance2D(war.rec.last, at)
	if moved < jobWarRecordUnits {
		return
	}
	if moved >= jobWarRecordJumpUnits {
		simulation.JobWarLog.Infof("jobwar: trace: a %.0f unit jump (a ferry or a warp) to region %d (%.0f, %.0f)", moved, at.RegionID, at.X, at.Z)
	}
	war.recordPoint(at, false)
}

/*
================
jobWar.recordPoint
================
*/
func (war *jobWar) recordPoint(at simulation.Spawn, ferry bool) {
	war.rec.last = at
	war.rec.count++
	if _, err := jobWarAppendPoint(war.setup.record, at, ferry); err != nil {
		simulation.JobWarLog.WithError(err).Warn("jobwar: trace file")
	}
}

/*
================
jobWarAppendPoint

Appends at as a ready route line ("{...},") to path; returns the line.
================
*/
func jobWarAppendPoint(path string, at simulation.Spawn, ferry bool) (string, error) {
	raw, _ := json.Marshal(jobwar.Waypoint{Region: at.RegionID, X: float32(int(at.X)), Y: float32(int(at.Y)), Z: float32(int(at.Z)), Ferry: ferry})
	line := string(raw)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return line, err
	}
	out, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return line, err
	}
	_, err = fmt.Fprintf(out, "%s,\n", line)
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	return line, err
}

/*
================
jobWarTruncate

Empties (creating) a recording file.
================
*/
func jobWarTruncate(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, nil, 0o644)
}

/*
================
jobWar.forceAnimal

/jobwar animal: the animal every next departure takes (1-based in
monster.JobWarActors), or 0 to draw it again; a caravan on the road
keeps its own. A GM's test tool: nothing persists it across a restart.
================
*/
func (war *jobWar) forceAnimal(value int) string {
	if value < 0 || value > len(monster.JobWarActors) {
		return fmt.Sprintf("Job War: animal: 0 (drawn) or 1-%d.", len(monster.JobWarActors))
	}
	if value == 0 {
		war.actor.SetAnimal(0)
		return "Job War: the next caravans draw their animal."
	}
	actor := monster.JobWarActors[value-1]
	war.actor.SetAnimal(actor.Ref)
	return fmt.Sprintf("Job War: the next caravans are the %s.", actor.Name)
}
