/*
===========================================================================

jobwar_tick.go - the Job War tick: schedule, road, notices, presence, map

Port-only, not native (SRO_JOB_WAR). One simulation tick hook ("job-war")
owns the walk, as the POC's caravan_event.go tick did: the GM lane only
queues commands and the hook applies them, so one goroutine drives the
Behemoth. The hook runs every simulation tick but steps the run once a
second (jobWarStepMs); the GM replies and the outbox (payments made on
the store goroutine) go out on every call.

Each step: the schedule (a run is made max(announceMinutes) before its
start, so its first notice is not skipped), Run.Tick, the events'
notices (the shard announcer's job war bucket) and goods (dropped at the
shedding Behemoth's live position, read right after the Tick), the
presence sample every 2 s (outside the ledger mutex: JobWarSample takes
the division's read door and flushes the lost loads first) and the map
sign (0x3FD6) every 2 s. No store IO here: a phase change, a threshold
or a done run wakes the store goroutine (jobwar.go).

===========================================================================
*/
package main

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf16"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// jobWarHookName names the tick hook in slow-hook reports.
	jobWarHookName = "job-war"
	// jobWarStepMs spaces the run's steps (JOB_WAR.md: tick every 1 s).
	jobWarStepMs = 1000
	// jobWarSampleMs spaces the presence samples; each adds this much
	// presence (JOB_WAR.md "Hunters": +2 s every 2 s).
	jobWarSampleMs         = 2000
	jobWarFallbackMs       = 90_000
	jobWarPlacementRetryMs = 10_000
	jobWarBaseTier         = 1
	jobWarMaxTier          = 3
	// jobWarMapMs spaces the map sign pushes (the POC's caravanEventMapMs).
	jobWarMapMs = 2000
	// opJobWarMap is the port-only map sign push: the beta roster body
	// (wire.EncodeBetaPlayerMap) under its own opcode, read by the
	// client's job war map owner.
	opJobWarMap uint16 = 0x3FD6
	// jobWarScheduleLead is the least lead a scheduled run is made with
	// when no announcement asks for more.
	jobWarScheduleLead = time.Minute
)

// The shard notices (JOB_WAR.md "Announcements"). Players read the event
// as the caravan, named after the animal the run drew once it departs
// (monster.JobWarActors), and the road by its title (jobwar.RouteTitle):
// no run id, waypoint count or route key. The announcer clamps a line to
// the client's notice budget (chat.MaxChatNoticeUnits); these fit with
// the shipped road's names.
const (
	jobWarNoticeAnnounce    = "The caravan (%s) leaves %s in %d min."
	jobWarNoticeDeparted    = "The %s caravan has left %s! Thieves, rob it; hunters, escort it."
	jobWarNoticeFerry       = "The %s caravan boards the ferry."
	jobWarNoticeArrived     = "The %s caravan reached %s: %d load(s) shed, %d participant(s)."
	jobWarNoticeEnded       = "The %s caravan has left the road; the rewards are paid."
	jobWarNoticeInterrupted = "The %s caravan was stopped; what was acquired is paid."
	// jobWarUnnamedPlace stands for a waypoint the route file left unnamed.
	jobWarUnnamedPlace = "the road"
)

/*
================
installJobWarTick

Seats the simulation actor and the "job war" tick hook. Off (no
controller) or without a monster population, nothing is installed.
================
*/
func (game *gameplayPlane) installJobWarTick(ticker *simulation.Ticker) {
	war := game.jobWar
	if war == nil {
		return
	}
	if ticker.Monsters == nil || ticker.Monsters.Monsters == nil {
		simulation.JobWarLog.Warn("jobwar: no monster population, the Behemoth cannot walk; no tick installed")
		return
	}
	war.attach(&simulationJobWarActor{ops: ticker.Monsters, division: game.divisionID}, war.world)
	war.debugGame = game
	ticker.Hooks = append(ticker.Hooks, simulation.NamedTickHook{Name: jobWarHookName, Hook: war.tick},
		simulation.NamedTickHook{Name: "jobWarDebug", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return war.tickDebug(ticker, nowMs)
		}})
}

