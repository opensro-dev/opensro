/*
===========================================================================

shardsettings_origin_test.go - every switch names its origin

#5934 gives every port-only switch one typed origin: later-native,
custom, tuning or port-fix. This file holds the gate, and the pinned
list of rows that predate the field; the classification follow-up
labels those rows and deletes their lines here.

===========================================================================
*/
package shardsettings

import "testing"

/*
================
unclassifiedOriginSettings

Every row that predates the Origin field (#5934), alphabetically. The
classification follow-up labels a row and deletes its line; never add
a line - a new switch sets its Origin instead.
================
*/
var unclassifiedOriginSettings = []string{
	"SRO_ABOVE_DEGREE9_DROPS_OFF",
	"SRO_ABOVE_DEGREE9_GOODS_OFF",
	"SRO_ACCESSORY_SWITCH_SCROLL",
	"SRO_ACTIVITY_HONOR",
	"SRO_ACTIVITY_HONOR_EVALUATION_HOURS",
	"SRO_ACTIVITY_HONOR_MIN_POINTS",
	"SRO_ACTIVITY_HONOR_REWARDS",
	"SRO_ACTIVITY_HONOR_WEEK_DAYS",
	"SRO_AI_CARAVANS",
	"SRO_ALCHEMY_BREAK_NOTICE",
	"SRO_ALCHEMY_MATERIAL_DROPS_OFF",
	"SRO_ALCHEMY_MAX_PLUS",
	"SRO_ALCHEMY_NO_ASSIMILATION",
	"SRO_ALCHEMY_RATES",
	"SRO_ALEXANDRIA",
	"SRO_ALEXANDRIA_EXTRA_NESTS",
	"SRO_ALEXANDRIA_HIDE_D11_GOODS",
	"SRO_ALEXANDRIA_PORT_STOCK",
	"SRO_ANNOUNCE_FAIL_NAMES",
	"SRO_ANNOUNCE_GACHA_WIN",
	"SRO_ANNOUNCE_JOB_KILL",
	"SRO_ANNOUNCE_MOST_WANTED",
	"SRO_ANNOUNCE_PLUS",
	"SRO_ANNOUNCE_PLUS_FAIL",
	"SRO_ANNOUNCE_PLUS_FAIL_MIN",
	"SRO_ANNOUNCE_PLUS_TIERS",
	"SRO_ANNOUNCE_SOX_DROP",
	"SRO_ARABIA",
	"SRO_ARMOR_SWITCH_SCROLL",
	"SRO_ATTACK_PET_EXPANSION",
	"SRO_ATTENDANCE",
	"SRO_AUTO_MACRO",
	"SRO_BAGHDAD_DUNGEON",
	"SRO_BATTLE_ARENA",
	"SRO_BETA_DROP_CAP",
	"SRO_BETA_DROP_MIX",
	"SRO_BETA_DROP_RATE",
	"SRO_BETA_GOLD_RATE",
	"SRO_BETA_GROWTH",
	"SRO_BETA_GROWTH_BANDS",
	"SRO_BETA_MASTERY",
	"SRO_BETA_MASTERY_EARLY",
	"SRO_BETA_MASTERY_REBUILD",
	"SRO_BETA_MULTI_CHARACTER",
	"SRO_BETA_PLAYER_MAP",
	"SRO_BETA_PREMIUM_BRIDGE",
	"SRO_BETA_RARE_RATE",
	"SRO_BETA_SEAL_RATES",
	"SRO_BETA_SHOP_ONLY_DEGREE9",
	"SRO_BETA_SILK",
	"SRO_BETA_SILK_ACTIVE_ONLY",
	"SRO_BETA_SKILL_EXP_RATE",
	"SRO_BETA_STARTER_KIT",
	"SRO_BETA_UNIQUE_RESPAWN",
	"SRO_CAP110_ITEMS",
	"SRO_CAP110_LEVEL100",
	"SRO_CAP110_MONSTERS",
	"SRO_CAP110_QINSHI",
	"SRO_CAP110_QUESTS",
	"SRO_CAP110_SET_BONUSES",
	"SRO_CAP110_SKILLS",
	"SRO_CAP110_TEMPLE",
	"SRO_CARAVAN_BANDIT_CAP",
	"SRO_CARAVAN_HIRE_FEE",
	"SRO_CARAVAN_STAR_AMBUSH",
	"SRO_CAVE_MODERN_CHASE",
	"SRO_CAVE_OBSTACLE_ESCAPE",
	"SRO_CAVE_SEAM_STEP",
	"SRO_CHAT_ACK_TIMEOUT_MS",
	"SRO_CHAT_ITEM_LINKS",
	"SRO_CHAT_ITEM_LINKS_PER_MESSAGE",
	"SRO_CHRISTMAS_EVENT",
	"SRO_CHRISTMAS_EVENT_MODE",
	"SRO_CHRISTMAS_EVENT_WINDOW",
	"SRO_CHRISTMAS_SOOK_BOX_CHANCE",
	"SRO_CHRISTMAS_SOOK_GIFTS",
	"SRO_CHRISTMAS_WEEKLY_GIFTS",
	"SRO_CITY_SNOW",
	"SRO_CLOSED_OBJECT_RESCUE",
	"SRO_COMING_SOON_SHARDS",
	"SRO_CONNECTION_JOURNAL",
	"SRO_CONSIGNMENT",
	"SRO_CONTRIBUTOR_TITLES",
	"SRO_LEADERBOARD_TITLES",
	"SRO_CROSS_CITY_TELEPORT",
	"SRO_DEEP_WATER_REFUSAL",
	"SRO_DEN_NO_TRANSPORT_SUMMON",
	"SRO_DYNAMIC_RANKING",
	"SRO_EARNED_SILK_TRADABLE",
	"SRO_ELIXIR_DROPS_OFF",
	"SRO_EVENT_BOT",
	"SRO_EXPORT_WORLD",
	"SRO_FAST_DEN_RETURN",
	"SRO_FLAGWAR_MIN_PLAYERS",
	"SRO_FLAGWAR_START_UTC",
	"SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES",
	"SRO_FORGOTTEN_WORLD_ENTRY",
	"SRO_FORT_BIJEOKDAN",
	"SRO_FORT_CONSTANTINOPLE",
	"SRO_FORT_HOTAN",
	"SRO_FORT_JANGAN",
	"SRO_GACHA_POOL_V2",
	"SRO_GM_ITEM_FORGE",
	"SRO_GM_MODERATION",
	"SRO_GM_SETSPEED",
	"SRO_GM_TRAINING_DUMMY",
	"SRO_GM_WEATHER",
	"SRO_GRAB_PET_INVENTORY_PAGES",
	"SRO_GRANT_NAME",
	"SRO_GUILD_STORAGE_PAGES",
	"SRO_HALLOWEEN_EVENT",
	"SRO_HALLOWEEN_EVENT_WINDOW",
	"SRO_HALLOWEEN_HELMET_SEAL",
	"SRO_HIGH_LEVEL_SEALS",
	"SRO_HONOR_GOODS",
	"SRO_HUNTING2",
	"SRO_HUNTING_GUIDE",
	"SRO_HWAN_3_FAST_DROP",
	"SRO_HWAN_NIYA_CAPTURE_RATES",
	"SRO_HWAN_SUN_RELIC",
	"SRO_INVENTORY_PAGES",
	"SRO_INVENTORY_SORT",
	"SRO_JANGAN_ALCHEMY_SHOP",
	"SRO_JANGAN_CAVE_EXTRA_NESTS",
	"SRO_JANGAN_CAVE_RESPAWN",
	"SRO_JANGAN_TOMB_TELEPORT",
	"SRO_JOB_BLOCK_RESURRECTION_SCROLL",
	"SRO_JOB_BLOCK_REVERSE_RETURN_SCROLL",
	"SRO_JOB_DRESS_TOWN_SPAWN",
	"SRO_JOB_GOODS_TELEPORT",
	"SRO_JOB_HONOR",
	"SRO_JOB_KILL_NOTICES_PER_MINUTE",
	"SRO_JOB_KILL_NOTICE_REPEAT",
	"SRO_JOB_KILL_REPEAT_MINUTES",
	"SRO_JOB_MONSTER_AGGRESSION",
	"SRO_JOB_MONSTER_SPEED",
	"SRO_JOB_SUIT_HIDES_ARMOR",
	"SRO_JOB_SUIT_TIERS",
	"SRO_JOB_TRANSPORT_SPEED",
	"SRO_JUPITER",
	"SRO_JUPITER_TEMPLE",
	"SRO_KILL_STATS",
	"SRO_LEVEL_CAP",
	"SRO_MAGIC_CUBE",
	"SRO_MAGIC_POP_SEAL_CHANCES",
	"SRO_MAGIC_POP_V1696",
	"SRO_MAINTENANCE_MESSAGE",
	"SRO_MAIN_MENU",
	"SRO_MALL_AVATARS",
	"SRO_MALL_CATEGORIES",
	"SRO_MALL_EXTRA_GOODS",
	"SRO_MALL_P2W_SCROLLS_OFF",
	"SRO_MALL_RIDE_SPEED",
	"SRO_MALL_STARTER_SILK",
	"SRO_MALL_TRANSPORT_SPEED",
	"SRO_MAX_ITEM_DEGREE",
	"SRO_MAX_LEVEL",
	"SRO_MOB_LEVEL_CLAMP",
	"SRO_MOONLIT_THIEF_SUIT",
	"SRO_MOST_WANTED",
	"SRO_MOST_WANTED_BOUNTY_TRANSFER",
	"SRO_MOST_WANTED_COS_KILLS",
	"SRO_MOST_WANTED_NOTICES_PER_MINUTE",
	"SRO_MOST_WANTED_STREAK_NOTICE",
	"SRO_MOST_WANTED_TEST",
	"SRO_MOST_WANTED_TEST_BOUNTY",
	"SRO_MOST_WANTED_TEST_KILLS",
	"SRO_MUHAN",
	"SRO_NAME_CHANGE_SCROLL",
	"SRO_NASRUN",
	"SRO_NASRUN_UNIQUE_DROPS",
	"SRO_PET_INVENTORY_PAGES",
	"SRO_PET_PACING",
	"SRO_PHARAOH_TEMPLE",
	"SRO_PHARAOH_TOMB",
	"SRO_PHARAOH_TOMB_GEAR_RATE",
	"SRO_POSITION_STREAM",
	"SRO_PREMIUM_UPGRADE",
	"SRO_QINSHI_TOMB",
	"SRO_QUICK_CHARACTER_DELETE",
	"SRO_QUICK_FUSE",
	"SRO_RAISED_GOLD_CAPS",
	"SRO_REFERRALS",
	"SRO_REVERSE_RETURN_MAP",
	"SRO_ROC",
	"SRO_SEAL_BOARD",
	"SRO_SEAL_CENSUS",
	"SRO_SHIPWRECK_FROM_90",
	"SRO_SHOP_EXTRA_GOODS",
	"SRO_SHORT_NOTICE_FADE_MS",
	"SRO_SHORT_NOTICE_SHOW_MS",
	"SRO_SIEGE_DUNGEON",
	"SRO_SKILL_RESET_SCROLL",
	"SRO_SKYTEMPLE",
	"SRO_SOOK_CHECKPOINT_SECONDS",
	"SRO_SOOK_CHEST_CAPACITY",
	"SRO_SOOK_SURVIVAL_ARENA",
	"SRO_SOX_NOTICE_MIN_DEGREE",
	"SRO_STABLE_PURIFY_CHANCE",
	"SRO_STACK_SIZES",
	"SRO_STAT_RESET_SCROLL",
	"SRO_STORAGE_AUTO_STACK",
	"SRO_STORAGE_PAGES",
	"SRO_STR_INT_UNIQUES",
	"SRO_STYRIA_CLASH",
	"SRO_STYRIA_CLASH_SCHEDULE",
	"SRO_SUN_CURVE_FIX",
	"SRO_SUN_DROP_COUNT",
	"SRO_SUN_DROP_RATE",
	"SRO_SUN_EVENT_ONLY",
	"SRO_TEAM_DEATH_REVIVE",
	"SRO_TELEPORT_GRACE",
	"SRO_THIEF_CART_TOWN_AREAS",
	"SRO_THIEF_PARTY_BONUS",
	"SRO_THIEF_PARTY_PERCENT_CAP",
	"SRO_THIEF_PARTY_PERCENT_EACH",
	"SRO_TOMB_TREASURE_BOXES",
	"SRO_TOWN_XL_POTIONS",
	"SRO_TRADER_CARGO_DROP",
	"SRO_TRADE_FIVE_STAR_BOUNTY_FLOOR_PERCENT",
	"SRO_TRADE_FIVE_STAR_BOUNTY_PERCENT",
	"SRO_TRADE_FIVE_STAR_HUNTER_PERCENT",
	"SRO_TRADE_FIVE_STAR_THIEF_PERCENT",
	"SRO_TRADE_JOB_BONUS",
	"SRO_TRADE_JOB_HUNTER_PERCENT_CAP",
	"SRO_TRADE_JOB_HUNTER_PERCENT_PER_TRADER",
	"SRO_TRADE_JOB_TRADER_PERCENT_CAP",
	"SRO_TRADE_JOB_TRADER_PERCENT_PER_HUNTER",
	"SRO_TRADE_ROUTE_CONSTANTINOPLE_PERCENT",
	"SRO_TRADE_ROUTE_DONWHANG_PERCENT",
	"SRO_TRADE_ROUTE_HOTAN_PERCENT",
	"SRO_TRADE_ROUTE_SAMARKAND_PERCENT",
	"SRO_TRADE_TIERS",
	"SRO_TRANSPORT_FOLLOW",
	"SRO_TRANSPORT_FOLLOW_TETHER",
	"SRO_TRANSPORT_PET_INVENTORY_PAGES",
	"SRO_UNIQUE_DAMAGE_RANK",
	"SRO_UNIQUE_GAP_EXEMPT",
	"SRO_UNIQUE_HISTORY",
	"SRO_UNIQUE_LOOT_DEGREE",
	"SRO_UNIQUE_MAX_LEVEL_LOOT",
	"SRO_UNIQUE_POP_TICKET",
	"SRO_UNIQUE_SEAL_CHANCES",
	"SRO_UNIQUE_SEAL_DROPS",
	"SRO_UNIQUE_STATUS",
	"SRO_V1696_SOCIAL",
	"SRO_WEAPON_SWITCH_SCROLL",
	"SRO_WEATHER",
	"SRO_WEBTRANSPORT_COMPRESSION",
	"SRO_WEBTRANSPORT_PUBLIC",
	"SRO_WHISPER_JOB_ALIAS",
	"SRO_WIDE_TRADE_GOLD",
	"SRO_WINTER_SUMMON_BALANCE",
}

