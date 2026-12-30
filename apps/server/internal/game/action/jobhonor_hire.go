/*
===========================================================================

jobhonor_hire.go - job honor for a hired AI Thief's Den sale (port-only)

A player who hires an AI Thief (SRO_AI_CARAVANS) is paid the haul's gold
and job EXP when the Thief sells at the Den; this file adds the job honor
a player Thief's own sale of the same haul would score, under the same
rules (jobhonor.go): only goods the Thief's own kill dropped, never the
hirer's own account's goods, the per-victim decay and the account's
daily cap. An AI agent has no account, so job honor keys its kills and
steals by an agent identity of its own (honorAccount).

INFERENCE (owner, 2026-12-16 #general: "Will fix!" on a hired Thief's
sale paying no honor): the hirer scores as the Thief would have, on the
Thief job board, while wearing the Thief suit - the condition the hire's
job EXP already pays under (GrantCaravanJobExperience).

===========================================================================
*/
package action

import (
	"strings"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/platform/jobhonor"
)

// honorAgentPrefix marks the job honor identity of an AI agent, which
// has no account: "agent:" and its lower-case name.
const honorAgentPrefix = "agent:"

/*
================
honorAccount

The account job honor keys a character's kills and steals by: a
player's own account, or an AI agent's own identity, so the goods an AI
Thief's own kill drops are its real loss (openCargoRun) and its hirer's
sale can score them. "" for no character.
================
*/
func honorAccount(c *enterworld.Character) string {
	if c == nil {
		return ""
	}
	if !c.RuntimeOnly {
		return c.AccountID
	}
	if c.Name == "" {
		return ""
	}
	return honorAgentPrefix + strings.ToLower(c.Name)
}

/*
================
takeSteal

Counts one steal of victim by account for at's honor day and returns
how many came before it (the steal's decay). Yesterday's counts are
dropped first: they can never apply again. The caller holds runs.mu.
================
*/
func (runs *honorRuns) takeSteal(account, victim string, at time.Time) int {
	day := jobhonor.DayStart(at).Unix()
	if runs.steals == nil {
		runs.steals = map[honorSteal]int{}
	}
	for key := range runs.steals {
		if key.day != day {
			delete(runs.steals, key)
		}
	}
	key := honorSteal{account: account, victim: victim, day: day}
	decay := runs.steals[key]
	runs.steals[key]++
	return decay
}

/*
================
ScoreHiredThiefSale

An AI Thief sells its haul at the Den (shopCodename); call it before the
transport is let go. The Thief's run is sold either way; a hirer wearing
the Thief suit scores the haul (scoreHiredHaul). Returns the points the
hirer's daily cap kept.
================
*/
func (rt *Runtime) ScoreHiredThiefSale(division, thiefName, hirerName, shopCodename string) int {
	if rt == nil || rt.JobHonor == nil {
		return 0
	}
	thief := rt.findCharacter(division, thiefName)
	if thief == nil || !thief.RuntimeOnly {
		return 0
	}
	var hirer *enterworld.Character
	var profit int64
	if hirerName != "" {
		hirer = rt.findCharacter(division, hirerName)
	}
	if hirer != nil && rt.dressedAsThief(division, hirer) {
		profit = rt.serverActorCargoSale(division, thief, shopCodename).profit
	} else {
		hirer = nil
	}
	kept := rt.scoreHiredHaul(thief, hirer, profit, rt.Now())
	if kept > 0 {
		rt.oweJobStones(jobStonesOf(division, hirer, domain.JobThief, kept))
	}
	return kept
}

/*
================
scoreHiredHaul

Sells the AI Thief's run and scores its profit for the hirer as a player
Thief's sale would: only a real steal (the Thief's own kill, nothing
free mixed in), never goods of the hirer's own account, decayed per
victim by the hirer's account (shared with the hirer's own steals) and
capped at one run. A nil hirer scores nothing.
================
*/
func (rt *Runtime) scoreHiredHaul(thief, hirer *enterworld.Character, profit int64, at time.Time) int {
	run := rt.sellAgentRun(thief.ID)
	if run == nil || !run.validTheft || hirer == nil || hirer.RuntimeOnly || hirer.ID <= 0 || hirer.AccountID == "" {
		return 0
	}
	if run.victim == honorAccountVictim(hirer.AccountID) {
		return 0
	}
	points := tradeHonorPoints(domain.JobThief, profit)
	if points == 0 {
		return 0
	}
	rt.jobHonorRuns.mu.Lock()
	decay := rt.jobHonorRuns.takeSteal(hirer.AccountID, run.victim, at)
	rt.jobHonorRuns.mu.Unlock()
	if decay >= honorStealsScored {
		return 0
	}
	return rt.JobHonor.AwardJobHonor(hirer.AccountID, hirer.ID, int(domain.JobThief), points>>decay, at)
}

/*
================
sellAgentRun

Ends an AI Thief's haul at its sale: the run is marked sold (a later
pickup opens a new steal) and a copy of it returned; nil when the agent
hauled nothing this run, or its sale was already counted.
================
*/
func (rt *Runtime) sellAgentRun(agentID int64) *honorRun {
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	run := rt.jobHonorRuns.runs[agentID]
	if run == nil || run.sold {
		return nil
	}
	run.sold = true
	sold := *run
	return &sold
}

/*
================
dressedAsThief

Whether the character wears the Thief suit now (read inside the
division's read door).
================
*/
func (rt *Runtime) dressedAsThief(division string, c *enterworld.Character) bool {
	dressed := false
	rt.deps.Read(division, func() {
		dressed = !c.DeletePending && enterworld.DressedJob(c) == domain.JobThief
	})
	return dressed
}
