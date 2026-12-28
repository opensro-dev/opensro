/*
===========================================================================

public_rules_styria.go - the Styria Clash rules row (port-only)

The rules API's row for SRO_STYRIA_CLASH, built from the engine's own
numbers (action/styria*.go, world/styria) so the guide and the match
never disagree: the sides, the schedule the shard runs (daily or the
open queue), the match clock, the treasure boxes and their blessings,
the score and what each outcome pays. The honor row
(public_rules_honor.go) says what it pays in honor.

===========================================================================
*/
package main

import (
	"fmt"
	"time"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/world/styria"
)

// styriaBlessingSeconds is how long an arena blessing lasts
// (action/styria_buffs.go: 120 s each).
const styriaBlessingSeconds = 120

// styriaBoxRefillSeconds is how long an opened treasure box takes to
// fill again (action/styria_score.go).
const styriaBoxRefillSeconds = 60

// styriaEarnedRewardsText is the wave 1 rewards' part of the row
// (SRO_GACHA_EARN_SOURCES, action/earn_daily_caps.go).
const styriaEarnedRewardsText = " A win can also pay a character-bound Gacha Card. A player who fell after fighting (a hit on an enemy, or a heal or buff on an ally who was fighting) gets the match's items too, without the EXP. A character's wins pay their items three times an honor day (from 04:00 UTC); later wins pay the EXP only."

/*
================
styriaScheduleText

When a match runs: the open queue's gathering, or the daily window.
================
*/
func styriaScheduleText(settings action.StyriaSettings) string {
	if settings.Queue {
		return "Applications are open at any time: once both sides can field a player, a one-minute gathering lets others join, then the sides are fielded equally and the surplus waits for the next match."
	}
	start := time.Duration(settings.StartMinuteOfDay) * time.Minute
	return fmt.Sprintf("One match a day at %02d:%02d UTC; applications open ten minutes before it.",
		int(start.Hours()), int(start.Minutes())%60)
}

/*
================
styriaClashRule
================
*/
func styriaClashRule() publicstats.Rule {
	settings, err := action.StyriaSettingsFromEnv()
	if err != nil {
		settings = action.DefaultStyriaSettings()
	}
	earnedNow := ""
	if action.GachaEarnSourcesFromEnv() {
		earnedNow = styriaEarnedRewardsText
	}
	now := fmt.Sprintf("Styria Clash pits the Hunters (a trader or hunter suit) against the Thieves (a thief suit) in their own arena. "+
		"Apply at the arena manager in any of the six towns, wearing a job suit and out of a party; one application per character. %s "+
		"A match lasts %d minutes. Opening a treasure box scores 1 and gives your side its next arena blessing for %d seconds, in turn: damage +30%%, damage absorption 30%%, HP and MP +1000, hit rate +20%%, parry +20%%; a box fills again %d seconds after it opens. Killing an opponent scores 1. Death or leaving ends your seat. "+
		"When the clock runs out the higher score wins and an equal score draws. Everyone still in the match is paid: job EXP %d for a win, %d for a draw, %d for a loss; skill EXP by level. A win also pays %d character-bound 100%% resurrection scrolls. A draw or a loss pays %d to a player who fought (hit an enemy, or healed or buffed an ally who was fighting), up to %d times a day. Items your bag has no room for wait and arrive once it does.%s",
		styriaScheduleText(settings), int(action.StyriaMatchLength().Minutes()), styriaBlessingSeconds, styriaBoxRefillSeconds,
		styria.RewardJobExpWin, styria.RewardJobExpDraw, styria.RewardJobExpLose,
		styria.RewardResurrectionScrollsWin, styria.RewardResurrectionScrollsOther, action.StyriaOtherItemsDailyLimit, earnedNow)
	return publicstats.Rule{Flag: styria.Env, On: styria.Enabled(),
		Native: "There is no Styria Clash.",
		Now:    now,
		Why:    "The later client's job arena (Hunters against Thieves), run on the port's Battle Arena engine; the queue lets a small shard field a match at any hour."}
}