/*
================
jobWar.tick

The hook: the outbox and the GM commands at every call, the run's step
once a second, and between steps the walk's next leg as soon as one
ends (Run.Continue).
================
*/
func (war *jobWar) tick(nowMs int64) []simulation.DivisionFrames {
	war.mu.Lock()
	out := war.outbox
	war.outbox = nil
	war.mu.Unlock()
	for drained := false; !drained; {
		select {
		case command := <-war.commands:
			out = append(out, war.apply(command, nowMs)...)
		default:
			drained = true
		}
	}
	if war.stepAtMs == 0 || nowMs-war.stepAtMs >= jobWarStepMs {
		war.stepAtMs = nowMs
		war.recordStep()
		war.schedule(nowMs)
		out = append(out, war.advance(nowMs)...)
	} else if war.run != nil {
		// Between steps the Behemoth heads on the moment a leg ends
		// (Run.Continue): no stand on a waypoint until the next step.
		if events := war.run.Continue(nowMs, war.actor); len(events) > 0 {
			out = append(out, war.handle(events, nowMs)...)
		}
	}
	out = append(out, war.spillDrops(nowMs)...)
	return append(out, war.actor.TakeFrames()...)
}

/*
================
jobWar.isLive

A run exists and is not done.
================
*/
func (war *jobWar) isLive() bool {
	return war.run != nil && war.run.Phase != jobwar.PhaseDone
}

/*
================
jobWar.schedule

Makes the next scheduled run once its first announcement is due, unless
a run is live (one Behemoth per shard), the ledgers are not restored yet
(a run the boot restores must be known first), or that occurrence
already ran (a GM stop before its start, or a restart inside its sale
window).
================
*/
func (war *jobWar) schedule(nowMs int64) {
	if war.isLive() || !war.restored.Load() {
		return
	}
	lib := war.library()
	now := time.UnixMilli(nowMs).In(war.setup.loc)
	occ, ok := jobwar.NextOccurrence(lib.cfg, now, war.setup.loc)
	if !ok {
		return
	}
	lead := jobWarScheduleLead
	for _, minutes := range lib.cfg.AnnounceMinutes {
		lead = max(lead, time.Duration(minutes)*time.Minute)
	}
	if now.Before(occ.Start.Add(-lead)) {
		return
	}
	if id := jobwar.RunID(occ); id == war.lastRunID || war.known(id) {
		return
	}
	route := lib.routes[occ.Slot.Route]
	war.begin(occ, route, "schedule")
}

/*
================
jobWar.known

Whether the ledgers already hold run id.
================
*/
func (war *jobWar) known(id string) bool {
	war.mu.Lock()
	defer war.mu.Unlock()
	_, ok := war.runs[id]
	return ok
}

/*
================
jobWar.begin

Makes the run of occ on route (the slot's road, or a GM's cut of it)
and its ledger. Refused when a run with the same id already ran (two GM
starts of one route in one minute would share payout keys). With a
dailyRunCap, the characters already rewarded in that many runs today
are held out of the new ledger (dailyCapped).
================
*/
func (war *jobWar) begin(occ jobwar.Occurrence, route []jobwar.Waypoint, who string) (*jobwar.Run, bool) {
	cfg := war.config()
	rc := cfg.Routes[occ.Slot.Route]
	run := jobwar.NewRun(occ, route, rc, cfg.Load, cfg.AnnounceMinutes)
	return war.installRun(run, occ, who)
}

