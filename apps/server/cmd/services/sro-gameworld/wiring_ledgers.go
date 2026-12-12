/*
===========================================================================

wiring_ledgers.go - the shard's port-only ledgers and their lifecycle

The seal board (wiring_sealboard.go) and job honor (wiring_jobhonor.go,
#3530) are port-only, not native: each is off by default behind its own
flag, and when on it opens a small database beside the shard's authority
state, flushes on its own timer while the world runs, and is flushed and
closed once at drain or when a failed boot rolls back. That shared
lifecycle lives here, so the application calls one owner for all of them.

The attendance ledger (wiring_attendance.go, #3255) is the same kind of
port-only ledger but writes through, so it has no timer: it is only
closed.

The ranked duel's Elo ledger (SRO_PVP_QUEUE, wiring_pvpduel.go) is
one more timed ledger of the same kind.

The Job War's ledger (SRO_JOB_WAR, jobwar.go) shares it too: its store
goroutine flushes and pays while the world runs, and its close
interrupts the live run, settles it and closes the store.

The AI caravans' memories (SRO_AI_CARAVANS, wiring_caravanai.go) share
it: they are written behind into the authority store, so they flush on
their own timer and once more at drain, before that store closes. A
failed boot never ran the tick, so their close then has nothing to write.

===========================================================================
*/
package main

import (
	"context"
	"errors"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/platform/honorstats"

	"golang.org/x/sync/errgroup"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/platform/attendance"
	"opensro.online/server/internal/platform/jobhonor"
	"opensro.online/server/internal/platform/pvprating"
	"opensro.online/server/internal/platform/sealboard"
)

/*
================
shardLedgers

The open ledgers; a nil one is switched off.
================
*/
type shardLedgers struct {
	honorMetrics *honorstats.Service
	// sealBoard is the weekly seal-drop counter; nil off.
	sealBoard *sealboard.Service
	// jobHonor is the job honor ledger; nil off.
	jobHonor *jobhonor.Service
	// attendance is the attendance calendar ledger; nil off.
	attendance *attendance.Service
	// caravans is the AI caravan runtime's memory flush; nil off.
	caravans *caravanai.Runtime
	// jobWar is the Job War controller; nil off.
	jobWar *jobWar
	// pvpRating is the ranked duel's Elo ledger; nil off.
	pvpRating *pvprating.Service
}

/*
================
installShardLedgers

Opens each ledger whose flag is on, seal board first.
================
*/
func installShardLedgers(application *gameWorldApplication, gameplay *gameplayPlane, shardID string) error {
	if err := installSealBoard(application, gameplay, shardID); err != nil {
		return err
	}
	if err := installJobHonor(application, gameplay, shardID); err != nil {
		return err
	}
	if err := installAttendance(application, gameplay, shardID); err != nil {
		return err
	}
	// After job honor: the event's payments award honor through it.
	if err := installJobWar(application, gameplay, shardID); err != nil {
		return err
	}
	if gameplay.honorEngine != nil {
		metrics := honorstats.New(store.DirForShardFromEnv(shardID))
		application.ledgers.honorMetrics = metrics
		gameplay.honorEngine.Observe = metrics.Observe
		gameplay.items.ObserveHonor = metrics.Observe
		if gameplay.betaSilk != nil {
			gameplay.betaSilk.ObservePlay = metrics.Play
		}
	}
	return installPvpDuel(application, gameplay, shardID)
}

/*
================
shardLedgers.run

Starts each open ledger's timer in the run group.
================
*/
func (ledgers *shardLedgers) run(group *errgroup.Group, ctx context.Context) {
	if m := ledgers.honorMetrics; m != nil {
		group.Go(func() error { m.Run(ctx); return nil })
	}
	if ledgers.sealBoard != nil {
		group.Go(func() error {
			ledgers.sealBoard.Run(ctx)
			return nil
		})
	}
	if ledgers.jobHonor != nil {
		group.Go(func() error {
			ledgers.jobHonor.Run(ctx)
			return nil
		})
	}
	if ledgers.caravans != nil {
		group.Go(func() error {
			ledgers.caravans.Run(ctx)
			return nil
		})
	}
	if ledgers.jobWar != nil {
		group.Go(func() error {
			ledgers.jobWar.Run(ctx)
			return nil
		})
	}
	if ledgers.pvpRating != nil {
		group.Go(func() error {
			ledgers.pvpRating.Run(ctx)
			return nil
		})
	}
}

/*
================
shardLedgers.close

Flushes and closes each open ledger, seal board first and the Job War
before job honor (its last payments award honor); every error is kept.
================
*/
func (ledgers *shardLedgers) close() error {
	var err error
	if ledgers.sealBoard != nil {
		err = errors.Join(err, ledgers.sealBoard.Close())
	}
	// Before job honor closes: the interrupted run's online payments
	// award honor through it.
	if ledgers.jobWar != nil {
		err = errors.Join(err, ledgers.jobWar.Close())
	}
	if ledgers.jobHonor != nil {
		err = errors.Join(err, ledgers.jobHonor.Close())
	}
	if ledgers.attendance != nil {
		err = errors.Join(err, ledgers.attendance.Close())
	}
	if ledgers.caravans != nil {
		err = errors.Join(err, ledgers.caravans.Close())
	}
	if ledgers.pvpRating != nil {
		err = errors.Join(err, ledgers.pvpRating.Close())
	}
	if m := ledgers.honorMetrics; m != nil {
		m.Flush()
	}
	return err
}
