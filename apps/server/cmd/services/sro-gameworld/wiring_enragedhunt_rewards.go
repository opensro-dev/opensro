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

// enragedChanceDomain is the seal chances' domain: parts per million.
const enragedChanceDomain = 1_000_000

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

A placed unique's rules, and whether its death was answered.
================
*/
type enragedRewardRecord struct {
	rules    *enragedhunt.Rewards
	answered bool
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

Drops the record of the unique placed as gid.
================
*/
func (w *enragedWorld) forgetRewards(division string, gid uint32) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.rewards, enragedGid{division, gid})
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