// installRun registers one prepared route and its independent payout ledger.
func (war *jobWar) installRun(run *jobwar.Run, occ jobwar.Occurrence, who string) (*jobwar.Run, bool) {
	cfg := war.config()
	rc := cfg.Routes[occ.Slot.Route]
	if run.ID == war.lastRunID || war.known(run.ID) {
		return nil, false
	}
	ledger := jobwar.NewLedger(run.ID, cfg, rc)
	ledger.SetDailyCapped(war.dailyCapped(cfg.DailyRunCap))
	war.mu.Lock()
	war.runs[run.ID] = &jobWarRunState{ledger: ledger, route: occ.Slot.Route, phase: run.Phase, openPhase: run.Phase,
		rewards: cfg.Rewards, rc: rc}
	war.mu.Unlock()
	war.run, war.lastRunID = run, run.ID
	war.raid = simulation.CaravanRaid{}
	war.nextAmbushMs = 0
	war.drawn, war.sampleAtMs, war.graceUntilMs = 0, 0, 0
	war.live.Store(ledger)
	simulation.JobWarLog.WithField("run", run.ID).Infof("jobwar: %s: run made on the %s road, departure %s",
		who, occ.Slot.Route, occ.Start.Format(time.DateTime))
	return run, true
}

/*
================
jobWar.dailyCapped

The characters rewarded in at least limit runs that ended today (the
shard's day); none when limit is 0. An unreadable store holds no one:
the cap is looser for that run, never a reward lost.
================
*/
func (war *jobWar) dailyCapped(limit int) []int64 {
	if limit <= 0 {
		return nil
	}
	runs, err := war.store.RunsRewardedOn(war.setup.now().In(war.setup.loc))
	if err != nil {
		simulation.JobWarLog.WithError(err).Warn("jobwar: runs rewarded today unreadable; the daily run cap holds no one this run")
		return nil
	}
	var capped []int64
	for char, n := range runs {
		if n >= limit {
			capped = append(capped, char)
		}
	}
	return capped
}

/*
================
jobWar.ledger

The ledger of the run in force; nil without one.
================
*/
func (war *jobWar) ledger() *jobwar.Ledger {
	if war.run == nil {
		return nil
	}
	war.mu.Lock()
	defer war.mu.Unlock()
	if st := war.runs[war.run.ID]; st != nil {
		return st.ledger
	}
	return nil
}

//============================================================================

/*
================
jobWar.advance

One step of the run in force: its Tick, the events, the Behemoth's
position, the presence sample and the map sign.
================
*/
func (war *jobWar) advance(nowMs int64) []simulation.DivisionFrames {
	if war.run == nil {
		return war.mapSign(nowMs)
	}
	prior := war.run.GID
	out := war.handle(war.run.Tick(nowMs, war.actor), nowMs)
	if prior != 0 && war.run != nil && war.run.GID != 0 && war.run.GID != prior {
		war.mapAtMs = nowMs - jobWarMapMs
		hp, maximum, ok := war.actor.HP(war.run.GID)
		simulation.JobWarLog.WithFields(log.Fields{
			"run": war.run.ID, "gid": war.run.GID, "previous": prior, "hp": hp, "maxHP": maximum,
			"available": ok, "cargo": war.run.CargoLabel(nowMs),
		}).Info("jobwar: ferry handoff")
	}
	war.track(nowMs)
	out = append(out, war.sample(nowMs)...)
	return append(out, war.mapSign(nowMs)...)
}

