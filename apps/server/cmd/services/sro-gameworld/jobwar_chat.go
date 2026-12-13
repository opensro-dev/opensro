// GM chat operations run on the same tick queue as the Job War console.
package main

import (
	"fmt"
	"time"

	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

// caravanCommand accepts only operations exposed by authenticated GM chat.
func (game *gameplayPlane) caravanCommand(division, name string, id int64, operation string) string {
	war := game.jobWar
	if war == nil || division != war.setup.division {
		return "Job War is unavailable."
	}
	cmd := jobWarCommand{gm: name, gmID: id}
	switch operation {
	case "start":
		cmd.op = jobWarOpStart
	case "stop":
		cmd.op = jobWarOpStop
	case "restart":
		cmd.op = jobWarOpRestart
	default:
		return "Unknown caravan command."
	}
	select {
	case war.commands <- cmd:
		return ""
	default:
		return "Job War is busy. Try again."
	}
}

// restart validates a complete replacement before interrupting the current
// route. A fresh key separates even same-minute settlements and goods.
func (war *jobWar) restart(cmd jobWarCommand, nowMs int64) (string, []simulation.DivisionFrames) {
	if war.loadErr != nil || !war.restored.Load() {
		return "Caravan restart refused. Routes or ledgers are unavailable.", nil
	}
	lib := war.library()
	name, ok := war.pickRoute(lib, 0, nowMs)
	if war.isLive() {
		name = war.run.Route
		_, ok = lib.routes[name]
	}
	if !ok || len(lib.routes[name]) == 0 {
		return "Caravan restart refused. Route unavailable.", nil
	}
	occ := jobwar.Occurrence{Slot: jobwar.Slot{Route: name}, Start: time.UnixMilli(nowMs).In(war.setup.loc)}
	cfg := war.config()
	next := jobwar.NewRun(occ, lib.routes[name], cfg.Routes[name], cfg.Load, cfg.AnnounceMinutes)
	next.ID = fmt.Sprintf("%s-r%d", next.ID, nowMs)
	if next.ID == war.lastRunID || war.known(next.ID) {
		return "Caravan restart already requested.", nil
	}
	var out []simulation.DivisionFrames
	if war.isLive() {
		out = war.handle(war.run.Interrupt(war.actor, jobwar.EndStop), nowMs)
	}
	if _, ok := war.installRun(next, occ, "gm restart "+cmd.gm); !ok {
		return "Caravan restart refused. Duplicate run.", out
	}
	return fmt.Sprintf("Caravan restarted: %s.", war.routeTitle(name)), out
}
