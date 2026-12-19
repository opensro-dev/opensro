/*
===========================================================================

public_rules_honor.go - the Activity Honor sources row of the public rules page

Port-only, custom (wave 1 "Earn, Don't Buy", slice 2). The row states
which activities pay honor and how much, read from the shard's own
SRO_ACTIVITY_HONOR_REWARDS and SRO_ACTIVITY_HONOR_CAPS, so the page
says what this shard pays. An activity whose price is unset pays
nothing and is left out; no priced activity leaves the row off.

The unique-kill award is not here: it has its own table and its own
row (the Devil's Spirit rule).

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/progression"
)

// The priced keys of the activities whose payers are already written.
const (
	honorKeyStyriaWin         = "styria-win"
	honorKeyStyriaDraw        = "styria-draw"
	honorKeyStyriaLoss        = "styria-loss"
	honorKeyArenaFinish       = "battlearena-finish"
	honorKeyArenaWin          = "battlearena-win"
	honorKeyAchievementFirst  = "achievement-1"
	honorKeyAchievementSecond = "achievement-2"
	honorKeyAchievementThird  = "achievement-3"
	honorKeyAchievementTop    = "achievement-4"
	honorRulesTakingPart      = "Only players who took part earn: a hit on an enemy, a heal or buff on an ally who was fighting, or a score; Capture the Flag counts fights away from your own base, and a capture."
	honorRulesCapsDayText     = "Daily caps, from 04:00 to 04:00 UTC: %s."
	honorRulesTotalCapText    = "%d in all (achievements aside)"
	honorRulesSourceSeparator = "; "
)

/*
================
honorSourceLine

One activity of the row: its label and how its keys read. Each part
is a printf format of one price.
================
*/
type honorSourceLine struct {
	source string // the caps key
	label  string
	parts  []honorSourcePart
}

/*
================
honorSourcePart
================
*/
type honorSourcePart struct {
	key    string
	format string
}

// honorSourceLines are the activities in the row's order.
var honorSourceLines = []honorSourceLine{
	{honor.SourceStyria, "Styria Clash", []honorSourcePart{
		{honorKeyStyriaWin, "%d for a win"}, {honorKeyStyriaDraw, "%d for a draw"}, {honorKeyStyriaLoss, "%d for a loss"}}},
	{honor.SourceBattleArena, "Battle Arena", []honorSourcePart{
		{honorKeyArenaFinish, "%d for a finished match"}, {honorKeyArenaWin, "%d more for a win"}}},
	{honor.SourceCTF, "Capture the Flag", []honorSourcePart{
		{honor.SourceCTF, "%d a match"}, {action.HonorKeyCTFHigh, "%d more in a level 80+ bracket"}, {action.HonorKeyCTFPractice, "%d instead for finishing 1v1 practice with a contribution"}}},
	{honor.SourceFGWBoss, "Forgotten World boss", []honorSourcePart{{honor.SourceFGWBoss, "%d to each fighter and party healer"}}},
	{honor.SourceFortressParticipant, "a Fortress War", []honorSourcePart{
		{honor.SourceFortressParticipant, "%d to each entrant of level 80 or above who fought and stayed 10 minutes"},
		{honor.SourceFortressHolder, "%d more to the holders"}}},
	{honor.SourceAttendance, "Daily check-in", []honorSourcePart{{honor.SourceAttendance, "%d at the day's first world entry"}}},
	{honor.SourceServerMission, "So-ok's winter exchange", []honorSourcePart{
		{honor.SourceServerMission, fmt.Sprintf("%%d per %d Snowflakes exchanged (%d gifts), wallet only. Progress carries over on this character during the event. Snow Slave kills only advance the shared hunt",
			honor.WinterGiftsPerAward*progression.ChristmasSnowflakesPerGift, honor.WinterGiftsPerAward)}}},
	// The achievement keys are one-off and uncapped: their source names no
	// cap, so the caps text passes them by.
	{honor.SourceAchievementPrefix, "an achievement, once, by its tier", []honorSourcePart{
		{honorKeyAchievementFirst, "%d"}, {honorKeyAchievementSecond, "%d"},
		{honorKeyAchievementThird, "%d"}, {honorKeyAchievementTop, "%d (the last rung of a ladder and the end-game uniques)"}}},
}