/*
================
jobWar.handle

Publishes a Tick's (or an Interrupt's) events: the shard notices, the
ferry's presence grace, the goods of a load, the arrival's sale window,
then records the phase.
================
*/
func (war *jobWar) handle(events []jobwar.Event, nowMs int64) []simulation.DivisionFrames {
	run := war.run
	ledger := war.ledger()
	var out []simulation.DivisionFrames
	for _, ev := range events {
		// ev.At names the place: the run's first waypoint for the
		// announcements and the departure, the last waypoint.
		place := ev.At.Name
		if place == "" {
			place = jobWarUnnamedPlace
		}
		switch ev.Kind {
		case jobwar.EventAnnounce:
			war.world.Announce(fmt.Sprintf(jobWarNoticeAnnounce, war.routeTitle(run.Route), place, ev.Minutes), nowMs)
		case jobwar.EventDeparted:
			war.world.Announce(fmt.Sprintf(jobWarNoticeDeparted, war.actor.Animal(), place), nowMs)
		case jobwar.EventFerry:
			ledger.BeginFerry()
			war.world.Announce(fmt.Sprintf(jobWarNoticeFerry, war.actor.Animal()), nowMs)
		case jobwar.EventLoad:
			war.mapAtMs = nowMs - jobWarMapMs
			war.announceBreak(nowMs)
			out = append(out, war.dropLoad(ev, nowMs)...)
		case jobwar.EventArrived:
			ledger.MarkArrived(nowMs)
			simulation.JobWarLog.WithFields(log.Fields{"run": run.ID, "gid": ev.GID}).
				Infof("jobwar: run arrived at %s (%d loads shed)", place, run.Loads)
			war.world.Announce(fmt.Sprintf(jobWarNoticeArrived, war.actor.Animal(), place, run.Loads, len(ledger.Earners())), nowMs)
		case jobwar.EventEnded:
			ledger.MarkArrived(nowMs)
			simulation.JobWarLog.WithFields(log.Fields{"run": run.ID, "gid": ev.GID}).Infof("jobwar: run ended at %s", place)
			war.world.Announce(fmt.Sprintf(jobWarNoticeEnded, war.actor.Animal()), nowMs)
		case jobwar.EventInterrupted:
			// The sale window closes from the stop (task 6 ruling).
			ledger.MarkArrived(nowMs)
			war.logInterrupted(ev)
			war.world.Announce(fmt.Sprintf(jobWarNoticeInterrupted, war.actor.Animal()), nowMs)
		}
	}
	war.notePhase(nowMs)
	return out
}

/*
================
jobWar.logInterrupted

Why the run was interrupted. A lost Behemoth or a run past its budget is
a fault: Warn, with the gid, its last tracked position (the previous
tick's, still held while handle runs), the last waypoint it stood on
and the one it was walking to. A GM stop or a shutdown is the plan:
Info.
================
*/
func (war *jobWar) logInterrupted(ev jobwar.Event) {
	run := war.run
	entry := simulation.JobWarLog.WithFields(log.Fields{"run": run.ID, "reason": ev.Reason.String(), "gid": ev.GID})
	switch ev.Reason {
	case jobwar.EndDeadline, jobwar.EndLost:
		where := "no tracked position"
		if at, ok := war.behemothAt(); ok {
			where = fmt.Sprintf("region %d (%.0f, %.0f)", at.RegionID, at.X, at.Z)
		}
		entry.Warnf("jobwar: run interrupted (%s): Behemoth %d last at %s, last waypoint %d %q, walking to waypoint %d/%d",
			ev.Reason, ev.GID, where, ev.At.Region, ev.At.Name, ev.Next, run.Waypoints()-1)
	default:
		entry.Infof("jobwar: run interrupted (%s)", ev.Reason)
	}
}

/*
================
jobWar.notePhase

Records the run's phase for the store. A phase change wakes the store
goroutine (flush at each phase change); leaving the ferry opens the
ferry grace; a done run queues its settlement and leaves the live seat.
================
*/
func (war *jobWar) notePhase(nowMs int64) {
	run := war.run
	war.mu.Lock()
	st := war.runs[run.ID]
	if st == nil || st.phase == run.Phase {
		war.mu.Unlock()
		return
	}
	from := st.phase
	st.phase = run.Phase
	if run.Phase == jobwar.PhaseDone {
		st.endedMs = nowMs
	} else {
		st.openPhase = run.Phase
	}
	graceS := st.rc.FerryGraceS
	war.mu.Unlock()
	if from == jobwar.PhaseFerry {
		war.graceUntilMs = nowMs + int64(graceS)*msPerSecondJobWar
	}
	simulation.JobWarLog.WithField("run", run.ID).Infof("jobwar: phase %s -> %s", jobWarPhaseName(from), jobWarPhaseName(run.Phase))
	if run.Phase != jobwar.PhaseDone {
		war.signal()
		return
	}
	war.live.Store(nil)
	war.setWhere(simulation.Spawn{}, false)
	war.enqueue(jobWarJob{kind: jobWarJobSettle, runID: run.ID})
}

/*
================
jobWarPendingDrop

A load still being spilled: its shedder, where it fell, the run and the
heaps left to drop.
================
*/
type jobWarPendingDrop struct {
	gid   uint32
	at    simulation.Spawn
	runID string
	left  int
}

