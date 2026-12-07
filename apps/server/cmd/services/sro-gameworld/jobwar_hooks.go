/*
===========================================================================

jobwar_hooks.go - action.JobWarHooks over the Job War's run ledgers

Port-only, not native (SRO_JOB_WAR). The action layer's seams (the
marked sale, the job kill, the world entry's payment) call these on
action goroutines, maybe under the division lock or inside a door. So a
hook never takes the division lock or a door and never pays: it takes
the controller's mu only to find a ledger, then the ledger's own mutex.
A thief sale is written through to the store at once (a credit is never
lost), as is any row it issues after the run's end, paid by the store
goroutine (jobwar.go), which may take the division lock. Pending, Paid and
GoldLeft read and write the store (SQLite IO, no lock of ours).

The sale picks its ledger by the marker's run id: the live run, or a
done run still inside its sale window. A kill counts only against the
live run, measured from the Behemoth's last ticked position.

===========================================================================
*/
package main

import (
	"fmt"
	"time"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// The private notices the hooks send.
const (
	jobWarNoticeKill = "Caravan: kill %d/%d credited, paid when the caravan ends."
)

/*
================
jobWarHooks
================
*/
type jobWarHooks struct {
	war *jobWar
}

var _ action.JobWarHooks = jobWarHooks{}

/*
================
jobWar.ledgerFor

The ledger of runID (live, or done inside its sale window), the rewards
the run was made with, and the config in force; nil when the run is
unknown or expired.
================
*/
func (war *jobWar) ledgerFor(runID string) (*jobwar.Ledger, jobwar.Rewards, jobwar.Config) {
	war.mu.Lock()
	defer war.mu.Unlock()
	if st := war.runs[runID]; st != nil {
		return st.ledger, st.rewards, war.lib.cfg
	}
	return nil, jobwar.Rewards{}, war.lib.cfg
}

/*
================
jobWarHooks.GoodsSold

A committed Thief Town sale of runID's goods, worth micro micro-stars:
the ledger shares it with the seller's qualifying party (SellMarked).
The sale is written through; before the run's end it waits for the
settlement, after it the rows it issued are written through and paid to
their earners online (the others at their next world entry). The sale
shows no notice of its own (owner, 2026-12-01): the payment says it.
================
*/
func (h jobWarHooks) GoodsSold(c *enterworld.Character, runID string, micro int64, now time.Time) []wire.Frame {
	ledger, rewards, _ := h.war.ledgerFor(runID)
	if ledger == nil || c == nil {
		return nil
	}
	sale, rows, ok := ledger.SellMarked(action.JobWarSampleOf(c, 0), micro, rewards.ThiefSale, now.UnixMilli())
	if !ok {
		return nil
	}
	if err := h.war.store.AddThiefSale(runID, sale); err != nil {
		simulation.JobWarLog.WithError(err).Warn("jobwar: thief sale not written through; the next flush keeps it in the ledger")
	}
	h.war.signal()
	simulation.JobWarLog.WithField("run", runID).Infof("jobwar: %s sold %.4f stars, shared with %v",
		c.Name, float64(sale.Micro)/jobwar.MicroStarsPerStar, sale.Members)
	if len(rows) > 0 {
		if err := h.war.store.AddPayouts(rows); err != nil {
			simulation.JobWarLog.WithError(err).Warn("jobwar: thief rows pending; the next flush writes them")
		}
		h.war.enqueue(jobWarJob{kind: jobWarJobPayOnline, runID: runID})
	}
	return nil
}

/*
================
jobWarHooks.JobKill

A committed job kill, against the live run: the victim's distance is
measured from the Behemoth's last ticked position. A credit is flushed
at once and told to the killer.
================
*/
func (h jobWarHooks) JobKill(killer, victim *enterworld.Character, victimAt simulation.Spawn, now time.Time) []action.RecipientFrames {
	ledger := h.war.live.Load()
	at, walking := h.war.behemothAt()
	if ledger == nil || !walking || killer == nil || victim == nil {
		return nil
	}
	kill := jobwar.Kill{
		// The killer's distance is not a rule (JOB_WAR.md "Kills"): only
		// the victim must stand inside the radius.
		Killer: action.JobWarSampleOf(killer, 0),
		Victim: action.JobWarSampleOf(victim, simulation.WorldDistance2D(victimAt, at)),
	}
	count, credited := ledger.CreditKill(kill, now.UnixMilli())
	if !credited {
		return nil
	}
	h.war.signal()
	cfg := h.war.config()
	frame := wire.NotificationFrame(fmt.Sprintf(jobWarNoticeKill, count, cfg.KillCap))
	return []action.RecipientFrames{{CharacterID: killer.ID, Frames: []wire.Frame{frame}}}
}

/*
================
jobWarHooks.Pending
================
*/
func (h jobWarHooks) Pending(c *enterworld.Character) []jobwar.Payout {
	if c == nil {
		return nil
	}
	return h.war.store.Unpaid(c.ID)
}

/*
================
jobWarHooks.Paid
================
*/
func (h jobWarHooks) Paid(p jobwar.Payout, goldCredited int64, at time.Time) error {
	return h.war.store.MarkPaid(p, goldCredited, at)
}

/*
================
jobWarHooks.GoldLeft

What the account may still be credited today under dailyGoldCap, the day
read in the shard's zone; -1 when no cap applies.
================
*/
func (h jobWarHooks) GoldLeft(account string, at time.Time) int64 {
	limit := h.war.config().DailyGoldCap
	if limit == 0 {
		return -1
	}
	return max(limit-h.war.store.GoldPaidToday(account, at.In(h.war.setup.loc)), 0)
}

//============================================================================

/*
================
registerJobWarTeleport

The world map sign's teleport onto the Behemoth (action.
RegisterJobWarTeleport), at its last ticked position, one per
teleport.cooldownS per player. Off, no handler is registered.
================
*/
func (game *gameplayPlane) registerJobWarTeleport(hub *transport.Hub) {
	war := game.jobWar
	if war == nil {
		return
	}
	cooldownMs := int64(war.config().TeleportCooldownS) * msPerSecondJobWar
	game.items.RegisterJobWarTeleport(hub, war.behemothAt, cooldownMs)
}
