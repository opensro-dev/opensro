/*
===========================================================================

public_rules_unlisted.go - the shard settings the rules page leaves out

Split from public_rules.go, whose listed rules outgrew the file: this
half owns only the settings the "Original vs OpenSRO" page does not
turn into rules, each with the reason it is left out. Every shard
setting is either a rule there or named here, and a test keeps it so
(public_rules_test.go).

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/social/contributor"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/connjournal"
	"opensro.online/server/internal/platform/economy"
)

// unlistedSettings are the shard settings the rules page leaves out, each
// with the reason; every other setting is a rule (public_rules_test.go).
var unlistedSettings = map[string]string{
	gearexchange.EnvPrice:                 "the price of the gear exchange rule, not a rule of its own",
	progression.EnvHalloweenEventWindow:   "the dates of the Halloween event rule, not a rule of its own",
	progression.EnvChristmasEventWindow:   "the dates of the Christmas event rule, not a rule of its own",
	progression.EnvChristmasEventMode:     "which Christmas event the Christmas rule describes, not a rule of its own",
	progression.EnvSoOkChristmasBoxChance: "a tuning of the Christmas event rule, not a rule of its own",
	progression.EnvSoOkChristmasGifts:     "a tuning of the Christmas event rule, not a rule of its own",
	progression.EnvChristmasWeeklyGifts:   "a tuning of the Christmas event rule, not a rule of its own",
	progression.EnvLevelCap:               "the kept alias of SRO_MAX_LEVEL; the max-level rule names the canonical setting",
	action.EnvGMSetSpeed:                  "a GM command, not a rule players meet",
	action.EnvFortressWarReward:           "the fortress war-end reward table; the shard ships no rewards, so no rule players meet",
	caravanai.EnvSunRoster:                "the AI caravans rule shows the Sun roster and its pricing when enabled",
	caravanai.EnvHireFee:                  "the hire fee the AI caravans rule quotes, not a rule of its own",
	action.EnvGMItemForge:                 "a GM command, not a rule players meet",
	action.EnvGMWeather:                   "a GM command, not a rule players meet",
	action.EnvCitySnow:                    "the towns' sky, seen in game, not a rule",
	gmcommand.EnvGMModeration:             "GM moderation commands, not a rule players meet",
	monster.EnvTrainingDummy:              "GM-only training targets",
	simulation.EnvBetaUniqueRespawn:       "unique monster spawn timing is not published",
	simulation.EnvJanganCaveRespawn:       "spawn timing is not published",
	simulation.EnvUniqueHoldsNest:         "unique monster spawn timing is not published",
	"SRO_MAINTENANCE_MESSAGE":             "the refusal code during a release window, not a rule players meet",
	"SRO_ENRAGED_MAP_ZONES":               "a search hint on the Server Mission Engine's Enraged hunt; it joins that engine's rule",
	"SRO_COMING_SOON_SHARDS":              "coming-soon shards on the title server list, not a rule players meet",
	podiumFlag:                            "cosmetic places described on the leaderboards and in the Unique guide",
	contributor.EnvContributorTitles:      "a title over Discord contributors' names, not a rule players meet",
	companion.EnvJobPetExpansion:          "the attack pet expansion rule describes job suit eligibility",
	companion.EnvPetInventoryPages:        "the older shared value the grab pet and transport bag rules fall back to",
	// The tunables a rule's own text shows (game/tunables).
	"SRO_MOST_WANTED_TEST_KILLS":      "shown in the Most Wanted test pacing rule",
	"SRO_MOST_WANTED_TEST_BOUNTY":     "shown in the Most Wanted test pacing rule",
	"SRO_CHAT_ITEM_LINKS_PER_MESSAGE": "the limit of the item-link rule",
	// The movement packets a moving player's viewers get (#3721): a wire
	// detail that changes no rule a player meets.
	"SRO_POSITION_STREAM":             "which movement packets viewers get, not a rule players meet",
	"SRO_MALL_STARTER_SILK":           "the starting silk of the beta silk rule",
	"SRO_JOB_KILL_NOTICES_PER_MINUTE": "shown in the job-kill repeat rule",
	"SRO_JOB_KILL_REPEAT_MINUTES":     "shown in the job-kill repeat rule",
	"SRO_SOX_NOTICE_MIN_DEGREE":       "shown in the seal-drop notice rule",
	action.EnvAnnouncePlusFailMin:     "shown in the failed-reinforcement notice rule",
	// Client presentation values (uiTuning): the Short notices row is a
	// player's own Experimental choice, and the chat wait is the port's.
	"SRO_SHORT_NOTICE_SHOW_MS":           "timing of a player's own Experimental Short notices row",
	"SRO_SHORT_NOTICE_FADE_MS":           "timing of a player's own Experimental Short notices row",
	"SRO_CHAT_ACK_TIMEOUT_MS":            "the client's wait before warning that a chat line may not have arrived",
	"SRO_MOST_WANTED_NOTICES_PER_MINUTE": "a cap on the Most Wanted notices, an operator throttle",
	// The survival arena rule names its checkpoint chests, not their pacing.
	"SRO_SOOK_CHECKPOINT_SECONDS": "operator pacing of the survival arena rule's checkpoint chests",
	"SRO_SOOK_CHEST_CAPACITY":     "operator size of the survival arena rule's checkpoint chests",
	// The trade group: each number is shown in its own rule's text.
	"SRO_TRADE_ROUTE_DONWHANG_PERCENT":         "shown in the trade tiers rule",
	"SRO_TRADE_ROUTE_HOTAN_PERCENT":            "shown in the trade tiers rule",
	"SRO_TRADE_ROUTE_SAMARKAND_PERCENT":        "shown in the trade tiers rule",
	"SRO_TRADE_ROUTE_CONSTANTINOPLE_PERCENT":   "shown in the trade tiers rule",
	"SRO_TRADE_FIVE_STAR_THIEF_PERCENT":        "shown in the trade tiers rule",
	"SRO_TRADE_FIVE_STAR_HUNTER_PERCENT":       "shown in the trade tiers rule",
	"SRO_TRADE_FIVE_STAR_BOUNTY_PERCENT":       "shown in the trade tiers rule",
	"SRO_TRADE_FIVE_STAR_BOUNTY_FLOOR_PERCENT": "shown in the trade tiers rule",
	"SRO_THIEF_PARTY_PERCENT_EACH":             "shown in the thief party bonus rule",
	"SRO_THIEF_PARTY_PERCENT_CAP":              "shown in the thief party bonus rule",
	"SRO_TRADE_JOB_TRADER_PERCENT_PER_HUNTER":  "shown in the trade job bonus rule",
	"SRO_TRADE_JOB_TRADER_PERCENT_CAP":         "shown in the trade job bonus rule",
	"SRO_TRADE_JOB_HUNTER_PERCENT_PER_TRADER":  "shown in the trade job bonus rule",
	"SRO_TRADE_JOB_HUNTER_PERCENT_CAP":         "shown in the trade job bonus rule",
	// Deployment plumbing: how the shard's transport is served, not a
	// rule players meet (their client is offered the same world either
	// way).
	"SRO_WEBTRANSPORT_PUBLIC":      "operator transport serving switch, not a gameplay rule",
	"SRO_WEBTRANSPORT_COMPRESSION": "operator transport encoding switch, not a gameplay rule",
	// The Activity Honor's numbers: the SRO_ACTIVITY_HONOR rule states the
	// system; its schedule, threshold and award amounts are the
	// operator's tuning of it.
	"SRO_ACTIVITY_HONOR_MIN_POINTS":       "Activity Honor ranking threshold, tuning of the SRO_ACTIVITY_HONOR rule",
	"SRO_ACTIVITY_HONOR_EVALUATION_HOURS": "Activity Honor evaluation interval, tuning of the SRO_ACTIVITY_HONOR rule",
	"SRO_ACTIVITY_HONOR_WEEK_DAYS":        "Activity Honor week length, tuning of the SRO_ACTIVITY_HONOR rule",
	"SRO_ACTIVITY_HONOR_CAPS":             "Activity Honor daily caps, shown in the SRO_ACTIVITY_HONOR_REWARDS sources rule",
	// Build-time inputs (#1745): the variant build's import tools read
	// them when the server data is built; the GameWorld reads neither,
	// so there is no running rule for the page to state.
	"SRO_CAP110_ITEMS":          "degree-11 equipment build input, consumed when the server data is built",
	"SRO_MAX_ITEM_DEGREE":       "highest equipment degree build input, consumed when the server data is built",
	"SRO_HONOR_GOODS":           "honor store goods build input, consumed when the server data is built",
	"SRO_ALEXANDRIA_PORT_STOCK": "Alexandria shop stock build input, consumed when the server data is built",
	"SRO_CAP110_SKILLS":         "degree-11 skill build input, consumed when the server data is built",
	"SRO_CAP110_QUESTS":         "Blue Berserk quest build input, consumed when the server data is built",
	// Operator knobs of the Blue Berserk quests (quest/hwanknobs.go): they tune
	// a quest roll or a quest drop; the unset value is the original.
	quest.EnvHwanNiyaCaptureRates: "operator odds of the Niya trap quest's capture roll",
	quest.EnvHwanSunRelic:         "operator odds of the Sun God relic dig",
	quest.EnvHwan3FastDrop:        "operator switch for faster Alexandria ostracon drops",
	// Cosmetic item rows the variant build imports; the GameWorld reads no
	// such switch, the items simply exist in the built data.
	"SRO_MALL_AVATARS":              "mall avatar build input, consumed when the server data is built",
	"SRO_REFERRALS":                 "the website's referral page shows its own numbers from the referral route",
	"SRO_WALLET_CREDITS_URL":        "operator address of the outside Silk credits, not a gameplay rule",
	"SRO_STORE_PAGE":                "address of the shard's own store page, not a gameplay rule",
	"SRO_STORE_URL":                 "operator address of the program behind that page, not a gameplay rule",
	"SRO_DECOR_URL":                 "operator address of the characters' decorations, not a gameplay rule",
	"SRO_FREE_GOODS_URL":            "operator address of the accounts with free goods, not a gameplay rule",
	"SRO_DECOR_BOOK":                "address of the decorations' pictures, not a gameplay rule",
	"SRO_WALLET_CREDITS_TOKEN_FILE": "operator path of that feed's token, not a gameplay rule",
	// The Styria Clash schedule is part of its rules row
	// (public_rules_styria.go), which says which one runs.
	"SRO_STYRIA_CLASH_SCHEDULE": "Styria Clash schedule: daily (a 10-minute sign-up before one UTC start) or queue (sign up any time; a match starts 60 s after both sides can field), stated in the Styria Clash row",
	// Staff telemetry (#1639): name-free kill and EXP rates for the
	// staff console; players never meet it.
	action.EnvKillStats: "staff kill and EXP rate telemetry, not a rule players meet",
	// Staff telemetry (#1691): name-free seal counts by degree and tier
	// for the staff console; players never meet it.
	economy.EnvSealCensus:            "staff seal census telemetry, not a rule players meet",
	connjournal.EnvConnectionJournal: "the staff connection census, not a rule players meet",
	// Staff telemetry (#2538): the Sun counting cycle measures supply
	// before any Sun knob; players never meet it.
	action.EnvSunDropCount: "staff Sun drop counting for one measurement cycle, not a rule players meet",
	// The seal pity rule's bounds (#1690): the rule row states the
	// behaviour; the exact thresholds and daily cap are operator-tuned
	// balance numbers.
	progression.EnvSealPityThresholds: "the seal pity rule's thresholds (the rule row states the rule itself)",
	progression.EnvSealPityDailyCap:   "the seal pity rule's daily cap",
}