// jobWarDropBatch is how many heaps the drops spill a tick (owner,
// 2026-12-01): a 234-heap load spawns over six ticks, not in one burst
// of entities every viewer must create at once.
const jobWarDropBatch = 40

/*
================
jobWar.dropLoad

One load: Heaps heaps of the configured goods around the shedding
Behemoth's live position (its last waypoint when the read fails),
queued and spilled jobWarDropBatch a tick from this one (spillDrops).
================
*/
func (war *jobWar) dropLoad(ev jobwar.Event, nowMs int64) []simulation.DivisionFrames {
	at, ok := war.actor.Where(ev.GID, nowMs)
	if !ok {
		at = jobWarSpawnOf(ev.At)
	}
	lc := war.config().Load
	if len(lc.Goods) == 0 || ev.Heaps <= 0 {
		return nil
	}
	war.drops = append(war.drops, jobWarPendingDrop{gid: ev.GID, at: at, runID: war.run.ID, left: ev.Heaps})
	simulation.JobWarLog.WithField("run", war.run.ID).Infof("jobwar: load %d shed (%d heaps of %d goods) at region %d (%.0f, %.0f)",
		war.run.Loads, ev.Heaps, lc.GoodsQty, at.RegionID, at.X, at.Z)
	return nil
}

/*
================
jobWar.spillDrops

Drops up to jobWarDropBatch heaps of the queued loads, oldest first,
each a heap of the configured goods drawn in turn and stamped with its
run's marker. Called every tick; a load outlives its run's end (its
goods are already the thieves' to take).
================
*/
func (war *jobWar) spillDrops(nowMs int64) []simulation.DivisionFrames {
	if len(war.drops) == 0 {
		return nil
	}
	lc := war.config().Load
	if len(lc.Goods) == 0 {
		war.drops = nil
		return nil
	}
	var out []simulation.DivisionFrames
	for budget := jobWarDropBatch; budget > 0 && len(war.drops) > 0; {
		drop := &war.drops[0]
		count := min(budget, drop.left)
		names := make([]string, count)
		for i := range names {
			names[i] = lc.Goods[war.drawn%len(lc.Goods)]
			war.drawn++
		}
		budget -= count
		drop.left -= count
		batch := jobWarDrop{gid: drop.gid, at: drop.at, names: names, qty: uint16(lc.GoodsQty), runID: drop.runID, nowMs: nowMs}
		frames := jobWarFrames(war.world.DropGoods(batch))
		if len(frames) > 0 {
			out = append(out, simulation.DivisionFrames{SourceGID: drop.gid, DivisionID: war.setup.division, Frames: frames})
		}
		if drop.left == 0 {
			war.drops = war.drops[1:]
		}
	}
	return out
}

/*
================
jobWar.track

The Behemoth's live position, for the teleport, the kills, the sample
and the map sign.
================
*/
func (war *jobWar) track(nowMs int64) {
	if war.run.GID == 0 {
		war.setWhere(simulation.Spawn{}, false)
		return
	}
	at, ok := war.actor.Where(war.run.GID, nowMs)
	war.setWhere(at, ok)
}

/*
================
jobWar.setWhere
================
*/
func (war *jobWar) setWhere(at simulation.Spawn, ok bool) {
	war.mu.Lock()
	defer war.mu.Unlock()
	war.where, war.whereOK = at, ok
}

/*
================
jobWar.behemothAt

The Behemoth's last ticked position; false while none walks. Safe from
any goroutine (the teleport handler, the kill hook).
================
*/
func (war *jobWar) behemothAt() (simulation.Spawn, bool) {
	war.mu.Lock()
	defer war.mu.Unlock()
	return war.where, war.whereOK
}