/*
================
TestSettingsHaveOrigins

Every row either names a valid origin, or predates the field and sits
in unclassifiedOriginSettings. A new switch cannot land unclassified,
and the pinned list cannot drift from the table in either direction.
================
*/
func TestSettingsHaveOrigins(t *testing.T) {
	unclassified := map[string]bool{}
	for _, env := range unclassifiedOriginSettings {
		unclassified[env] = true
	}
	seen := map[string]bool{}
	for _, setting := range Settings {
		seen[setting.Env] = true
		checkSettingOrigin(t, setting, unclassified)
	}
	for env := range unclassified {
		if !seen[env] {
			t.Errorf("unclassifiedOriginSettings names %s, which is no longer a setting; drop the line", env)
		}
	}
}

/*
================
checkSettingOrigin

One row against the origin gate (#5934).
================
*/
func checkSettingOrigin(t *testing.T, setting Setting, unclassified map[string]bool) {
	t.Helper()
	if setting.Origin == "" {
		if !unclassified[setting.Env] {
			t.Errorf("%s has no Origin; a new switch names its origin (#5934)", setting.Env)
		}
		return
	}
	if !setting.Origin.Valid() {
		t.Errorf("%s origin %q is not custom, tuning, port-fix or later-native:<version>", setting.Env, setting.Origin)
	}
	if unclassified[setting.Env] {
		t.Errorf("%s is classified now; drop it from unclassifiedOriginSettings", setting.Env)
	}
}

/*
================
TestOriginValid

The four origins, and the later-native version grammar.
================
*/
func TestOriginValid(t *testing.T) {
	for origin, want := range map[Origin]bool{
		"":                          false,
		OriginCustom:                true,
		OriginTuning:                true,
		OriginPortFix:               true,
		LaterNativeOrigin("v1.696"): true,
		LaterNativeOrigin("v1.188"): true,
		"later-native:1.696":        false,
		"later-native:v":            false,
		"later-native:v1.":          false,
		"later-native:v1..696":      false,
		"later-native:":             false,
		"native":                    false,
		"port-only":                 false,
	} {
		if got := origin.Valid(); got != want {
			t.Errorf("Origin(%q).Valid() = %v, want %v", origin, got, want)
		}
	}
	if got := LaterNativeOrigin("v1.696"); got != "later-native:v1.696" {
		t.Errorf("LaterNativeOrigin = %q, want later-native:v1.696", got)
	}
}
