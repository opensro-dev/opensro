/*
===========================================================================

wiring_enragedhunt_rewards.go - the Enraged adapter's ranked rewards

Port-only, custom (SRO_SERVER_MISSIONS; owner, 2026-12-22). The hunt
hands each spawn its rewards (enragedhunt.Rewards, nil for none); the
adapter keeps them by gid and answers the settlement's one question at
the unique's death (action.Runtime.EnragedUniqueKilled): the
eligibility rules, the reservation, and every rank's bonus picks drawn
now from the Enraged Bonus Loot table (rewarddraw, the draw Treasure
Rush shares). It answers once per unique; the record goes with the
unique's key (enragedWorld.Forget). Nothing here survives a restart,
and neither does a hunt.

===========================================================================
*/
package main

import (
	"math/rand/v2"
	"time"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/rewarddraw"
)

const (
	// enragedChanceDomain is the seal chances' domain: parts per million.
	enragedChanceDomain = 1_000_000
	// enragedSettleGrace is how long a killed unique may wait for its
	// settlement's question before the adapter reports it killed with
	// its record unanswered (the Treasure Rush chest's grace).
	enragedSettleGrace = treasureSettleGrace
)

/*
================
enragedGid
================
*/
type enragedGid struct {
	division string
	gid      uint32
}

/*
================
enragedRewardRecord

A placed unique's rules, whether its death was answered, and whether
the settlement ranked it (with the chat lines it ranked). A record the
event forgot before its death was ranked (a slot cancelled between the
HP commit and the settlement) stays, marked forgotten, for the
settlement; the ranking or the grace drops it.
================
*/
type enragedRewardRecord struct {
	rules    *enragedhunt.Rewards
	answered bool
	ranked   bool
	ranking  []string
	// forgottenAtMs is when the event forgot the unique; zero while
	// the event still holds it.
	forgottenAtMs int64
}

/*
================
enragedWorld.remember

Keeps the rules of the unique the population placed as gid (no record
for a refused spawn or one without rewards).
================
*/
func (w *enragedWorld) remember(division string, gid uint32, rules *enragedhunt.Rewards) {
	if gid == 0 || rules == nil {
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.rewards == nil {
		w.rewards = map[enragedGid]*enragedRewardRecord{}
	}
	w.rewards[enragedGid{division, gid}] = &enragedRewardRecord{rules: rules}
}

/*
================
enragedWorld.forgetRewards

Drops the record of the unique placed as gid once its death was
ranked; an unranked one is marked forgotten and kept for a settlement
still to come. Forgotten records past the grace go.
================
*/
func (w *enragedWorld) forgetRewards(division string, gid uint32, nowMs int64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for key, record := range w.rewards {
		if record.forgottenAtMs != 0 && nowMs-record.forgottenAtMs >= enragedSettleGrace.Milliseconds() {
			delete(w.rewards, key)
		}
	}
	key := enragedGid{division, gid}
	record := w.rewards[key]
	if record == nil || record.ranked {
		delete(w.rewards, key)
		return
	}
	record.forgottenAtMs = nowMs
}

/*
================
enragedWorld.settled

Whether the death of the unique placed as gid, at endedAtMs, is done
with its settlement (no record, the record ranked, or the grace
passed), and the lines it ranked. Until then the adapter reads the
unique as placed, so the event never ends the slot (and forgets the
record) between the HP commit and the settlement's ranking.
================
*/
func (w *enragedWorld) settled(division string, gid uint32, endedAtMs int64) (bool, []string) {
	w.mu.Lock()
	record := w.rewards[enragedGid{division, gid}]
	done := record == nil || record.ranked
	var ranking []string
	if record != nil {
		ranking = record.ranking
	}
	w.mu.Unlock()
	return done || w.monsters.CurrentTimeMillis()-endedAtMs >= enragedSettleGrace.Milliseconds(), ranking
}

/*
================
enragedWorld.ranked

The settlement's ranking of an answered death (Runtime.EnragedUniqueRanked):
kept for the event's chat; a record the event already forgot goes.
================
*/
func (w *enragedWorld) ranked(r action.EnragedRanking) {
	w.mu.Lock()
	defer w.mu.Unlock()
	key := enragedGid{r.Division, r.Gid}
	record := w.rewards[key]
	if record == nil {
		return
	}
	record.ranked, record.ranking = true, r.Lines
	if record.forgottenAtMs != 0 {
		delete(w.rewards, key)
	}
}

/*
================
enragedWorld.killed

The settlement's question at the unique's death (inside its fatal door,
which runs once): the rules and each rank's picks, once.
================
*/
func (w *enragedWorld) killed(kill action.EnragedKill) action.EnragedRewards {
	w.mu.Lock()
	defer w.mu.Unlock()
	record := w.rewards[enragedGid{kill.Division, kill.Gid}]
	if record == nil || record.answered {
		return action.EnragedRewards{}
	}
	record.answered = true
	rules := record.rules
	out := action.EnragedRewards{Known: true, Reservation: time.Duration(rules.ReservationMs) * time.Millisecond,
		Eligibility: action.EnragedEligibility{TenureMs: rules.TenureMs, RangeUnits: rules.RangeUnits, DeadGraceMs: rules.DeadGraceMs}}
	for _, draws := range rules.BonusDraws {
		out.Bonus = append(out.Bonus, enragedPicks(rewarddraw.Draw(rules.BonusLoot, rules.Pools, draws, w.randomIntN())))
	}
	out.MinShareBP, out.OrdinaryKeepPPM = rules.MinShareBP, rules.OrdinaryKeepPPM
	out.Honor, out.HonorMinShareBP, out.HonorMinHealBP = rules.HonorPoints, rules.HonorMinShareBP, rules.HonorMinHealBP
	if rules.Seals != nil {
		out.Seals = make([]action.EnragedSealCount, 0, len(rules.Seals))
		for _, seals := range rules.Seals {
			out.Seals = append(out.Seals, action.EnragedSealCount{Sun: w.drawSeals(seals.Sun), Moon: w.drawSeals(seals.Moon)})
		}
	}
	return out
}

/*
================
enragedWorld.drawSeals

One tier's seals for a rank: the guarantee plus one for each extra
chance won, every draw independent.
================
*/
func (w *enragedWorld) drawSeals(draw enragedhunt.SealDraw) int {
	n := draw.Guaranteed
	random := w.randomIntN()
	for _, chance := range draw.ChancesPPM {
		if uint32(random(enragedChanceDomain)) < chance {
			n++
		}
	}
	return n
}

/*
================
enragedWorld.randomIntN

The adapter's random source: the test's, or the process's.
================
*/
func (w *enragedWorld) randomIntN() func(int) int {
	if w.random != nil {
		return w.random
	}
	return rand.IntN
}

/*
================
enragedPicks

The drawn rewards as drop picks (the settlement splits a quantity over
the item's stacks).
================
*/
func enragedPicks(rewards []rewarddraw.Reward) []loot.DropItem {
	picks := make([]loot.DropItem, 0, len(rewards))
	for _, reward := range rewards {
		picks = append(picks, loot.DropItem{Codename: reward.Codename, Count: uint16(reward.Quantity)})
	}
	return picks
}