/*
================
jobWar.sample

Every jobWarSampleMs while a Behemoth walks: the division's characters
against its position into the ledger. The ferry grace is open on the
dock and for ferryGraceS after the crossing. Threshold notices go to
their characters, and a threshold crossed is flushed at once.
================
*/
func (war *jobWar) sample(nowMs int64) []simulation.DivisionFrames {
	at, ok := war.behemothAt()
	if !ok || nowMs-war.sampleAtMs < jobWarSampleMs {
		return nil
	}
	war.sampleAtMs = nowMs
	grace := war.run.Phase == jobwar.PhaseFerry || nowMs < war.graceUntilMs
	samples := war.world.Sample(at)
	out := war.escortAmbush(at, samples, nowMs, grace)
	notices := war.ledger().Sample(nowMs, jobWarSampleMs, samples, grace)
	if len(notices) == 0 {
		return out
	}
	war.signal()
	for _, n := range notices {
		out = append(out, jobWarNotice(war.setup.division, n.CharID, n.Text))
	}
	return out
}

/*
================
jobWar.mapSign

The map sign to the whole division: the Behemoth's position every
jobWarMapMs, or one empty roster once it is gone.
================
*/
func (war *jobWar) mapSign(nowMs int64) []simulation.DivisionFrames {
	at, ok := war.behemothAt()
	var rows []wire.BetaMapPlayer
	switch {
	case ok && war.run != nil && nowMs-war.mapAtMs >= jobWarMapMs:
		rows = []wire.BetaMapPlayer{{Gid: war.run.GID, RegionID: at.RegionID, X: float32(at.X), Z: float32(at.Z), Name: war.run.CargoLabel(nowMs)}}
		war.mapShown = true
	case !ok && war.mapShown:
		war.mapShown = false
	default:
		return nil
	}
	war.mapAtMs = nowMs
	frame := simulation.Frame{Opcode: opJobWarMap, Payload: wire.EncodeBetaPlayerMap(rows)}
	return []simulation.DivisionFrames{{DivisionID: war.setup.division, Frames: []simulation.Frame{frame}}}
}

//============================================================================

/*
================
jobWarNotice

One private notice (channel 7: the banner and the chat log) for one
character of the division, cut into lines the client's notice budget
holds (a GM status runs longer than one).
================
*/
func jobWarNotice(division string, charID int64, text string) simulation.DivisionFrames {
	lines := jobWarNoticeLines(text)
	frames := make([]simulation.Frame, 0, len(lines))
	for _, line := range lines {
		frame := wire.NotificationFrame(line)
		frames = append(frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
	}
	return simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: charID, Frames: frames}
}

/*
================
jobWarNoticeLines

text cut at spaces into lines of at most chat.MaxChatNoticeUnits UTF-16
units; a word longer than a line is cut where the line ends.
================
*/
func jobWarNoticeLines(text string) []string {
	var lines []string
	line := ""
	for _, word := range strings.Fields(text) {
		candidate := word
		if line != "" {
			candidate = line + " " + word
		}
		if len(utf16.Encode([]rune(candidate))) <= chat.MaxChatNoticeUnits {
			line = candidate
			continue
		}
		if line != "" {
			lines = append(lines, line)
		}
		runes := []rune(word)
		for len(utf16.Encode(runes)) > chat.MaxChatNoticeUnits {
			cut := len(runes)
			for len(utf16.Encode(runes[:cut])) > chat.MaxChatNoticeUnits {
				cut--
			}
			lines = append(lines, string(runes[:cut]))
			runes = runes[cut:]
		}
		line = string(runes)
	}
	if line != "" {
		lines = append(lines, line)
	}
	return lines
}

/*
================
jobWar.routeTitle

The road's name as players read it. The config cannot change under a
live run (a reload is refused), so the run's route reads the same.
================
*/
func (war *jobWar) routeTitle(route string) string {
	return jobwar.RouteTitle(route, war.config().Routes[route])
}

/*
================
jobWarWaypointName

The name /jobwar status gives a waypoint: its own, or the road's and
the region when it has none.
================
*/
func jobWarWaypointName(w jobwar.Waypoint, routeName string) string {
	if w.Name != "" {
		return w.Name
	}
	return fmt.Sprintf("the %s road (region %d)", routeName, w.Region)
}

