/*
===========================================================================

wiring_admission.go - boot fill, then admission

The population's boot fill (fillBeforeTicking) and the readiness gate
that opens once it settles (admit and its testable order). Split out of
wiring.go on its own responsibility boundary; construction and Run stay
there and call in.

===========================================================================
*/
package main

import (
	"context"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

/*
================
fillBeforeTicking

Fills the world before its first tick: the population passes of the
bootFillSpan that ends now, run back to back on a driven clock
(simulation.RunBootFill). Until 2026-12 those passes ran on the ticker
and admission waited for them in real time, 46 s of every restart's
downtime for about half a second of work. now is the wall clock the
ticker is about to start at.
================
*/
func (application *gameWorldApplication) fillBeforeTicking(now time.Time) {
	population := application.population
	if population == nil {
		return
	}
	passes := population.FillBeforeAdmission(now.UnixMilli(), bootFillSpan, simulation.DefaultTickInterval, application.ticker)
	log.Infof(
		"boot: population filled in %s (%d passes over %s of world time, settled=%t)",
		time.Since(now).Round(time.Millisecond),
		passes,
		bootFillSpan,
		population.PopulationSettled(application.shardID),
	)
}

/*
================
admit

Opens readiness once the monster population's boot fill has settled. The
first population passes place every nest's monsters (tens of thousands of
spawns, each with ground placement); fillBeforeTicking runs them before
the first tick, so admission normally finds the world settled at its
first look. A fill the span did not settle goes on under the ticker in
ticks that run for hundreds of milliseconds, and readiness, which gates
admission-token minting and readyz, keeps new sessions out of those; the
transport listener is already up because it also answers the liveness
check. INFERENCE: the native GameServer finishes loading its worlds before
it accepts clients; this is the port's equivalent boundary. bootFillLimit
is liveness only, well under the job's healthy_deadline: a fill that never
settles opens with a warning.
================
*/
func (application *gameWorldApplication) admit(ctx context.Context) error {
	// Admission is the filling phase (#3186): healthz says so until the
	// population settles and the gate opens.
	application.transport.SetBootPhase(transport.BootPhaseFilling)
	started := time.Now()
	settled := func() bool {
		population := application.population
		return population == nil || population.PopulationSettled(application.shardID)
	}
	open := func(settled bool) {
		application.transport.SetBootPhase(transport.BootPhaseReady)
		application.readiness.Open()
		// The title and login follow admission, not the lease alone: a
		// leased but loading shard showed online with an empty roster.
		if application.reporter != nil {
			application.reporter.MarkAdmitting()
		}
		fill := "population settled"
		if !settled {
			fill = "population NOT settled; admitted at the bound"
		}
		log.Infof(
			"shard: GameWorld %q owns state and transport under its Agent lease (%s after %s)",
			application.shardID,
			fill,
			time.Since(started).Round(time.Millisecond),
		)
	}
	admitWhenSettled(ctx, admission{
		settled: settled,
		open:    open,
		poll:    simulation.DefaultTickInterval,
		limit:   bootFillLimit,
	})
	return nil
}

/*
================
admission

What admitWhenSettled needs, as plain functions so the order is testable.
================
*/
type admission struct {
	settled     func() bool
	open        func(settled bool)
	poll, limit time.Duration
}

/*
================
admitWhenSettled

Waits for the boot fill (or its bound), then opens readiness and says
which it was. A run cancelled before that never opens: Run is about to
drain.
================
*/
func admitWhenSettled(ctx context.Context, a admission) {
	settled := awaitBootFill(ctx, a.settled, a.poll, a.limit)
	if !settled && ctx.Err() == nil {
		log.Warnf("shard: monster population still filling after %s; admitting players anyway", a.limit)
	}
	select {
	case <-ctx.Done():
		return
	default:
	}
	a.open(settled)
}

/*
================
awaitBootFill

Polls settled every poll until it holds (true), the limit passes or ctx
ends (false).
================
*/
func awaitBootFill(ctx context.Context, settled func() bool, poll, limit time.Duration) bool {
	deadline := time.NewTimer(limit)
	defer deadline.Stop()
	ticker := time.NewTicker(poll)
	defer ticker.Stop()
	for !settled() {
		select {
		case <-ctx.Done():
			return false
		case <-deadline.C:
			return false
		case <-ticker.C:
		}
	}
	return true
}
