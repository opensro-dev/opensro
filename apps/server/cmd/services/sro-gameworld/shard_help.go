/*
===========================================================================

shard_help.go - opt-in shard guide topics for the H window

===========================================================================
*/
package main

import (
	"os"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/wardrobe"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
shardHelpTopics

Only send known topic identifiers. The client owns the article markup.
================
*/
func shardHelpTopics() []string {
	var topics []string
	if action.MagicPopTransferEnabled() {
		topics = append(topics, "prize")
	}
	if monster.QinShiTombFromEnv() && action.SarinExtended() {
		topics = append(topics, "sarin")
	}
	if sookarena.Enabled(os.Getenv(sookarena.Env)) {
		topics = append(topics, "survival")
	}
	if wardrobe.Cosmetic() {
		topics = append(topics, "outfits")
	} else if commerce.StyleShopEnabled() {
		topics = append(topics, "smith")
	}
	// This UI-only feature is advertised alongside its instructions.
	// Older tabs ignore new shard topics but reject unknown pool fields.
	if action.MagicPopChoiceEnabled() {
		topics = append(topics, "prize-choice")
	}
	if action.MagicPopDirectTradeEnabled() {
		topics = append(topics, "direct")
	}
	if action.MagicPopSunAccountBound() {
		topics = append(topics, "sun-bound")
	}
	cap, _ := progression.MaxLevelFromEnv()
	override, _ := progression.BetaMasteryFromEnv()
	if cap.Level == 100 && override == 0 && progression.TotalMasteryCapChina == 330 {
		topics = append(topics, "masteries")
	}
	unique := progression.UniqueRulesFromEnv()
	if unique.SealDrops && unique.HighLevelSun {
		topics = append(topics, "unique")
	}
	if progression.BetaGrowthFromEnv().Enabled {
		topics = append(topics, "skill-progress")
	}
	return topics
}