/*
================
jobWarSpawnOf

A waypoint as a simulation position.
================
*/
func jobWarSpawnOf(w jobwar.Waypoint) simulation.Spawn {
	return simulation.Spawn{RegionID: w.Region, X: float64(w.X), Y: float64(w.Y), Z: float64(w.Z)}
}

/*
================
jobWarPhaseName
================
*/
func jobWarPhaseName(p jobwar.Phase) string {
	switch p {
	case jobwar.PhaseAnnounced:
		return "announced"
	case jobwar.PhaseRoad:
		return "on the road"
	case jobwar.PhaseFerry:
		return "on the ferry"
	case jobwar.PhaseArrived:
		return "arrived"
	}
	return "done"
}

// escortAmbush reuses the presence sample. One timer per road, never
// one per escort, and no catch-up burst after a pause or ferry.
func (war *jobWar) escortAmbush(at simulation.Spawn, samples []jobwar.Sample, nowMs int64, grace bool) []simulation.DivisionFrames {
	if war.debugActive() || grace || war.run.Phase != jobwar.PhaseRoad {
		war.raid = simulation.CaravanRaid{}
		war.nextAmbushMs = 0
		return nil
	}
	if war.nextAmbushMs == 0 {
		war.nextAmbushMs = nowMs + jobWarDelay()
		return nil
	}

	radius := war.config().Radius
	var tier uint8
	for _, s := range samples {
		if s.Alive && s.OpenWorld && s.Role == jobwar.RoleHunter && s.Dist <= radius {
			tier = min(tier+1, jobWarMaxTier)
		}
	}
	// The event carries its own cargo. A passing hired agent must neither
	// start nor scale its ambushes. Player escorts increase the pack size.
	if nowMs < war.nextAmbushMs {
		if tier == 0 && !war.run.Empty() && war.raid.Target == war.run.GID && len(war.raid.Raiders) > 0 {
			return war.world.Raid(at, &war.raid, nowMs)
		}
		return nil
	}
	war.raid = simulation.CaravanRaid{Target: war.run.GID, SpawnMs: nowMs}
	tier = max(tier, jobWarBaseTier)
	n, err := war.world.Ambush(at, tier, nowMs, &war.raid)
	war.nextAmbushMs = nowMs + jobWarDelay()
	if n == 0 {
		// Try again further along the road if every placement was blocked.
		// Even a partially placed pack consumes the entire wave.
		war.nextAmbushMs = nowMs + jobWarPlacementRetryMs
	}
	entry := simulation.JobWarLog.WithFields(log.Fields{"run": war.run.ID, "region": at.RegionID, "tier": tier, "spawned": n})
	if err != nil {
		entry.WithError(err).Warn("jobwar: thief ambush failed")
		return nil
	}
	entry.Info("jobwar: thief ambush")
	return nil
}

// jobWarDelay keeps the run moving even on an entropy source failure.
func jobWarDelay() int64 {
	delay, err := caravan.AmbushDelay(combat.SecureRoll32767)
	if err != nil {
		simulation.JobWarLog.WithError(err).Warn("jobwar: using midpoint ambush delay")
		return jobWarFallbackMs
	}
	return delay
}

/*
================
jobWar.announceBreak

Explain the pause and the remaining cargo while players can see it.
================
*/
func (war *jobWar) announceBreak(nowMs int64) {
	lc := war.config().Load
	animal := war.actor.Animal()
	if war.run.Empty() {
		war.world.Announce(fmt.Sprintf("The %s caravan lost its last load! Repairs take %ds. Protected until arrival.", animal, jobwar.RecoverySeconds), nowMs)
		return
	}
	cargo := fmt.Sprintf("%d", war.run.Loads)
	if lc.MaxLoadsPerRun > 0 {
		cargo = fmt.Sprintf("%d of %d", war.run.Loads, lc.MaxLoadsPerRun)
	}
	war.world.Announce(fmt.Sprintf("The %s caravan lost load %s! Repairs take %ds. Protection lasts %ds from the hit.", animal, cargo, jobwar.RecoverySeconds, max(lc.CooldownS, jobwar.RecoverySeconds)), nowMs)
}
