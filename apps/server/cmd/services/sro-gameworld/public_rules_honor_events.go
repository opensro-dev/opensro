/*
===========================================================================

public_rules_honor_events.go - Activity Honor paid outside the reward string

Use the same boot snapshot as the rest of the rules. A disabled event
must not advertise a route to an item. Only configured Activity Honor caps apply.

===========================================================================
*/
package main

import (
	"fmt"
	"os"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
honorExtraSources
================
*/
func honorExtraSources(config honor.Config, war *jobWar) []publicstats.HonorSource {
	var sources []publicstats.HonorSource
	if nasrun.UniqueDropsEnabled(os.Getenv) {
		sources = append(sources, uniqueHonorSource(config))
	}
	if source := enragedHonorSource(config); len(source.Awards) > 0 {
		sources = append(sources, source)
	}
	if war != nil {
		if source := caravanHonorSource(config, war.config().Rewards); len(source.Awards) > 0 {
			sources = append(sources, source)
		}
	}
	if sookarena.Enabled(os.Getenv(sookarena.Env)) {
		sources = append(sources, survivalArenaHonorSource(config))
	}
	quests, _ := quest.DailyQuestsFromEnv(os.Getenv)
	managers, _ := simulation.DailyQuestManagersFromEnv()
	if quests && managers {
		source := publicstats.HonorSource{Key: honor.SourceDailyQuest, Label: "Daily Quest Managers"}
		source.Cap, _ = config.CapFor(source.Key)
		for _, row := range quest.DailyHonorQuests() {
			// A daily its event cannot complete is closed (applyDailyQuestSwitch).
			if row.Objective.Kind == dailyJobWarKind && war == nil || row.Objective.Kind == quest.DailyObjectivePvp && !action.PvpDuelFromEnv() {
				continue
			}
			points := row.Rewards.Honor
			source.Awards = append(source.Awards, publicstats.HonorAward{Key: row.Codename, Points: points,
				Text: fmt.Sprintf("%d for %s (Lv %d+)", points, row.Text.Title, row.MinLevel)})
		}
		if len(source.Awards) > 0 {
			sources = append(sources, source)
		}
	}
	return sources
}

/*
================
survivalArenaHonorSource

The Survival Arena's run award (action/sookarena_honor.go): code amounts
split at a level, not SRO_ACTIVITY_HONOR_REWARDS prices.
================
*/
func survivalArenaHonorSource(config honor.Config) publicstats.HonorSource {
	limit, _ := config.CapFor(honor.SourceSurvivalArena)
	level := action.SookArenaHonorHighLevel
	return publicstats.HonorSource{Key: honor.SourceSurvivalArena, Label: "Survival Arena", Cap: limit,
		Awards: []publicstats.HonorAward{
			{Key: "survival-arena-low", Points: action.SookArenaHonorLow,
				Text: fmt.Sprintf("%d for a finished run with a kill, below level %d", action.SookArenaHonorLow, level)},
			{Key: "survival-arena-high", Points: action.SookArenaHonorHigh,
				Text: fmt.Sprintf("%d at level %d or above", action.SookArenaHonorHigh, level)},
		}}
}

/*
================
enragedHonorSource

The Enraged Unique Hunt's points per rank and the damage they ask for,
from the event file. An Enraged kill pays these instead of the Unique hunts row
(action/enraged_honor.go). No award while the missions are off or the
file cannot be read, which the mission engine reports itself.
================
*/
func enragedHonorSource(config honor.Config) publicstats.HonorSource {
	source := publicstats.HonorSource{Key: honor.SourceEnragedUnique, Label: "Enraged unique hunt"}
	if !servermission.Enabled(os.Getenv(servermission.EnvEnabled)) {
		return source
	}
	file, err := servermission.ReadConfigFile()
	if err != nil {
		log.WithError(err).Warn("public rules: no Enraged honor row")
		return source
	}
	rules, err := enragedhunt.FileHonor(file)
	if err != nil {
		log.WithError(err).Warn("public rules: no Enraged honor row")
		return source
	}
	if rules == nil {
		return source
	}
	source.Cap, _ = config.CapFor(source.Key)
	for i, points := range rules.HonorPoints {
		source.Awards = append(source.Awards, publicstats.HonorAward{Key: fmt.Sprintf("enraged-rank-%d", i+1), Points: points,
			Text: fmt.Sprintf("%d for damage rank %d, once per account, with damage and effective healing worth at least %g%% of your party's damage, or healing worth %g%% of the damage the boss did to its fighters; replaces the Unique hunts honor",
				points, i+1, rules.HonorMinDamagePercent, rules.HonorMinHealPercent)})
	}
	return source
}

/*
================
uniqueHonorSource
================
*/
func uniqueHonorSource(config honor.Config) publicstats.HonorSource {
	limit, _ := config.CapFor(honor.SourceNasrunUnique)
	return publicstats.HonorSource{Key: honor.SourceNasrunUnique, Label: "Unique hunts", Cap: limit,
		Awards: []publicstats.HonorAward{
			{Key: "nasrun-easy", Points: nasrun.TokensEasy, Text: fmt.Sprintf("%d · Tiger Girl, Uruchi, Cerberus or Captain Ivy · %d%% Spirit", nasrun.TokensEasy, nasrun.SpiritDropEasyBps*100/nasrun.DropBps)},
			{Key: "nasrun-hard", Points: nasrun.TokensHard, Text: fmt.Sprintf("%d · Isyutaru, Lord Yarkan, Demon Shaitan, the four Tomb guardians or either snake · %d%% Spirit", nasrun.TokensHard, nasrun.SpiritDropHardBps*100/nasrun.DropBps)},
		}}
}

/*
================
caravanHonorSource
================
*/
func caravanHonorSource(config honor.Config, rewards jobwar.Rewards) publicstats.HonorSource {
	source := publicstats.HonorSource{Key: honor.SourceJobWar, Label: "Behemoth caravan"}
	source.Cap, _ = config.CapFor(source.Key)
	if points := rewards.HunterBase.Honor; points > 0 {
		source.Awards = append(source.Awards, publicstats.HonorAward{Key: "hunter-base", Points: points, Text: fmt.Sprintf("%d for a qualifying escort", points)})
	}
	if sale := rewards.ThiefSale; sale.HonorPerStar > 0 {
		text := fmt.Sprintf("%d per star sold by a thief", sale.HonorPerStar)
		if sale.HonorCap > 0 {
			text += fmt.Sprintf(" (up to %d a run)", sale.HonorCap)
		}
		source.Awards = append(source.Awards, publicstats.HonorAward{Key: "thief-sale", Points: sale.HonorPerStar, Text: text})
	}
	return source
}