/*
================
honorSourcesRule

The row, from the shard's prices and caps.
================
*/
func honorSourcesRule() publicstats.Rule {
	config, err := honor.ConfigFromEnv(os.Getenv)
	now := honorSourcesNow(config)
	return publicstats.Rule{Flag: honor.EnvRewards, On: err == nil && config.Enabled && now != "",
		Native: "No activity pays honor: honor points come only from Academy graduations.",
		Now:    now,
		Why:    "Earn Activity Honor through play. Shop purchase limits are separate from earning rules."}
}

/*
================
honorGuideFromEnv

The row's figures for the website's guide, from the shard's settings:
nil while Activity Honor is off or its settings do not parse.
================
*/
func honorGuideFromEnv(war *jobWar) *publicstats.HonorGuide {
	config, err := honor.ConfigFromEnv(os.Getenv)
	if err != nil || !config.Enabled {
		return nil
	}
	return honorGuideWithExtras(config, honorExtraSources(config, war))
}

/*
================
honorSourcesGuide

Each priced activity with its awards and its own cap, in the row's
order, and the daily total; nil when no activity is priced.
================
*/
func honorSourcesGuide(config honor.Config) *publicstats.HonorGuide {
	return honorGuideWithExtras(config, nil)
}

/*
================
honorGuideWithExtras

Also include activities priced by their own event tables.
================
*/
func honorGuideWithExtras(config honor.Config, extra []publicstats.HonorSource) *publicstats.HonorGuide {
	guide := &publicstats.HonorGuide{DayResetHourUTC: honor.EarnDayResetHour, Sources: extra}
	for _, line := range honorSourceLines {
		if source, ok := honorGuideSource(config, line); ok {
			guide.Sources = append(guide.Sources, source)
		}
	}
	if len(guide.Sources) == 0 {
		return nil
	}
	guide.Total, _ = config.CapFor(honor.CapTotal)
	return guide
}

/*
================
honorGuideSource

One activity's priced awards, worded as the row words them, and its
cap; false when none of its keys is priced.
================
*/
func honorGuideSource(config honor.Config, line honorSourceLine) (publicstats.HonorSource, bool) {
	source := publicstats.HonorSource{Key: line.source, Label: line.label,
		OutsideTotal: !honor.CountsTowardTotal(line.source)}
	for _, part := range line.parts {
		points := config.RewardFor(part.key)
		if points <= 0 {
			continue
		}
		award := publicstats.HonorAward{Key: part.key, Points: points, Text: fmt.Sprintf(part.format, points)}
		source.Awards = append(source.Awards, award)
	}
	source.Cap, _ = config.CapFor(line.source)
	return source, len(source.Awards) > 0
}

/*
================
honorSourcesNow

The priced activities, the taking-part rule and the caps; empty when no
activity is priced.
================
*/
func honorSourcesNow(config honor.Config) string {
	var sources []string
	for _, line := range honorSourceLines {
		if text := honorSourceText(config, line); text != "" {
			sources = append(sources, text)
		}
	}
	if len(sources) == 0 {
		return ""
	}
	text := "Activities pay honor: " + strings.Join(sources, honorRulesSourceSeparator) + ". " + honorRulesTakingPart
	if caps := honorCapsText(config); caps != "" {
		text += " " + fmt.Sprintf(honorRulesCapsDayText, caps)
	}
	return text
}

/*
================
honorSourceText

One activity's prices, "Styria Clash pays 6 for a win, ..."; empty when
none of its keys is priced.
================
*/
func honorSourceText(config honor.Config, line honorSourceLine) string {
	var parts []string
	for _, part := range line.parts {
		if points := config.RewardFor(part.key); points > 0 {
			parts = append(parts, fmt.Sprintf(part.format, points))
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return line.label + " pays " + strings.Join(parts, ", ")
}

/*
================
honorCapsText

The capped activities and the total, in the row's order.
================
*/
func honorCapsText(config honor.Config) string {
	var caps []string
	for _, line := range honorSourceLines {
		if points, ok := config.CapFor(line.source); ok {
			caps = append(caps, fmt.Sprintf("%s %d", line.label, points))
		}
	}
	if total, ok := config.CapFor(honor.CapTotal); ok {
		caps = append(caps, fmt.Sprintf(honorRulesTotalCapText, total))
	}
	return strings.Join(caps, ", ")
}
