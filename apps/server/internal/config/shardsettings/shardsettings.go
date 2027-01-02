/*
===========================================================================

shardsettings.go - the shard settings and their deployment defaults

Each row maps a shard setting to its Nomad variable and deployment
default. Both sro-nomad and sro-catalogue resolve this table. GameWorld
keeps its own native defaults when the environment omits a setting.

JobEnvVariable supplies the GameWorld environment (opensro-ops #683).
New rows need no private job edit. Built settings stay job variables.

Port-only beta rules (SRO_BETA_*) default native here (#606): off, rate 1,
no bands. A deployment names its own beta values in its environment; ours
are config/shard-settings.json, which the release passes to sro-nomad.

This file is the table alone, kept whole: the asset build reads its rows
as text (scripts/core/build_env.py, scripts/lib/buildSettings.mjs,
scripts/build/shared/shardSwitch.mjs), and the release's server data key
follows this one file. A row's shape is setting.go, its origin kinds
origin.go, the job's other variables notsettings.go, and reading a row's
value shardsettings_resolve.go.

===========================================================================
*/
package shardsettings

// Settings is the table, in the job file's order.
var Settings = []Setting{
	// Port-only, not native: Event So-ok's solo survival arena. Build and
	// server read the same switch: the Alexandria variant build imports
	// the arena's Colosseum region (scripts/content/colosseum_import.py, #3931).
	{Env: "SRO_SOOK_SURVIVAL_ARENA", NomadVar: "sook_survival_arena", Default: "off"},
	// The arena's tunables, bounded by the game/tunables registry: the
	// seconds between checkpoint chests (30..300) and a chest's capacity
	// (1..200).
	{Env: "SRO_SOOK_CHECKPOINT_SECONDS", NomadVar: "sook_checkpoint_seconds", Default: "300"},
	{Env: "SRO_SOOK_CHEST_CAPACITY", NomadVar: "sook_chest_capacity", Default: "200"},
	// Port-only, not native: the v1.696 SRO Macro settings lane (0x7554,
	// 0xB554, 0x3555; internal/game/macro, #3907). Off sends nothing.
	// Owner, 2026-11-21: on in the next release. Off is native in code;
	// on is this shard's deployed value.
	{Env: "SRO_AUTO_MACRO", NomadVar: "auto_macro", Default: "on"},
	// The catalogue publishes the expansion's derived pet-gear drops
	// while it runs (items.json's petGear rows, droptables.json's
	// petGear rule), so it is a catalogue setting (#2542).
	{Env: "SRO_ATTACK_PET_EXPANSION", NomadVar: "attack_pet_expansion", Default: "off", Catalogue: true},
	// Applies only when the parent attack pet expansion is active.
	{Env: "SRO_JOB_PET_EXPANSION", NomadVar: "job_pet_expansion", Default: "off", Origin: OriginCustom},
	// Later-native (v1.696, #4796): riding a Fellow pet on its saddle
	// model. The v1.150 baseline has no Fellow kind; its ride wire and
	// the client's CanRide command gate are kind-generic, and the
	// kinds' staged rows carry the saddle and the gate byte, so this
	// switch is the only door. Off is the v1.150 baseline.
	{Env: "SRO_FELLOW_RIDING", NomadVar: "fellow_riding", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	{Env: "SRO_FELLOW_LOADOUT", NomadVar: "fellow_loadout", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	{Env: "SRO_FELLOW_EVOLUTION", NomadVar: "fellow_evolution", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	// Later-native (v1.696, #3915): the tabbed Alchemy box. The build
	// stages the Advanced Destroyer Rondo and the box's captions under
	// the same switch (scripts/content/alchemy_box_items_import.py);
	// at runtime the server charges that rondo for a degree-12
	// dismantle and the client draws the four tabs. The v1.150
	// baseline has neither the rondo nor the tabs, so off is native.
	{Env: "SRO_ALCHEMY_BOX", NomadVar: "alchemy_box", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	// Later-native (v1.188 rules, v1.696 items; #3911): socket alchemy. The
	// build stages the socket stones and their two tools under the same
	// switch (scripts/content/socket_stone_items_import.py); the server
	// makes, fills and clears sockets on weapons and chest pieces. v1.150
	// has no sockets, so off is native.
	{Env: "SRO_SOCKET_ALCHEMY", NomadVar: "socket_alchemy", Default: "off", Origin: LaterNativeOrigin("v1.188")},
	// Later-native (v1.696, #4575): the Craft window. The build stages the
	// recipes of the lower socket stones and their material under the same
	// switch (scripts/content/craft_recipes_import.py), so it needs
	// SRO_SOCKET_ALCHEMY. v1.150 has no crafting: off is native.
	{Env: "SRO_CRAFTING", NomadVar: "crafting", Default: "off", Catalogue: true, Origin: LaterNativeOrigin("v1.696")},
	// Later-native (v1.696, #4575): the hunters' and thieves' own gear. The
	// build stages the gear, the Shining Stones it is made of and its recipes
	// under the same switch (scripts/content/job_equipment_import.py). It
	// needs no other switch. v1.150 has no such gear: off is native.
	{Env: "SRO_JOB_EQUIPMENT", NomadVar: "job_equipment", Default: "off", Catalogue: true, Origin: LaterNativeOrigin("v1.696")},
	// Later-native (v1.696, #4982): the catapult and the battering ram a player
	// crafts for a fortress war. The build stages their recipes
	// (scripts/content/siege_engine_recipes.py). v1.150 has neither the recipes
	// nor a way to use the engines, so "off" is native.
	{Env: "SRO_FORTRESS_SIEGE_ENGINES", NomadVar: "fortress_siege_engines", Default: "off", Catalogue: true, Origin: LaterNativeOrigin("v1.696")},
	// Later-native (v1.696, #4574): Awaken Stones upgrade gear of the 11th
	// degree and up. The build stages the stones and the upgrade table under
	// the same switch (scripts/content/awaken_stones_import.py) and refuses
	// without gear of the degree above. v1.150 has neither: off is native.
	{Env: "SRO_AWAKEN_STONES", NomadVar: "awaken_stones", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	// Later-native (v1.696, #6137): the Daily Quest Managers, talk only, always
	// staged; the roster stands them at boot. v1.150 has none: off is native.
	{Env: "SRO_DAILY_QUEST_MANAGERS", NomadVar: "daily_quest_managers", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	{Env: "SRO_ROAD_TO_100", NomadVar: "road_to_100", Default: "off", Origin: OriginCustom, Catalogue: true},
	{Env: "SRO_DAILY_QUESTS", NomadVar: "daily_quests", Default: "off", Origin: OriginCustom},
	{Env: "SRO_BETA_STARTER_KIT", NomadVar: "beta_starter_kit", Default: "off", Validation: ValueSwitch},
	{Env: "SRO_BETA_PLAYER_MAP", NomadVar: "beta_player_map", Default: "off", Validation: ValueSwitch},
	{Env: "SRO_BETA_PREMIUM_BRIDGE", NomadVar: "beta_premium_bridge", Default: "off", Validation: ValueSwitch},
	// Port-only, not native: several characters of one account in the
	// world at once, one per tab (the closed beta, owner 2026-11-11).
	// "off" is native: one world seat per account (#3137).
	{Env: "SRO_BETA_MULTI_CHARACTER", NomadVar: "beta_multi_character", Default: "off", Validation: ValueSwitch},
	{Env: "SRO_BETA_MASTERY", NomadVar: "beta_mastery", Default: "off", Catalogue: true, Source: Built,
		Validation: ValueSwitch},
	// Port-only, not native (owner, 2026-11-18, #3551): characters created
	// before the native totals went live keep the beta's 5,000 budget; new
	// characters train under the native totals. "off" is native for all.
	{Env: "SRO_BETA_MASTERY_EARLY", NomadVar: "beta_mastery_early", Default: "off", Validation: ValueSwitch},
	{Env: "SRO_BETA_MASTERY_REBUILD", NomadVar: "beta_mastery_rebuild", Default: "off", Validation: ValueSwitch},
	// Port-only, not native: the raised caps. Owner, 2026-10-27: the default
	// is the native 90 (the non-native rule: the off value is native); the
	// cap-110 expansion names 110 when it ships (#1751), and the degree-10
	// stop names 100 (owner, 2026-11-30). Owner, 2026-12-06 (#5013): the
	// max is a plain number - SRO_MAX_LEVEL names any level the installed
	// curve carries (90..140) and SRO_LEVEL_CAP stays as its alias,
	// speaking only when the numeric setting does not. The numeric row's
	// default is empty (no opinion) so a shard that only ever set the
	// alias keeps its cap; empty on both is the native 90.
	{Env: "SRO_MAX_LEVEL", NomadVar: "max_level", Default: "", Catalogue: true},
	{Env: "SRO_LEVEL_CAP", NomadVar: "level_cap", Default: "90", Catalogue: true},
	// Port-only, not native: database-authored Alexandria field population.
	{Env: "SRO_CAP110_MONSTERS", NomadVar: "cap110_monsters", Default: "off", Catalogue: true, Requires: "SRO_ALEXANDRIA"},
	// Port-only, not native (owner 2026-11-25, #4393: "default off, and
	// off on server"): monsters of level 95-110 roll a Seal of Star of
	// their level's degree at the native level-94 rare rate
	// (loot/highlevelseals.go). Natively no rare row exists above 94.
	{Env: "SRO_HIGH_LEVEL_SEALS", NomadVar: "high_level_seals", Default: "off", Catalogue: true},
	// Port-only, not native (owner, 2026-12-04, #5681): while on, ordinary
	// monsters above SRO_LEVEL_CAP stand one level below it, their stats
	// taken down the typical level curve plus a small bonus
	// (monster/levelclamp.go). "off" is native; the catalogue publishes
	// the clamped levels, HP and drops.
	{Env: "SRO_MOB_LEVEL_CLAMP", NomadVar: "mob_level_clamp", Default: "off", Catalogue: true},
	// Port-only, not native: the level-100 slice of that population,
	// admitted for hunting separately (#1741); switches on with the
	// cap-110 catalogue (#1607).
	{Env: "SRO_CAP110_LEVEL100", NomadVar: "cap110_level100", Default: "off", Catalogue: true},
	// Port-only, not native: degree-10/11 equipment set bonuses (#1747);
	// the v1.150 client ships no set rows, so off is the native state.
	// Server only: the catalogue publishes the set items themselves and
	// no set-bonus table, so nothing it publishes changes (#2542).
	{Env: "SRO_CAP110_SET_BONUSES", NomadVar: "cap110_set_bonuses", Default: "off"},
	// Port-only, not native: the degree 10/11 equipment (#1745). The
	// variant build stages the gear (cap110_item_import.py) and the table
	// it drops from (cap110_monster_loot.py); the GameWorld and the
	// catalogue install that table on the same switch, with or without
	// SRO_CAP110_MONSTERS (#5013). SRO_MAX_ITEM_DEGREE=10 is the
	// degree-10 half alone.
	{Env: "SRO_CAP110_ITEMS", NomadVar: "cap110_items", Default: "off", Catalogue: true},
	// Port-only, not native (owner 2026-12-06): the highest equipment
	// degree that exists. Empty is every degree SRO_CAP110_ITEMS stages;
	// "10" stages no degree-11 piece (cap110_items.py staged_degrees), so
	// nothing can drop, sell or reward one: SelectEquipment walks down to
	// degree 10 where degree 11 has no bucket. "12" adds the gear that
	// SRO_AWAKEN_STONES makes of degree 11 (#4574). Build time only.
	{Env: "SRO_MAX_ITEM_DEGREE", NomadVar: "max_item_degree", Default: ""},
	// Port-only, not native: the rest of the honor line the v1.150 client
	// authored and never shipped (#3548): degree 10-11 honor weapons, the
	// Chinese honor shields, the European tab and the degree 10-11 stones.
	// Build time only: honor_items.py and honor_shops.py read it when the
	// server data is built. Degrees 10-11 need SRO_CAP110_ITEMS too.
	{Env: "SRO_HONOR_GOODS", NomadVar: "honor_goods", Default: "off"},
	// Port-only, not native (#2846; owner 2026-11-25, on): the Alexandria
	// variant's shops stock the port's own degree 10-11 goods - the full
	// degree 10-11 alchemy band and its gear passes - instead of only what
	// one official source had active. Build time only:
	// build_alexandria_variant.py reads it when the server data is built.
	{Env: "SRO_ALEXANDRIA_PORT_STOCK", NomadVar: "alexandria_port_stock", Default: "off"},
	// Port-only, not native: the skill ranks above the native cap (#1745).
	// Build time only: cap110_skill_import.py reads it when the server data
	// is built. Server only: the catalogue reads the built data.
	{Env: "SRO_CAP110_SKILLS", NomadVar: "cap110_skills", Default: "off"},
	// Port-only, not native: the Blue Berserk quest chains (the 95/100
	// Army and Military Tests and the Alexandria 105/110 steps) with what
	// exists only for them. Consumed at build time (cap110_quest_*.py read
	// the max at each tool's own band, #5013); the built quest tables are
	// the switch the GameWorld sees. Server only: the catalogue reads the
	// built data.
	{Env: "SRO_CAP110_QUESTS", NomadVar: "cap110_quests", Default: "off"},
	// Port-only, not native: operator knobs of those quests (quest/hwanknobs.go).
	// Unset is the original behaviour; a malformed value refuses the boot.
	{Env: "SRO_HWAN_NIYA_CAPTURE_RATES", NomadVar: "hwan_niya_capture_rates", Default: "", Validation: ValueHwanKnob, Catalogue: true},
	{Env: "SRO_HWAN_SUN_RELIC", NomadVar: "hwan_sun_relic", Default: "", Validation: ValueHwanKnob, Catalogue: true},
	{Env: "SRO_HWAN_3_FAST_DROP", NomadVar: "hwan_3_fast_drop", Default: "off", Validation: ValueHwanKnob, Catalogue: true},
	// Port-only, not native: the later client's mall avatars (outfits, hats,
	// attachments). Cosmetic, so the owner approved it on by default
	// (2026-11-04). Build time only, like the two above: mall_avatar_import.py
	// reads it when the server data is built and skips when the later client
	// is absent.
	{Env: "SRO_MALL_AVATARS", NomadVar: "mall_avatars", Default: "on"},
	// Port-only, not native: the Pharaoh Tomb 1-3 population and gates. Needs
	// SRO_CAP110_MONSTERS (one build pass stages both populations).
	{Env: "SRO_PHARAOH_TOMB", NomadVar: "pharaoh_tomb", Default: "off", Catalogue: true, Requires: "SRO_CAP110_MONSTERS"},
	// Port-only, not native: the Pharaoh Temple (the job temple) in the
	// Storm and Cloud Desert: seven dungeons behind two desert gates, and
	// their 24 kinds and nests (the five sanctum keepers among them). Needs
	// a variant built with the same flag (build_alexandria_variant.py stages
	// the dungeons and gates, pharaoh_temple_import.py the population). The
	// catalogue lists the population, not the dungeons or gates. "off" is
	// native.
	{Env: "SRO_PHARAOH_TEMPLE", NomadVar: "pharaoh_temple", Default: "off", Catalogue: true},
	// Port-only, not native: the Qin-Shi tomb upper-floor population
	// (#1800). Needs SRO_CAP110_MONSTERS (one build pass stages both
	// populations).
	{Env: "SRO_CAP110_QINSHI", NomadVar: "cap110_qinshi", Default: "off", Catalogue: true, Requires: "SRO_CAP110_MONSTERS"},
	// Port-only, not native: Forgotten World (the GOD temple worlds:
	// Togui Village, Flame Mountain, the Shipwreck), its population and its
	// 22 instanced worlds (#1800 step 3). It loads the worlds; entering
	// them is SRO_FORGOTTEN_WORLD_ENTRY. Needs SRO_CAP110_MONSTERS (the
	// importer writes cap110-temple.txt only on that pairing, and the
	// consumer refuses the same pairing at load). "off" is native.
	{Env: "SRO_CAP110_TEMPLE", NomadVar: "cap110_temple", Default: "off", Catalogue: true, Requires: "SRO_CAP110_MONSTERS"},
	// Port-only, not native: the v1.188 way into Forgotten World (pillars,
	// Dimension Holes, the owner's gate, the re-entry keeper). Requires
	// SRO_CAP110_TEMPLE; the loader refuses it alone. "off" is native.
	{Env: "SRO_FORGOTTEN_WORLD_ENTRY", NomadVar: "forgotten_world_entry", Default: "off", Catalogue: true, Requires: "SRO_CAP110_TEMPLE"},
	// Port-only, not native (owner 2026-12-04): the 91-100 Shipwreck and
	// its Holes admit level 90, so the level-90 cap can use the band's
	// pillars (world/temple/shipwreck90.go). "off" keeps the native 91.
	{Env: "SRO_SHIPWRECK_FROM_90", NomadVar: "shipwreck_from_90", Default: "off", Catalogue: true},
	// Port-only, not native (owner 2026-12-04, #5690): the Forgotten
	// World re-entry cooldown in whole minutes (1 to 300): the Dimension
	// Hole's COOLTIME, written into the item rows when the server data
	// is built (scripts/content/temple_entry_import.py), and the
	// GROUP_INS_GOD keeper (temple.EntryCooldownMs) share the one
	// length. Empty, or not a whole number in range, is the native 300.
	{Env: "SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES", NomadVar: "forgotten_world_cooldown_minutes", Default: ""},
	// Port-only, not native: the Sky Temple fields A-D population from the
	// v1.696 client (monster/skytemple.go). The fields ride the Alexandria
	// variant build; the switch admits their kinds here. "off" is native.
	{Env: "SRO_SKYTEMPLE", NomadVar: "skytemple", Default: "off", Catalogue: true},
	// Port-only switch, native content: the Roc chain from the later
	// clients (#3399). The Alexandria variant build stages its kinds,
	// gates and quests (scripts/content/roc_import.py); the switch admits the
	// quest kinds' nests here (monster/roc.go). "off" is native.
	{Env: "SRO_ROC", NomadVar: "roc", Default: "off", Catalogue: true},
	// Port-only switch, native content: the Ch'in Tomb's four treasure
	// boxes on its second floor, their open event and the key drop from
	// tomb monsters (game/tombbox, #4810). The later client deleted the
	// boxes, so "off" (no box, no key) is the default. Not a catalogue
	// setting: the catalogue publishes no NPC talk or event drop.
	{Env: "SRO_TOMB_TREASURE_BOXES", NomadVar: "tomb_treasure_boxes", Default: "off", Catalogue: true},
	// Port-only, not native: the Arabia continent population and its
	// dungeon world from the v1.696 client (monster/arabia.go). The
	// continent rides the Alexandria variant build; the switch admits
	// their kinds here. "off" is native.
	{Env: "SRO_ARABIA", NomadVar: "arabia", Default: "off", Catalogue: true, MinLevel: 121},
	// Port-only, not native: the Baghdad dungeon and its boss lair
	// (worlds 112/113), split out of SRO_ARABIA so a shard opens the
	// dungeon apart from the continent (#4134). The import still rides
	// the Arabia build; this switch registers the dungeon worlds and
	// admits their nests and gates. "off" is native.
	{Env: "SRO_BAGHDAD_DUNGEON", NomadVar: "baghdad_dungeon", Default: "off", Catalogue: true},
	// Port-only, not native: the Jupiter field population and its world
	// (#3267). Build and server read the same switch; off leaves every
	// imported row out of the build and the population unread.
	{Env: "SRO_JUPITER", NomadVar: "jupiter", Default: "off", Catalogue: true},
	// Port-only, not native: the two Mirror Dimension temple sets beside
	// the Jupiter field (#3267). Needs SRO_JUPITER (the importer writes
	// jupiter-temple.txt only on that pairing, and the consumer refuses
	// the same pairing at load). "off" is native.
	{Env: "SRO_JUPITER_TEMPLE", NomadVar: "jupiter_temple", Default: "off", Catalogue: true, Requires: "SRO_JUPITER"},
	// Port-only, not native: Muhan, the Battlefield of Infinity - the
	// eight wave arenas and their twenty-wave runs (#3273). Build and
	// server read the same switch; off leaves every imported row out
	// of the build and the wave file unread.
	{Env: "SRO_MUHAN", NomadVar: "muhan", Default: "off", Catalogue: true},
	// Port-only, not native: the second hunting grounds population
	// (#3270). Build and server read the same switch; off leaves
	// every imported row out of the build and the population unread.
	{Env: "SRO_HUNTING2", NomadVar: "hunting2", Default: "off", Catalogue: true},
	// Port-only, not native: the Styria Clash arena (#3272): its four
	// regions' terrain and navmesh from the v1.696 client at build, and
	// the Battle Arena engine (#3648) on the server - the arena manager,
	// registration, teams and the match instance in world 107. Build and
	// server read the same switch. Not a catalogue setting: the map
	// adds no monsters. "off" is native.
	{Env: "SRO_STYRIA_CLASH", NomadVar: "styria_clash", Default: "off"},
	{Env: "SRO_STYRIA_CLASH_SCHEDULE", NomadVar: "styria_clash_schedule", Default: "daily"},
	// Port-only, not native: the Battle Arena (#3910): the Score, Flag
	// and Occupy regions' terrain and navmesh from the v1.696 client at
	// build time, and the server's registration, matches, rewards and
	// coin store behind the same switch. Not a catalogue setting: the
	// arena worlds register only while it is on. "off" is native.
	{Env: "SRO_BATTLE_ARENA", NomadVar: "battle_arena", Default: "off"},
	// Port-only, not native: the Cave of Discipline (#5726), the
	// fortress holder's instance dungeon in world 61: the server
	// registers the world and, with the later slices, runs the
	// manager doors behind the same switch. Not a catalogue setting:
	// the cave's monsters already ship in the hive caps. "off" is
	// native.
	{Env: "SRO_SIEGE_DUNGEON", NomadVar: "siege_dungeon", Default: "off"},
	// Later-native (v1.188, #4978): at a fortress's war end the holding
	// guild is paid from the operator's reward table beside the siege
	// data (an item to its online master; level-scaled experience to
	// the holder's - or its alliance's - members inside the fortress
	// world). The table ships empty, so "off" is the baseline: a war
	// end pays nothing. Owner, 2026-12-07: implement behind the switch.
	{Env: "SRO_FORTRESS_WAR_REWARD", NomadVar: "fortress_war_reward", Default: "off", Origin: LaterNativeOrigin("v1.188")},
	// Later-native (v1.188, #4980): the fortress manager's blessing, a
	// timed buff the holding guild and its union buy with their own gold
	// and their guild's points. The build stages the six skills under the
	// same switch (scripts/content/fortress_blessing_import.py). v1.150
	// has neither the skills nor the action, so "off" is native.
	{Env: "SRO_FORTRESS_BLESS", NomadVar: "fortress_bless", Default: "off", Origin: LaterNativeOrigin("v1.188")},
	// Later-native (v1.188, #4979): the siege quests, skill experience and
	// siege scrolls for deeds in a fortress war. The build stages the five
	// scrolls under the same switch
	// (scripts/content/fortress_quest_items_import.py). v1.150 has neither,
	// so "off" is native.
	{Env: "SRO_FORTRESS_QUESTS", NomadVar: "fortress_quests", Default: "off", Origin: LaterNativeOrigin("v1.188")},
	// Port-only, not native: AI caravan and thief agents on the Jangan -
	// Donwhang - Hotan highway (#3650, epic #3704): server-owned
	// Traders, Hunters and Thieves players meet, rob and hire, with the
	// hire window and party lead frames (0x3FCF/0x7FCF, 0x3FD0, 0x3FD1)
	// and escort rewards (docs/features/AI_CARAVANS.md). Its brain settings
	// (SRO_AGENT_*) are deliberately not job variables: the LLM brain is
	// off by owner decision and refuses any URL that is not loopback
	// (caravanai.LoopbackURL). Not a catalogue setting: the catalogue
	// publishes no agent state. "off" is native.
	{Env: "SRO_AI_CARAVANS", NomadVar: "ai_caravans", Default: "off"},
	{Env: "SRO_CARAVAN_SUN_ROSTER", NomadVar: "caravan_sun_roster", Default: "off", Origin: OriginCustom},
	// Port-only, not native: the gold one AI agent's hire (and each
	// hour's extension) costs under SRO_AI_CARAVANS; a whole
	// 1..100000000 (caravanai.ParseHireFee). Owner, 2026-11-26: a shard
	// setting, 1500000 by default. It bites only while the agents run.
	{Env: "SRO_CARAVAN_HIRE_FEE", NomadVar: "caravan_hire_fee", Default: "1500000"},
	// Port-only, not native: the Constantinople fortress area from the
	// v1.696 client (enterworld/fortressdata.go, #3275). Build and
	// server read the same switch; off leaves every imported row out of
	// the build and the fortress unregistered. Not a catalogue setting:
	// the catalogue publishes no fortress state.
	{Env: "SRO_FORT_CONSTANTINOPLE", NomadVar: "fort_constantinople", Default: "off"},
	// Port-only, not native: the Hotan fortress from the v1.188 client
	// (enterworld/fortressdata.go, #3886). Build and server read the
	// same switch; off leaves every imported row out of the build. Not
	// a catalogue setting, as Constantinople.
	{Env: "SRO_FORT_HOTAN", NomadVar: "fort_hotan", Default: "off"},
	// Port-only, not native: Jangan's fortress switch (#5322). The
	// v1.150 shard always runs it, so "on" is native; "off" is an
	// operator's choice for a shard too small for its war. Server only:
	// the fortress's data is the v1.150 client's. Off, the fortress is
	// not registered and its stored state is parked, not deleted
	// (monster/later_fortresses.go).
	{Env: "SRO_FORT_JANGAN", NomadVar: "fort_jangan", Default: "on"},
	// Port-only, not native: the Bandit fortress by Jangan from the
	// v1.188 client (#3586, #5322). Build and server read the same
	// switch, as Hotan's. Off by default since #5322: a shard that wants
	// the Bandit fortress sets it on (docs/features/LATER_FORTRESSES.md).
	{Env: "SRO_FORT_BIJEOKDAN", NomadVar: "fort_bijeokdan", Default: "off"},
	// The fortress introduction (the v1.188 server's manager actions
	// 0x19/0x1A, #5341): the holder guild's master writes the text the
	// fortress page shows. The v1.150 client never sends those
	// actions, so the port's client speaks them only behind its own
	// Experimental row. Off is the v1.150 shard.
	{Env: "SRO_FORT_INTRODUCTION", NomadVar: "fort_introduction", Default: "off",
		Origin: LaterNativeOrigin("v1.188")},
	// Port-only, not native: the export-world areas from the pinned
	// content archive (#3329). Build and server read the same switch;
	// off leaves every imported row out of the build and the areas'
	// admission index and population unread.
	{Env: "SRO_EXPORT_WORLD", NomadVar: "export_world", Default: "off", Catalogue: true},
	// Port-only, not native: a Pharaoh Tomb elite or unique rolls equipment this
	// many times as often (1 is native; 2 to 20). The catalogue models it
	// on the tomb monsters' drop counts, so it is a catalogue setting.
	{Env: "SRO_PHARAOH_TOMB_GEAR_RATE", NomadVar: "pharaoh_tomb_gear_rate", Default: "1", Catalogue: true},
	// Port-only, not native: the Halloween Day event (#2124). Off is native.
	// The catalogue publishes its window, box drop and exchange while it
	// runs (#2540), so the event and window rows are catalogue settings;
	// the helmet seal outlives the event and stays server-only.
	{Env: "SRO_HALLOWEEN_EVENT", NomadVar: "halloween_event", Default: "off", Catalogue: true},
	{Env: "SRO_HALLOWEEN_EVENT_WINDOW", NomadVar: "halloween_event_window", Default: "", Catalogue: true},
	{Env: "SRO_HALLOWEEN_HELMET_SEAL", NomadVar: "halloween_helmet_seal", Default: "off"},
	// Port-only, not native: the Christmas event's snow and town
	// decoration (progression/christmas.go). Off is native.
	{Env: "SRO_CHRISTMAS_EVENT", NomadVar: "christmas_event", Default: "off", Catalogue: true},
	// Port-only, not native (#3533): the EventBot host for automated
	// chat events (social/eventbot). Off is native: nobody answers to
	// the name EventBot and nothing is announced. The schedule file
	// itself is named by SRO_EVENT_BOT_FILE, an operator path rather
	// than a shard rule, like the maintenance gate's file.
	{Env: "SRO_EVENT_BOT", NomadVar: "event_bot", Default: "off"},
	{Env: "SRO_CHRISTMAS_EVENT_WINDOW", NomadVar: "christmas_event_window", Default: "", Catalogue: true},
	// Port-only, not native: which Christmas event the switch runs,
	// "winter" (Winter Princess and Knights), "so_ok_2006" (So-Ok's Christmas Gift)
	// "decoration" (the towns' decoration and carols alone) or "full"
	// (the winter event and the 2006 event together, with the carols;
	// progression/christmas_mode.go), and the 2006 event's box chance in
	// percent and gift weights (CODENAME=WEIGHT,...; empty keeps the
	// owner's table).
	{Env: "SRO_CHRISTMAS_EVENT_MODE", NomadVar: "christmas_event_mode", Default: "winter", Catalogue: true},
	{Env: "SRO_CHRISTMAS_SOOK_BOX_CHANCE", NomadVar: "christmas_sook_box_chance", Default: "1.5", Catalogue: true},
	{Env: "SRO_CHRISTMAS_SOOK_GIFTS", NomadVar: "christmas_sook_gifts", Default: "", Catalogue: true},
	// Port-only, not native: the winter event's gift of the week
	// (progression/christmas_weekly.go); off, So-ok rolls her table alone.
	{Env: "SRO_CHRISTMAS_WEEKLY_GIFTS", NomadVar: "christmas_weekly_gifts", Default: "off", Catalogue: true},
	// Port-only, not native: the winter summons' small-shard balance
	// (progression/winter_balance.go). Off is the v1.188 rows.
	{Env: "SRO_WINTER_SUMMON_BALANCE", NomadVar: "winter_summon_balance", Default: "off", Catalogue: true},
	// The reference shard's climate weather (world/climate): every
	// region's rain, snow and clear cycle. On by default, as natively; off
	// sends no weather and every client stays clear.
	{Env: "SRO_WEATHER", NomadVar: "weather", Default: "on"},
	{Env: "SRO_BETA_SILK", NomadVar: "beta_silk", Default: "off", Validation: ValueBetaSilk},
	{Env: "SRO_MALL_STARTER_SILK", NomadVar: "mall_starter_silk", Default: "700"},
	{Env: "SRO_BETA_SILK_ACTIVE_ONLY", NomadVar: "beta_silk_active_only", Default: "off", Validation: ValueSwitch},
	// Port-only, custom (owner 2026-12-11): time without a person at the
	// keyboard earns a quarter of the beta silk (betasilk_presence.go).
	{Env: "SRO_BETA_SILK_PRESENCE", NomadVar: "beta_silk_presence", Default: "off", Validation: ValueSwitch, Origin: OriginCustom},
	// Port-only, not native (#4133, owner decision 2026-11-23): an Item
	// Mall purchase paid wholly from earned silk is tradable. "off" is
	// native: every mall item stays bound, whatever paid for it.
	{Env: "SRO_EARNED_SILK_TRADABLE", NomadVar: "earned_silk_tradable", Default: "on"},
	// Port-only, not native: maintenance refusals answer MAINTENANCE instead
	// of SHARD_OFFLINE (#2331). The one value fills both jobs: sro-nomad
	// passes it to the Agent too (agentVariables), so the two can never
	// answer different codes in the same window. Both read it with
	// agentapi.MaintenanceMessageFromEnv (on, 1 or true).
	{Env: "SRO_MAINTENANCE_MESSAGE", NomadVar: "maintenance_message", Default: "off"},
	// Port-only, not native (#3925): announced-but-unopened shards (the
	// catalog's disabled entries) also list on the Agent's title server
	// list as coming soon, carrying no transport URL. Only the Agent
	// reads it (agentVariables); the GameWorld job carries the value
	// inertly like every table row. agentapi.ComingSoonShardsFromEnv
	// (on, 1 or true).
	{Env: "SRO_COMING_SOON_SHARDS", NomadVar: "coming_soon_shards", Default: "off"},
	// Grab and growth pets at four fifths of their run speed (#320): never
	// deployed, so the deployment default stays native.
	{Env: "SRO_PET_PACING", NomadVar: "pet_pacing", Default: "off"},
	// Port-only, not native: pet bags hold pages of 28 slots (#2770). The
	// owner approved five pages on by default (2026-11-07); "off" is
	// native: a grab pet holds 28 slots and a transport its authored size.
	// The shared switch sets both kinds; each kind's own setting ("on",
	// "off" or a page count from 1 to 9) overrides it, and empty defers to
	// it (companion/inventorypages.go).
	{Env: "SRO_PET_INVENTORY_PAGES", NomadVar: "pet_inventory_pages", Default: "on"},
	{Env: "SRO_GRAB_PET_INVENTORY_PAGES", NomadVar: "grab_pet_inventory_pages", Default: ""},
	{Env: "SRO_TRANSPORT_PET_INVENTORY_PAGES", NomadVar: "transport_pet_inventory_pages", Default: ""},
	// Owner, 2026-11-21: eight warehouse pages, and eight guild storage
	// pages at level 5 scaled down the levels (domain/storagepages.go).
	// Unset or "off" is native in code; "8" is this shard's deployed value.
	{Env: "SRO_STORAGE_PAGES", NomadVar: "storage_pages", Default: "8"},
	{Env: "SRO_GUILD_STORAGE_PAGES", NomadVar: "guild_storage_pages", Default: "8"},
	{Env: "SRO_STORAGE_AUTO_STACK", NomadVar: "storage_auto_stack", Default: "on"},
	// Owner, 2026-11-07: Alt+click links an item into a chat line. Off is
	// native: chat lines are text only. The limit is a tunable (game/tunables).
	{Env: "SRO_CHAT_ITEM_LINKS", NomadVar: "chat_item_links", Default: "off"},
	{Env: "SRO_CHAT_ITEM_LINKS_PER_MESSAGE", NomadVar: "chat_item_links_per_message", Default: "1"},
	// Port-only, not native: the position stream a moving player's viewers
	// get (simulation/position_stream.go, #3721): a live 0x30E3 every tick,
	// 0x3122 with every path and 0xB2F5 at the goal. "off" is native: one
	// 0xB738 per accepted move and nothing on arrival.
	{Env: "SRO_POSITION_STREAM", NomadVar: "position_stream", Default: "off"},
	// Owner, 2026-10-14: the Bandit Den scroll counts down half as long.
	{Env: "SRO_FAST_DEN_RETURN", NomadVar: "fast_den_return", Default: "on"},
	// Port-only, off by default: a unique's attackers see its damage ranking.
	{Env: "SRO_UNIQUE_DAMAGE_RANK", NomadVar: "unique_damage_rank", Default: "off"},
	// Port-only, not native (#3531): the in-game Unique Status window's
	// feed - every unique's alive/dead state, death time and killer,
	// composed from the same owners as the public API's uniques page
	// (game/uniquestatus). Off, no frame is ever sent.
	{Env: "SRO_UNIQUE_STATUS", NomadVar: "unique_status", Default: "off"},
	// Port-only, not native (#4961): the in-game Unique History window's
	// answer - the latest recorded unique kills (name, killer, time)
	// from the same ledger the public API's uniques page reads
	// (game/uniquehistory). Off, the request is ignored and no frame is
	// sent. No respawn data is ever published.
	{Env: "SRO_UNIQUE_HISTORY", NomadVar: "unique_history", Default: "off"},
	// Port-only, not native (#4962): the Main Menu entries (Event
	// Schedule, Achievements, Changelog) the client lists in its Main
	// Menu window. Off, the world-entry bootstrap never names the
	// menu and the entries stay absent whatever the client saved.
	{Env: "SRO_MAIN_MENU", NomadVar: "main_menu", Default: "off"},
	// Port-only, not native (#4959): the in-game Main Menu's Grant
	// Name entry, opening the Title window. Off, the world-entry
	// bootstrap never names the entry and it stays absent whatever
	// the client saved.
	{Env: "SRO_GRANT_NAME", NomadVar: "grant_name", Default: "off"},
	// Port-only, not native (#4960): the in-game Dynamic Ranking
	// window's answer - the shard's top fifty by level and by unique
	// kills from the same roster and ledger the public API's rankings
	// read (game/dynamicranking). Off, the request is ignored and no
	// frame is sent.
	{Env: "SRO_DYNAMIC_RANKING", NomadVar: "dynamic_ranking", Default: "off"},
	// Owner, 2026-10-15: a login inside a closed object (a tree trunk) is
	// rescued to the nearest open ground.
	{Env: "SRO_CLOSED_OBJECT_RESCUE", NomadVar: "closed_object_rescue", Default: "on"},
	// Owner, 2026-10-26: the native cave route's doorway seam step (#1698):
	// a short landing step that would stay short of the doorway rounds on
	// toward it. Off is the native step.
	{Env: "SRO_CAVE_SEAM_STEP", NomadVar: "cave_seam_step", Default: "on"},
	{Env: "SRO_CAVE_MODERN_CHASE", NomadVar: "cave_modern_chase", Default: "on"},
	{Env: "SRO_CAVE_OBSTACLE_ESCAPE", NomadVar: "cave_obstacle_escape", Default: "on"},
	// Port-only, not native: the deep-water destination refusal. Off, as the
	// original server; on, a character on a deep seabed was stuck there.
	{Env: "SRO_DEEP_WATER_REFUSAL", NomadVar: "deep_water_refusal", Default: "off"},
	// Owner, 2026-10-14: the job-kill streak, its bonuses and bounty.
	{Env: "SRO_MOST_WANTED", NomadVar: "most_wanted", Default: "on"},
	// Owner, 2026-10-15: temporary Most Wanted test pacing.
	{Env: "SRO_MOST_WANTED_TEST", NomadVar: "most_wanted_test", Default: "off"},
	// Owner, 2026-10-15 (F10): the test pacing's numbers (game/tunables).
	{Env: "SRO_MOST_WANTED_TEST_KILLS", NomadVar: "most_wanted_test_kills", Default: "5"},
	{Env: "SRO_MOST_WANTED_TEST_BOUNTY", NomadVar: "most_wanted_test_bounty", Default: "1000000"},
	// Owner and the balance advisor, 2026-10-15: the bounty is the victim's gold.
	{Env: "SRO_MOST_WANTED_BOUNTY_TRANSFER", NomadVar: "most_wanted_bounty_transfer", Default: "on"},
	// Owner, 2026-10-24: the killer's own progress notice per counted kill.
	{Env: "SRO_MOST_WANTED_STREAK_NOTICE", NomadVar: "most_wanted_streak_notice", Default: "off"},
	// Owner, 2026-10-28: a companion's job kill counts for its owner.
	{Env: "SRO_MOST_WANTED_COS_KILLS", NomadVar: "most_wanted_cos_kills", Default: "off"},
	// Owner, 2026-10-14: trade stars by cargo gold, Jangan route profit.
	{Env: "SRO_TRADE_TIERS", NomadVar: "trade_tiers", Default: "on", Catalogue: true},
	// Owner, 2026-12-14: register the trader delivery reward (#6370) and turn
	// it on for the live shard. Port-only, custom; it also needs SRO_TRADE_TIERS.
	{Env: "SRO_TRADE_DELIVERY", NomadVar: "trade_delivery", Default: "off", Origin: OriginCustom},
	// Port-only, custom: the fortress tax on trade goods is a share of the
	// profit, not of the whole price. "off" is native.
	{Env: "SRO_TRADE_TAX_PROFIT_ONLY", NomadVar: "trade_tax_profit_only", Default: "off", Origin: OriginCustom},
	// Owner, 2026-10-25: the revival's grace after a teleport arrival
	// (port-only, not native; off is native, #1518). Server only: the
	// catalogue publishes no arrival timing; the shard rules page states
	// the grace instead (#2542).
	{Env: "SRO_TELEPORT_GRACE", NomadVar: "teleport_grace", Default: "off"},
	// Owner, 2026-10-25 and 2026-12-07: a premium ticket replaces the
	// running one unless it is the weaker grade; the replaced ticket's remaining time moves
	// the new ticket's end later (#1624, port-only, not native; "off"
	// refuses a second ticket while one runs).
	{Env: "SRO_PREMIUM_UPGRADE", NomadVar: "premium_upgrade", Default: "off"},
	// Owner, 2026-10-27: the name-change scroll (#1689, port-only, not
	// native; "off" is native: the scroll is neither sold nor usable).
	{Env: "SRO_NAME_CHANGE_SCROLL", NomadVar: "name_change_scroll", Default: "off"},
	// Owner, 2026-11-21: the stat and skill reset scrolls (port-only, not
	// native; "off" is native: the scroll is neither sold nor usable).
	{Env: "SRO_STAT_RESET_SCROLL", NomadVar: "stat_reset_scroll", Default: "off"},
	{Env: "SRO_SKILL_RESET_SCROLL", NomadVar: "skill_reset_scroll", Default: "off"},
	// Owner, 2026-11-04: the weapon switch scroll (port-only, not native;
	// "off" is native: the scroll is neither sold nor usable).
	{Env: "SRO_WEAPON_SWITCH_SCROLL", NomadVar: "weapon_switch_scroll", Default: "off"},
	// Owner, 2026-11-21: the armor and accessory switch scrolls (port-
	// only, not native; "off" is native: the scroll is neither sold nor
	// usable).
	{Env: "SRO_ARMOR_SWITCH_SCROLL", NomadVar: "armor_switch_scroll", Default: "off"},
	{Env: "SRO_ACCESSORY_SWITCH_SCROLL", NomadVar: "accessory_switch_scroll", Default: "off"},
	// Owner, 2026-10-25: count kills and EXP per online hour by level
	// band for the staff console (#1639, port-only, not native; "off"
	// counts nothing and the economy route answers 404).
	{Env: "SRO_KILL_STATS", NomadVar: "kill_stats", Default: "off"},
	// The market escrow (opensro#3529, opensro-web#148; port-only, not
	// native; "off" serves no market route and writes no market row).
	{Env: "SRO_CONSIGNMENT", NomadVar: "consignment", Default: "off"},
	// The referral system (#3518, port-only, not native; "off" serves no
	// referral route and pays nothing, which is native).
	{Env: "SRO_REFERRALS", NomadVar: "referrals", Default: "off"},
	// The Devil's Spirit's fifth avatar socket (#3456, port-only, not
	// native; "off" is native: avatar storage keeps four slots). The same
	// switch imports the Spirit's item rows at build time.
	{Env: "SRO_NASRUN", NomadVar: "nasrun", Default: "off", Catalogue: true},
	// Port-only, not native (#4360): unique-only Spirits and jewels,
	// their lucky drops and honor token shops. Requires SRO_NASRUN too.
	{Env: "SRO_NASRUN_UNIQUE_DROPS", NomadVar: "nasrun_unique_drops", Default: "off", Catalogue: true},
	// The mall Magic Cube (#3906, port-only, not native; "off" is native:
	// no deposit/withdraw, no sell/consignment refusal). The same switch
	// imports the sixteen cube rows at build time (scripts/content/magic_cube_import.py).
	{Env: "SRO_MAGIC_CUBE", NomadVar: "magic_cube", Default: "off"},
	// Owner, 2026-11-08: the connection census - staff census reads and
	// the public people counts (#2716/#2717, opensro-web#78; port-only,
	// not native; "off" opens no journal and installs no census route).
	{Env: "SRO_CONNECTION_JOURNAL", NomadVar: "connection_journal", Default: "off"},
	// F10 trade group (game/tunables): Silkroad route profit percents by
	// town-step distance (1..4 hops); read by website quotes and catalogue.
	{Env: "SRO_TRADE_ROUTE_DONWHANG_PERCENT", NomadVar: "trade_route_donwhang_percent", Default: "150", Catalogue: true},
	{Env: "SRO_TRADE_ROUTE_HOTAN_PERCENT", NomadVar: "trade_route_hotan_percent", Default: "300", Catalogue: true},
	{Env: "SRO_TRADE_ROUTE_SAMARKAND_PERCENT", NomadVar: "trade_route_samarkand_percent", Default: "400", Catalogue: true},
	{Env: "SRO_TRADE_ROUTE_CONSTANTINOPLE_PERCENT", NomadVar: "trade_route_constantinople_percent", Default: "500",
		Catalogue: true},
	// #2958 (game/tunables): the 5-star caravan stakes - a bigger thief
	// cut, a bigger hunter escort share, and the bounty on a thief who
	// attacked a 5-star caravan. They bite only under SRO_TRADE_TIERS.
	// Like the trade job bonus numbers below they are runtime stakes the
	// rules page states, not catalogue inputs, so no Catalogue flag.
	{Env: "SRO_TRADE_FIVE_STAR_THIEF_PERCENT", NomadVar: "trade_five_star_thief_percent", Default: "50"},
	{Env: "SRO_TRADE_FIVE_STAR_HUNTER_PERCENT", NomadVar: "trade_five_star_hunter_percent", Default: "50"},
	{Env: "SRO_TRADE_FIVE_STAR_BOUNTY_PERCENT", NomadVar: "trade_five_star_bounty_percent", Default: "50"},
	{Env: "SRO_TRADE_FIVE_STAR_BOUNTY_FLOOR_PERCENT", NomadVar: "trade_five_star_bounty_floor_percent", Default: "10"},
	// Owner, 2026-10-14: trader and hunter suits hide worn armour. Owner,
	// 2026-10-24: off (native) again; the rule stays available.
	{Env: "SRO_JOB_SUIT_HIDES_ARMOR", NomadVar: "job_suit_hides_armor", Default: "off"},
	// Owner, 2026-11-04: a worn job suit's bonus tiered by job level
	// (#2475). Off (native) until the carrying release turns it on.
	{Env: "SRO_JOB_SUIT_TIERS", NomadVar: "job_suit_tiers", Default: "off"},
	// Owner, 2026-11-11: a finished dress reloads at the nearest town's
	// spawn, so a rival cannot follow the wearer. Off (native).
	{Env: "SRO_JOB_DRESS_TOWN_SPAWN", NomadVar: "job_dress_town_spawn", Default: "off"},
	// Owner, 2026-11-12: no resurrection or reverse return scroll while a
	// job suit is worn, each its own live tunable (game/tunables). 0 is
	// native.
	{Env: "SRO_JOB_BLOCK_RESURRECTION_SCROLL", NomadVar: "job_block_resurrection_scroll", Default: "0"},
	{Env: "SRO_JOB_BLOCK_REVERSE_RETURN_SCROLL", NomadVar: "job_block_reverse_return_scroll", Default: "0"},
	// Owner, 2026-10-15: level-20 thief suits wear the Moonlit Ash look.
	{Env: "SRO_MOONLIT_THIEF_SUIT", NomadVar: "moonlit_thief_suit", Default: "on"},
	// Owner, 2026-10-14: no transport summon during the Bandit Den countdown.
	{Env: "SRO_DEN_NO_TRANSPORT_SUMMON", NomadVar: "den_no_transport_summon", Default: "on"},
	// Owner, 2026-11-27: the v1.696 Magic POP is the default machine
	// (its tables, select window and published pool); "off" is the
	// v1.150 machine. Both the game and the catalogue select the active table.
	{Env: "SRO_MAGIC_POP_V1696", NomadVar: "magic_pop_v1696", Default: "on", Catalogue: true},
	// Owner, 2026-12-03: the v1.696 social features (party, guild and
	// community actions the v1.696 interface adds), port-only, one switch
	// for all (internal/game/social/v1696.go). Not a catalogue setting:
	// no catalogue file carries social state. "off" is native.
	{Env: "SRO_V1696_SOCIAL", NomadVar: "v1696_social", Default: "off"},
	// Owner, 2026-12-01: the Magic Pop seal win chances, as percents per
	// tier ("star=50,moon=10,sun=5"); empty pays the shipped tables.
	{Env: "SRO_MAGIC_POP_SEAL_CHANCES", NomadVar: "magic_pop_seal_chances", Default: "", Catalogue: true},
	// Owner, 2026-10-20: Magic Pop prize pool v2 (port-only). The
	// catalogue publishes the active pool.
	// Applies only while SRO_MAGIC_POP_V1696 is off.
	{Env: "SRO_GACHA_POOL_V2", NomadVar: "gacha_pool_v2", Default: "on", Catalogue: true},
	// Owner, 2026-10-14: a trader's goods drop on rider death and field logout.
	{Env: "SRO_TRADER_CARGO_DROP", NomadVar: "trader_cargo_drop", Default: "on"},
	// Owner, 2026-12-11: the Unicorn summon (a winter snow flake gift)
	// takes the Rudolph summon's trade, sale, storage, drop and stack
	// columns (enterworld/unicornmount.go). "off" is native: a single,
	// unsellable, untradable row.
	{Env: "SRO_UNICORN_LIKE_RUDOLPH", NomadVar: "unicorn_like_rudolph", Default: "off", Catalogue: true, Origin: OriginTuning},
	// Owner, 2026-12-11: the winter event's stackable rewards (scrolls,
	// Monster Summon Scroll, Pandora's Box, fireworks, luck potion) stack
	// 50 (enterworld/rewardstacks.go). "off" is native: 10.
	{Env: "SRO_CHRISTMAS_REWARD_STACKS", NomadVar: "christmas_reward_stacks", Default: "off", Catalogue: true, Origin: OriginTuning},
	// Beta cargo transport factor. The two families never stack.
	{Env: "SRO_MALL_TRANSPORT_SPEED", NomadVar: "mall_transport_speed", Default: "1.3"},
	// Owner, 2026-10-15: Item Mall vehicles and pets move 30% faster.
	// Owner, 2026-12-11: reversed; vehicles keep their characterdata speeds
	// (a rider moves at its ride's), so the deployment
	// default is native ("off").
	{Env: "SRO_MALL_RIDE_SPEED", NomadVar: "mall_ride_speed", Default: "off"},
	// Owner, 2026-10-14: shard notices for seal drops, high pluses (+9 and above since
	// 2027-01-02), and job kills.
	{Env: "SRO_ANNOUNCE_SOX_DROP", NomadVar: "announce_sox_drop", Default: "on"},
	// Owner, 2026-10-25 (#1604 P9): the weekly seal board counts Star,
	// Moon and Sun drops per job alias. Off is native: nothing counts.
	{Env: "SRO_SEAL_BOARD", NomadVar: "seal_board", Default: "off"},
	// Owner, 2026-11-15 (#3530 spec): job honor points, a shared account
	// cap and daily tiers. Port-only; off is native: nothing scores.
	{Env: "SRO_JOB_HONOR", NomadVar: "job_honor", Default: "off"},
	// Port-only, custom (docs/features/JOB_WAR.md): the Job War caravan
	// event, its schedule and rewards in config/jobwar/jobwar.json. Off is
	// native: no event, the job guide keeps its native rows.
	{Env: "SRO_JOB_WAR", NomadVar: "job_war", Default: "off", Origin: OriginCustom},
	// Port-only, custom (game/servermission). Owner, 2026-12-11: a division's
	// rotating mission and the events it unlocks, from SRO_SERVER_MISSIONS_FILE;
	// off is native: no engine, no item identity, no contribution. Owner,
	// 2026-12-22: the Enraged uniques' search areas; off sends no zone at all.
	{Env: "SRO_SERVER_MISSIONS", NomadVar: "server_missions", Default: "off", Origin: OriginCustom},
	{Env: "SRO_ENRAGED_MAP_ZONES", NomadVar: "enraged_map_zones", Default: "off", Origin: OriginCustom},
	// The Blacksmith's Blessing may be one of those events; off, it is
	// never drawn.
	{Env: "SRO_BLACKSMITH_BLESSING", NomadVar: "blacksmith_blessing", Default: "off", Origin: OriginCustom},
	// Owner, 2026-12-11: the ranked duel queue - 1v1 and 2v2 Elo duels on
	// field spots and the PvP Kings board (action/pvpduel.go). Port-only,
	// custom; off is native: no queue, no duel icon, no board.
	{Env: "SRO_PVP_QUEUE", NomadVar: "pvp_queue", Default: "off", Origin: OriginCustom},
	// Port-only, custom. Preserve full Unique refills with the Crown buff.
	{Env: "SRO_BETA_CTF_PRACTICE", NomadVar: "beta_ctf_practice", Default: "off", Origin: OriginCustom, Validation: ValueSwitch},
	{Env: "SRO_BETA_MERCHANT_SAFETY", NomadVar: "beta_merchant_safety", Catalogue: true, Default: "off", Origin: OriginCustom, Validation: ValueSwitch},
	{Env: "SRO_BETA_COMBO_RESUME", NomadVar: "beta_combo_resume", Default: "off", Origin: OriginCustom, Validation: ValueSwitch},
	{Env: "SRO_BETA_CROWN_UNIQUE_GAIN", NomadVar: "beta_crown_unique_gain", Default: "off", Origin: OriginCustom, Validation: ValueSwitch},
	// Owner, 2026-12-25: the Magic POP's Berserk look scrolls can be used
	// (action/berserklook.go). Port-only, custom; off, they stay unusable.
	{Env: "SRO_BERSERK_LOOKS", NomadVar: "berserk_looks", Default: "off", Origin: OriginCustom},
	// Port-only, custom: the last day (as 2027-01-03, UTC) players may start a
	// firework show with /fireworks (game/fireworks). Off is native.
	{Env: "SRO_FIREWORKS", NomadVar: "fireworks", Default: "off", Origin: OriginCustom},
	// Owner, 2026-12-17: Capture the Flag, the Battle Arena and Styria
	// Clash post chat calls at their countdowns and on each registration,
	// whose link joins from anywhere (action/eventcall.go). Port-only,
	// custom; off is native: the town NPCs register, nothing is called.
	{Env: "SRO_EVENT_CALLS", NomadVar: "event_calls", Default: "off", Origin: OriginCustom},
	// Port-only, custom. The beta schedule and account prize move are independent.
	{Env: "SRO_SARIN_EXTENDED", NomadVar: "sarin_extended", Default: "off", Origin: OriginCustom},
	{Env: "SRO_MAGIC_POP_TRANSFER", NomadVar: "magic_pop_transfer", Default: "off", Origin: OriginCustom},
	{Env: "SRO_TRANSPORT_SHOP_TIERS", NomadVar: "transport_shop_tiers", Default: "off", Catalogue: true, Origin: OriginCustom},
	{Env: "SRO_BETA_STYLE_SHOP", NomadVar: "beta_style_shop", Default: "off", Validation: ValueSwitch, Catalogue: true, Origin: OriginCustom},
	{Env: "SRO_MALL_SILK_PETS", NomadVar: "mall_silk_pets", Default: "off", Catalogue: true, Origin: OriginCustom},
	{Env: "SRO_MAGIC_POP_CHOICE", NomadVar: "magic_pop_choice", Default: "off", Origin: OriginCustom},
	{Env: "SRO_MAGIC_POP_DIRECT_TRADE", NomadVar: "magic_pop_direct_trade", Default: "off", Origin: OriginCustom},
	// Player vote, 2026-12-24: a Seal of Sun won from Magic POP is
	// account-bound (action/prize_exchange.go). Off keeps its one transfer.
	{Env: "SRO_MAGIC_POP_SUN_ACCOUNT_BOUND", NomadVar: "magic_pop_sun_account_bound", Default: "off", Origin: OriginCustom},
	// Owner, 2026-12-16: a cast that ends a click-walk starts where the
	// client's walk finishes, up to 400 ms ahead (#6419,
	// action/basicattack_pursuit.go rangeEntrySettleMs). Port-only, custom;
	// off is native: the cast starts at the server's live point.
	{Env: "SRO_CAST_FINISHES_WALK", NomadVar: "cast_finishes_walk", Default: "off", Origin: OriginCustom},
	// Owner, 2026-11-30: Activity Honor ("Honor System Rework") - activity honor points, a
	// weekly ranking with 00:00/12:00 UTC buff evaluations and a
	// permanent honor currency, replacing the Academy's honor. Port-only;
	// off is native: the Academy's honor, ranking, buffs and shop.
	{Env: "SRO_ACTIVITY_HONOR", NomadVar: "activity_honor", Default: "off"},
	{Env: "SRO_ACTIVITY_HONOR_MIN_POINTS", NomadVar: "activity_honor_min_points", Default: "1"},
	{Env: "SRO_ACTIVITY_HONOR_EVALUATION_HOURS", NomadVar: "activity_honor_evaluation_hours", Default: "12"},
	{Env: "SRO_ACTIVITY_HONOR_WEEK_DAYS", NomadVar: "activity_honor_week_days", Default: "7"},
	{Env: "SRO_ACTIVITY_HONOR_REWARDS", NomadVar: "activity_honor_rewards", Default: ""},
	// Wave 1 Earn, Don't Buy rework (slice 2, 2026-12-10): daily honor
	// caps per source and "total" over the 04:00 UTC honor day. Empty
	// caps nothing, the engine as it was.
	{Env: "SRO_ACTIVITY_HONOR_CAPS", NomadVar: "activity_honor_caps", Default: "", Origin: OriginCustom},
	// 2027-01-02: a student keeps the Academy's buff until level 90, and the
	// Guardian earns Activity Honor for a student who gets there
	// (mentor/student_reward.go). Port-only; off is native.
	{Env: "SRO_ACADEMY_REWARD", NomadVar: "academy_reward", Default: "off", Origin: OriginCustom},
	// Owner, 2026-11-12 (#3255): a monthly attendance calendar with
	// continuity and accumulation tiers. Port-only; off is native:
	// nothing opens and no snapshot is sent.
	{Env: "SRO_ATTENDANCE", NomadVar: "attendance", Default: "off"},
	// Wave 1 slice 9: the first world entry of the attendance day checks
	// the account in; needs SRO_ATTENDANCE. The wave's settings change
	// turns it on.
	{Env: "SRO_ATTENDANCE_AUTO", NomadVar: "attendance_auto", Default: "off", Origin: OriginCustom},
	// Owner, 2026-10-26 (#1604 P13, #1691): the staff seal census counts
	// seal items on the shard by degree and tier, name-free, staff-only.
	// Off is native: the route does not exist.
	{Env: "SRO_SEAL_CENSUS", NomadVar: "seal_census", Default: "off"},
	// Owner, 2026-11-12 (#3358): Discord Contributor-role members carry a
	// yellow Contributor title, seen by everyone, hidden by their own
	// /contributor off. Off is native: no frame, no command.
	{Env: "SRO_CONTRIBUTOR_TITLES", NomadVar: "contributor_titles", Default: "off"},
	{Env: "SRO_LEADERBOARD_TITLES", NomadVar: "leaderboard_titles", Default: "off"},
	// Decision record, 2026-11-04 (#2538): one counting-only cycle
	// measures Sun drops and their recipients before any Sun knob is
	// considered. Count-only and off by default: nothing counts.
	{Env: "SRO_SUN_DROP_COUNT", NomadVar: "sun_drop_count", Default: "off"},
	{Env: "SRO_ANNOUNCE_PLUS", NomadVar: "announce_plus", Default: "on"},
	// Owner, 2026-10-26 (#1739): the plus notice leads louder at +10 and
	// +11 and above. Off is the plain line, byte for byte.
	{Env: "SRO_ANNOUNCE_PLUS_TIERS", NomadVar: "announce_plus_tiers", Default: "off"},
	{Env: "SRO_ANNOUNCE_JOB_KILL", NomadVar: "announce_job_kill", Default: "on"},
	// Owner, 2026-10-15: every job kill of a pair is announced (no window).
	{Env: "SRO_JOB_KILL_NOTICE_REPEAT", NomadVar: "job_kill_notice_repeat", Default: "on"},
	// Owner, 2026-10-15 (F10): the notice caps and the pair window (game/tunables).
	{Env: "SRO_JOB_KILL_NOTICES_PER_MINUTE", NomadVar: "job_kill_notices_per_minute", Default: "6"},
	{Env: "SRO_MOST_WANTED_NOTICES_PER_MINUTE", NomadVar: "most_wanted_notices_per_minute", Default: "6"},
	{Env: "SRO_JOB_KILL_REPEAT_MINUTES", NomadVar: "job_kill_repeat_minutes", Default: "10"},
	{Env: "SRO_SOX_NOTICE_MIN_DEGREE", NomadVar: "sox_notice_min_degree", Default: "6"},
	// The stable quest's purify chance (#3714, port-only, not native;
	// "50" is native).
	{Env: "SRO_STABLE_PURIFY_CHANCE", NomadVar: "stable_purify_chance", Default: "50", Catalogue: true},
	// F10 uiTuning: the client values sent at world entry (game/tunables).
	{Env: "SRO_SHORT_NOTICE_SHOW_MS", NomadVar: "short_notice_show_ms", Default: "5000"},
	{Env: "SRO_SHORT_NOTICE_FADE_MS", NomadVar: "short_notice_fade_ms", Default: "1000"},
	{Env: "SRO_CHAT_ACK_TIMEOUT_MS", NomadVar: "chat_ack_timeout_ms", Default: "10000"},
	// Owner, 2026-10-15: Most Wanted levels and claimed bounties are announced.
	{Env: "SRO_ANNOUNCE_MOST_WANTED", NomadVar: "announce_most_wanted", Default: "on"},
	// Owner-approved vote, 2026-10-26 (#1604 P7.2 / #1738): an opted-in
	// player's destroyed reinforcement item is announced by job alias.
	// Off is native, in code and in the deployed default alike.
	{Env: "SRO_ALCHEMY_BREAK_NOTICE", NomadVar: "alchemy_break_notice", Default: "off"},
	// Owner, 2026-11-21: Fuse sends at once, with no wait for the alchemy
	// window's effects (action/quickfuse.go). Off is native in code; on
	// is this shard's deployed value.
	{Env: "SRO_QUICK_FUSE", NomadVar: "quick_fuse", Default: "on"},
	// Owner report, 2026-11-08 (#2852): a Magic Pop win also posts an
	// Event-feed line naming the winner; the native win banner is
	// unchanged. Off is native, in code and in the deployed default.
	{Env: "SRO_ANNOUNCE_GACHA_WIN", NomadVar: "announce_gacha_win", Default: "off"},
	// Owner report, 2026-11-08 (#2852): an opted-in player's failed
	// reinforce at +9 attempted or above is announced by job alias
	// (#1738's rule for failures: alias only, never a character name).
	// Off is native, in code and in the deployed default alike.
	{Env: "SRO_ANNOUNCE_PLUS_FAIL", NomadVar: "announce_plus_fail", Default: "off"},
	{Env: "SRO_ANNOUNCE_PLUS_FAIL_MIN", NomadVar: "announce_plus_fail_min", Default: "9"},
	{Env: "SRO_ANNOUNCE_FAIL_NAMES", NomadVar: "announce_fail_names", Default: "off"},
	// Owner, 2026-10-14: +10% party EXP and gold per thief (cap 50%).
	{Env: "SRO_THIEF_PARTY_BONUS", NomadVar: "thief_party_bonus", Default: "on"},
	// F10 trade group (game/tunables): the per-thief percent and its cap.
	{Env: "SRO_THIEF_PARTY_PERCENT_EACH", NomadVar: "thief_party_percent_each", Default: "10"},
	{Env: "SRO_THIEF_PARTY_PERCENT_CAP", NomadVar: "thief_party_percent_cap", Default: "50"},
	// Owner, 2026-10-14: trader +10%/hunter (cap 20%), hunter +10%/trader (cap 60%).
	{Env: "SRO_TRADE_JOB_BONUS", NomadVar: "trade_job_bonus", Default: "on"},
	// F10 trade group (game/tunables): the four trader and hunter percents.
	{Env: "SRO_TRADE_JOB_TRADER_PERCENT_PER_HUNTER", NomadVar: "trade_job_trader_percent_per_hunter", Default: "10"},
	{Env: "SRO_TRADE_JOB_TRADER_PERCENT_CAP", NomadVar: "trade_job_trader_percent_cap", Default: "20"},
	{Env: "SRO_TRADE_JOB_HUNTER_PERCENT_PER_TRADER", NomadVar: "trade_job_hunter_percent_per_trader", Default: "10"},
	{Env: "SRO_TRADE_JOB_HUNTER_PERCENT_CAP", NomadVar: "trade_job_hunter_percent_cap", Default: "60"},
	// Port-only, not native: a 10,000,000,000 stall price and a
	// 10,000,000,000 warehouse gold deposit (owner, 2026-11-28) replace the native
	// 1,000,000,000 and 100,000,000 caps. "off" is native; a bare
	// number instead names the warehouse deposit cap alone.
	{Env: "SRO_RAISED_GOLD_CAPS", NomadVar: "raised_gold_caps", Default: "off"},
	// Owner, 2026-11-26 (#4264): exchange-window gold above 4,294,967,295
	// in the port's wide gold move. Port-only; off is native: the u32 bound.
	{Env: "SRO_WIDE_TRADE_GOLD", NomadVar: "wide_trade_gold", Default: "off"},
	// Port-only, not native (owner, 2026-11-22): a sort button on the bag,
	// the warehouses and companion bags that sends ordinary item moves.
	// "off" is native.
	{Env: "SRO_INVENTORY_SORT", NomadVar: "inventory_sort", Default: "off"},
	// Port-only, custom: Withdraw All / Deposit All buttons beside an open
	// warehouse's own sort button. "off" is native.
	{Env: "SRO_STORAGE_TAKE_ALL", NomadVar: "storage_take_all", Default: "off", Origin: OriginCustom},
	{Env: "SRO_REVERSE_RETURN_MAP", NomadVar: "reverse_return_map", Default: ""},
	{Env: "SRO_REVERSE_RETURN_PARTY", NomadVar: "reverse_return_party", Default: "off", Origin: LaterNativeOrigin("v1.696")},
	// The reverse return's battle check, 30 second wait and 1 minute map wait.
	{Env: "SRO_REVERSE_RETURN_LIMITS", NomadVar: "reverse_return_limits", Default: "off", Origin: OriginCustom},
	{Env: "SRO_HUNTING_GUIDE", NomadVar: "hunting_guide", Default: ""},
	{Env: "SRO_GM_SETSPEED", NomadVar: "gm_setspeed", Default: "on"},
	{Env: "SRO_GM_TRAINING_DUMMY", NomadVar: "gm_training_dummy", Default: "off"},
	// Port-only GM item forge (issue #1980): off is native; test shards
	// enable it. Forged items are bound, so an enabled shard can only
	// mint items its GMs cannot move into the economy.
	{Env: "SRO_GM_ITEM_FORGE", NomadVar: "gm_item_forge", Default: "off"},
	// Port-only, not native (owner, 2026-11-23): the GM's in-game /MUTE,
	// /UNMUTE, /BLOCKLOGOUT and /ALLOWLOGOUT (gmcommand/moderation.go).
	// "off" is native; /SHADOWMUTE is always on.
	{Env: "SRO_GM_MODERATION", NomadVar: "gm_moderation", Default: "off"},
	// Port-only, not native (owner, 2026-11-26): a GM's /WEATHER sets the
	// weather on the GM's climate for some minutes (action/weather.go).
	// "off" is native; the shard turns it on (config/shard-settings.json).
	{Env: "SRO_GM_WEATHER", NomadVar: "gm_weather", Default: "off"},
	{Env: "SRO_CITY_SNOW", NomadVar: "city_snow", Default: "off"},
	{Env: "SRO_ALCHEMY_RATES", NomadVar: "alchemy_rates", Default: "on", Catalogue: true},
	// Owner, 2026-10-18: reversed the 2026-10-13 +11 cap; the deployment
	// default stays native ("off", ceiling 250).
	{Env: "SRO_ALCHEMY_MAX_PLUS", NomadVar: "alchemy_max_plus", Default: "off", Catalogue: true},
	{Env: "SRO_TEAM_DEATH_REVIVE", NomadVar: "team_death_revive", Default: "on"},
	// Owner, 2026-10-24: the daily Capture the Flag match (#887) - its UTC
	// start (HH:MM) and the house minimum; the GameWorld refuses bad values.
	{Env: "SRO_FLAGWAR_START_UTC", NomadVar: "flagwar_start_utc", Default: "20:00"},
	{Env: "SRO_FLAGWAR_MIN_PLAYERS", NomadVar: "flagwar_min_players", Default: "4"},
	// Build-time only. Both arena projections follow the release profile.
	{Env: "SRO_FLAGWAR_EXTENDED_MAP", NomadVar: "flagwar_extended_map", Default: "off", Origin: OriginCustom},
	{Env: "SRO_FLAGWAR_AI", NomadVar: "flagwar_ai", Default: "off", Origin: OriginCustom},
	{Env: "SRO_FLAGWAR_KILL_TROPHIES", NomadVar: "flagwar_kill_trophies", Default: "off", Origin: OriginCustom},
	{Env: "SRO_FLAGWAR_TROPHY_EXCHANGE", NomadVar: "flagwar_trophy_exchange", Default: "off", Origin: OriginCustom},
	{Env: "SRO_BETA_GROWTH", NomadVar: "beta_growth", Default: "off", Catalogue: true, Validation: ValueSwitch},
	// Owner, 2026-11-07 (#2769): port-only, not native - a character's
	// inventory base is 2.5 pages from creation instead of the native one
	// page the expansion quests then grow. On by the owner's call; "off"
	// is native. Existing records keep whatever capacity they hold.
	{Env: "SRO_INVENTORY_PAGES", NomadVar: "inventory_pages", Default: "on"},
	// Owner, 2026-11-27: port-only, not native - a character deletion
	// matures after one day instead of the native seven ("off" is native).
	// The character list publishes the matured instant, so the select
	// screen counts down the same day.
	{Env: "SRO_QUICK_CHARACTER_DELETE", NomadVar: "quick_character_delete", Default: "off"},
	// Unset keeps every level at the level-1 pace; our deployment's bands
	// (#1606: 1-59 at the pace, 60-110 on one smooth curve) are in
	// config/shard-settings.json. The catalogue prices quest rewards
	// with the bands (BuildQuests' paidExp and paidSkillExp) but does
	// not publish the band table (#2542).
	{Env: "SRO_BETA_QUEST_BANDS", NomadVar: "beta_quest_bands", Default: "", Catalogue: true, Origin: OriginCustom, Validation: ValueBetaGrowthBands},
	{Env: "SRO_BETA_GROWTH_BANDS", NomadVar: "beta_growth_bands", Default: "", Catalogue: true,
		Validation: ValueBetaGrowthBands},
	{Env: "SRO_BETA_HUNT_SKILL_FLOOR", NomadVar: "beta_hunt_skill_floor", Default: "0", Catalogue: true, Origin: OriginCustom, Validation: ValueBetaGrowth},
	{Env: "SRO_BETA_SKILL_EXP_RATE", NomadVar: "beta_skill_exp_rate", Default: "1", Catalogue: true,
		Validation: ValueBetaGrowth},
	{Env: "SRO_BETA_DROP_RATE", NomadVar: "beta_drop_rate", Default: "1", Catalogue: true, Validation: ValueBetaGrowth},
	{Env: "SRO_BETA_DROP_MIX", NomadVar: "beta_drop_mix", Default: "off", Catalogue: true, Validation: ValueBetaDropMix},
	{Env: "SRO_SHOP_EXTRA_GOODS", NomadVar: "shop_extra_goods", Default: "on", Catalogue: true},
	// Owner, 2026-10-28 (#1850): Jangan's grocer as "OpenSRO Alchemy -
	// Jangan", the default list's alchemy goods on three tabs and the
	// elixirs off the smith; #4684 (awaiting the owner's approval), a
	// fourth tab of degree 10 stones at the degree 9 prices. On by default
	// (it extends the extra goods); off restores the native name and tabs.
	{Env: "SRO_JANGAN_ALCHEMY_SHOP", NomadVar: "jangan_alchemy_shop", Default: "on", Catalogue: true},
	// Owner, 2026-12-03 (replaces SRO_JANGAN_XL_POTIONS / #2771): X-Large
	// HP/MP potions at every town herbalist that lacks them (Jangan,
	// Donwhang, Constantinople, Samarkand), at Hotan's native price of
	// 900, and the large universal pill at Jangan's. On by default; off
	// restores the native shops. Hotan already stocks the pair and is
	// left alone.
	{Env: "SRO_TOWN_XL_POTIONS", NomadVar: "town_xl_potions", Default: "on", Catalogue: true},
	// Owner, 2026-11-14 (#1609): the stat point recall scroll's level
	// tiers sell by default beside the avatar outfits ("statrecall",
	// commerce/mallextra.go); "on" alone is the avatar-only mall.
	{Env: "SRO_MALL_EXTRA_GOODS", NomadVar: "mall_extra_goods", Default: "on,statrecall"},
	// Owner ask, 2026-11-12 (#3257), finished by #3916: the later
	// mall's categories, HOT shop and goods badges are the v1.696
	// client's own layout, so they stand by default; this switch is
	// the operator opt-out back to the shipped v1.150 catalogue
	// (commerce/mallcategories.go).
	{Env: "SRO_MALL_CATEGORIES", NomadVar: "mall_categories", Default: "on"},
	// Owner, 2026-11-28: the damage and resurrection scrolls leave
	// the Item Mall (port-only, not native; "off" is the shipped mall;
	// commerce/mallp2wscrolls.go). Owned scrolls keep their use.
	{Env: "SRO_MALL_P2W_SCROLLS_OFF", NomadVar: "mall_p2w_scrolls_off", Default: "off"},
	// Wave 1 slice 1: the power and growth goods leave the Item Mall; the
	// wave's settings change turns it on.
	{Env: "SRO_MALL_POWER_ITEMS_OFF", NomadVar: "mall_power_items_off", Default: "off", Origin: OriginCustom},
	// Wave 1 slice 6: bound Gacha Cards for Styria wins and CTF match results.
	{Env: "SRO_GACHA_EARN_SOURCES", NomadVar: "gacha_earn_sources", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Wave 1 slice 7: stones and damage scrolls from champions, uniques and bosses.
	{Env: "SRO_EARN_DROP_ROWS", NomadVar: "earn_drop_rows", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Wave 1 slice 3: those goods sell bound on the Honor Shop (commerce/honorgoods.go).
	{Env: "SRO_HONOR_EARN_GOODS", NomadVar: "honor_earn_goods", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Port-only: hourly Silk buys cosmetic garments.
	{Env: "SRO_COSMETIC_WARDROBE", NomadVar: "cosmetic_wardrobe", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Wave 1 slice 12: the mall balloons are worn without their buff.
	{Env: "SRO_BALLOON_BUFF_OFF", NomadVar: "balloon_buff_off", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Wave 1 slice 5: the skin change cooldown, starter copy and guild line.
	{Env: "SRO_SKIN_CHANGE_RULES", NomadVar: "skin_change_rules", Default: "off", Origin: OriginCustom},
	// Owner, 2026-12-27: a new character starts with 7 days of Premium PLUS.
	{Env: "SRO_STARTER_PREMIUM", NomadVar: "starter_premium", Default: "off", Origin: OriginCustom},
	{Env: "SRO_ALCHEMY_NO_ASSIMILATION", NomadVar: "alchemy_no_assimilation", Default: "on"},
	// A magic stone the item can never take is refused before the roll (#6704).
	{Env: "SRO_ALCHEMY_STONE_CHECK_FIRST", NomadVar: "alchemy_stone_check_first", Default: "off", Origin: OriginCustom},
	// Owner, 2026-10-14: 8 per ambush (was 16), thieves and hunters alike.
	{Env: "SRO_CARAVAN_BANDIT_CAP", NomadVar: "caravan_bandit_cap", Default: "8"},
	// Owner, 2026-10-15: a fixed ambush per caravan star (2/3/4/7/10).
	{Env: "SRO_CARAVAN_STAR_AMBUSH", NomadVar: "caravan_star_ambush", Default: "on"},
	// Suppress native trade caravan ambushes without changing the native
	// timer or tables (port-only, custom; "on" skips the native spawn,
	// unset/'off' is native).
	{Env: "SRO_CARAVAN_AMBUSH_OFF", NomadVar: "caravan_ambush_off", Default: "off", Origin: OriginCustom},
	// Owner, 2026-10-15: thief and hunter monsters move faster (20% then;
	// 30% since #2474, 2026-11-04).
	{Env: "SRO_JOB_MONSTER_SPEED", NomadVar: "job_monster_speed", Default: "on"},
	// Owner, 2026-11-04 (#2474): job monsters attack as soon as they
	// spawn (no spawn hold) and their damage is doubled.
	{Env: "SRO_JOB_MONSTER_AGGRESSION", NomadVar: "job_monster_aggression", Default: "on"},
	// Beta cargo transport factor. The two families never stack.
	{Env: "SRO_JOB_TRANSPORT_SPEED", NomadVar: "job_transport_speed", Default: "1.3"},
	// Owner, 2026-10-18: reversed the 2026-10-15 follow setting; the
	// deployment default stays native ("off").
	{Env: "SRO_TRANSPORT_FOLLOW", NomadVar: "transport_follow", Default: "off"},
	// Owner, 2026-10-24: a following transport keeps the 100 m tether. It
	// acts only with SRO_TRANSPORT_FOLLOW on.
	{Env: "SRO_TRANSPORT_FOLLOW_TETHER", NomadVar: "transport_follow_tether", Default: "on"},
	{Env: "SRO_TRANSPORT_REVIVE_RECOVERY", NomadVar: "transport_revive_recovery", Default: "off", Origin: OriginCustom},
	// Owner, 2026-10-18: reversed the 2026-10-15 testing switch; the
	// deployment default stays native ("off", town gates refuse a transport).
	{Env: "SRO_JOB_GOODS_TELEPORT", NomadVar: "job_goods_teleport", Default: "off"},
	// Port-only, not native (#1982; owner, 2026-10-28: default ON):
	// whispering a dressed player's job alias resolves to them, and the
	// whisper block list also matches a dressed sender's alias. "off"
	// restores the native name-only whisper resolution. The alias/name
	// collision refusals are unconditional and not behind this switch.
	{Env: "SRO_WHISPER_JOB_ALIAS", NomadVar: "whisper_job_alias", Default: "on"},
	// Owner, 2026-10-28 (#1985): a thief's transport also stops at town
	// walls that stand in battlefield regions; "off" is the native region
	// rule alone.
	{Env: "SRO_THIEF_CART_TOWN_AREAS", NomadVar: "thief_cart_town_areas", Default: "on"},
	{Env: "SRO_ELIXIR_DROPS_OFF", NomadVar: "elixir_drops_off", Default: "on", Catalogue: true},
	// Community vote, 2026-10-24: the monster parts drop again, so the
	// deployment default is native ("off"); "on" restores the 2026-10-14
	// beta removal.
	{Env: "SRO_ALCHEMY_MATERIAL_DROPS_OFF", NomadVar: "alchemy_material_drops_off", Default: "off", Catalogue: true},
	// Owner, 2026-11-16 (#general): no drops above degree 9 while the area
	// polls run. The registry default keeps today's drops; the release
	// controls switch it on.
	{Env: "SRO_ABOVE_DEGREE9_DROPS_OFF", NomadVar: "above_degree9_drops_off", Default: "off", Catalogue: true},
	// Owner, 2026-11-30: the drops rule's sibling for shops - no degree
	// 10+ item is sold anywhere while the level cap is 90. Wave 1 runs it
	// off (2026-12-10): degree 10 gear is equippable at level 90.
	{Env: "SRO_ABOVE_DEGREE9_GOODS_OFF", NomadVar: "above_degree9_goods_off", Default: "off", Catalogue: true},
	// Wave 1 slice 4: the Item Mall's stones, runes and instant potions
	// sold for gold, priced in hours of median income ("off" or the hour's
	// gold); the wave's settings change turns it on.
	{Env: "SRO_SHOP_GOLD_SINKS", NomadVar: "shop_gold_sinks", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Port-only, custom: the protector traders swap clothing and jewelry made
	// for another race or sex, for a gold fee that follows the shard's gold
	// (game/gearexchange). The price names any of base, share, min, max,
	// accounts, normal and jewelry; empty is the code's own. "off" is native.
	{Env: "SRO_GEAR_EXCHANGE", NomadVar: "gear_exchange", Default: "off", Origin: OriginCustom},
	{Env: "SRO_GEAR_EXCHANGE_PRICE", NomadVar: "gear_exchange_price", Default: "", Origin: OriginCustom},
	{Env: "SRO_BETA_DROP_CAP", NomadVar: "beta_drop_cap", Default: "0", Catalogue: true, Validation: ValueBetaGrowth},
	// Owner, 2026-10-19: gold falls at 100 times retail (was 250).
	{Env: "SRO_BETA_GOLD_RATE", NomadVar: "beta_gold_rate", Default: "1", Catalogue: true, Validation: ValueBetaGrowth},
	{Env: "SRO_BETA_RARE_RATE", NomadVar: "beta_rare_rate", Default: "1", Catalogue: true, Validation: ValueBetaGrowth},
	{Env: "SRO_BETA_SHOP_ONLY_DEGREE9", NomadVar: "beta_shop_only_degree9", Default: "off", Catalogue: true,
		Validation: ValueSwitch},
	{Env: "SRO_BETA_SEAL_RATES", NomadVar: "beta_seal_rates", Default: "off", Catalogue: true, Validation: ValueSwitch},
	// Owner, 2026-10-14 (narrowed 2026-10-18): degree-9 Sun gear only from
	// unique monsters; superseded 2026-10-20 for drops (Sun drops at the
	// rate below; this gate now defaults off and only an operator's explicit
	// "on" still excludes). The shop half never returned: NPC Sun withholding
	// is permanent and does not read this setting (action/commerce.go).
	{Env: "SRO_SUN_EVENT_ONLY", NomadVar: "sun_event_only", Default: "off", Catalogue: true},
	// Owner, 2026-10-20: the degree-9 Sun drop rate (class mass 30 x rate
	// on levels 76-90). Owner, 2026-10-25 (#1605 P1): the widened class
	// is capped at the Moon class's width, so a Sun expects about twice
	// a Moon's kills; the cap supersedes the eleven-a-week calibration.
	{Env: "SRO_SUN_DROP_RATE", NomadVar: "sun_drop_rate", Default: "2", Catalogue: true},
	// Owner, 2026-10-27 (#1690): seal pity, port-only bad-luck protection
	// for degree-9 Moon and Sun. off (native) | shadow (count and log,
	// never force) | on (force the owed drop). The thresholds and daily
	// cap tune one rule; their defaults are the owner's numbers.
	{Env: "SRO_SEAL_PITY", NomadVar: "seal_pity", Default: "off", Catalogue: true, Origin: OriginCustom},
	{Env: "SRO_SEAL_PITY_THRESHOLDS", NomadVar: "seal_pity_thresholds", Default: "9:moon:1.5,9:sun:1.5", Catalogue: true, Origin: OriginCustom},
	{Env: "SRO_SEAL_PITY_DAILY_CAP", NomadVar: "seal_pity_daily_cap", Default: "1", Catalogue: true, Origin: OriginCustom},
	// Owner, 2026-12-01: the degree-8 Sun class widens to the degree-9
	// class's effective width, so no degree's field Sun is the harder one
	// (progression/suncurve.go); the shipped shard names it explicitly
	// because the rate above defaults on.
	{Env: "SRO_SUN_CURVE_FIX", NomadVar: "sun_curve_fix", Default: "off", Catalogue: true},
	// Owner, 2026-10-20: uniques ignore the level-gap drop admission and
	// always leave their Magic Pop tickets: two, or one from a dungeon boss
	// the shard is not told of (owner, 2026-12-24); "off" is native.
	{Env: "SRO_UNIQUE_GAP_EXEMPT", NomadVar: "unique_gap_exempt", Default: "on", Catalogue: true},
	{Env: "SRO_UNIQUE_POP_TICKET", NomadVar: "unique_pop_ticket", Default: "on", Catalogue: true},
	// Owner, 2026-10-25 (redefined 2026-11-30): every unique's equipment
	// rolls at the level cap's degree (degree 9 at cap 90, 10 at cap 100,
	// 11 at cap 110), whatever the unique's own level; its ordinary pieces
	// take the top strength tier. Opt-in: "off" is native.
	{Env: "SRO_UNIQUE_MAX_LEVEL_LOOT", NomadVar: "unique_max_level_loot", Default: "off", Catalogue: true},
	// Owner, 2026-10-25 (rates 2026-11-30): every unique kill leaves one
	// Seal of Star of the top degree and a Moon one in five; the Sun drops
	// at the unique's own chance. Opt-in: "off" is native.
	{Env: "SRO_UNIQUE_SEAL_DROPS", NomadVar: "unique_seal_drops", Default: "off", Catalogue: true},
	// Owner, 2026-12-17: with seal drops on, a level 93+ unique the Sun
	// table leaves out draws a Seal of Sun at 5%, so degree 10 has a Sun
	// source beyond the nine table uniques. Opt-in: "off" is native.
	{Env: "SRO_UNIQUE_HIGH_LEVEL_SUN", NomadVar: "unique_high_level_sun", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Owner, 2026-12-24: one kill in this many of an ordinary monster of
	// level 91 or more leaves a tradable degree-10 Seal of Sun
	// (progression/fieldsun.go). "off" is native: none does.
	{Env: "SRO_FIELD_SUN_KILLS", NomadVar: "field_sun_kills", Default: "off", Catalogue: true, Origin: OriginCustom},
	// Port-only, not native (owner 2026-12-06): the degree unique loot
	// rolls at in place of the level cap's ("10" at cap 90), and the Moon
	// and Sun percents every unique shares ("moon=10,sun=5") in place of
	// the Moon one kill in five and the per-unique Sun table. Empty keeps
	// both rules above (progression/uniquerules.go).
	{Env: "SRO_UNIQUE_LOOT_DEGREE", NomadVar: "unique_loot_degree", Default: "", Catalogue: true},
	{Env: "SRO_UNIQUE_SEAL_CHANCES", NomadVar: "unique_seal_chances", Default: "", Catalogue: true},
	// Port-only, not native: build-locked STR and INT copies of the field
	// uniques, each admitting only a character whose permanent allocation
	// matches. Off is the native population; "events" loads the copies for
	// events to spawn and leaves the field alone; "pairs" also lets half of
	// the field spawns be the two copies, far apart, in place of the normal
	// unique (simulation/unique_pairs.go); "on" puts them all in the
	// field, where they share the species' spawn points and never stand
	// on one already held (monster/strint_uniques.go).
	{Env: "SRO_STR_INT_UNIQUES", NomadVar: "str_int_uniques", Default: "off", Catalogue: true},
	// Owner, 2026-10-18: respawning unique nests draw over 45-90 minutes
	// instead of the operator backup's 20-36 minute rows. "off" keeps the
	// authored row.
	{Env: "SRO_BETA_UNIQUE_RESPAWN", NomadVar: "beta_unique_respawn", Default: "off", Validation: ValueSwitch},
	// Bug report 2026-12-10 (two Isyutarus alive at once), port-only: the
	// original releases a stuck unique's nest and respawns it while the
	// released unique lives on. When on, a released unique holds its nest
	// until it dies, so only one copy stands (simulation/unique_nest_hold.go).
	// "off" is native.
	{Env: "SRO_UNIQUE_HOLDS_NEST", NomadVar: "unique_holds_nest", Default: "off", Origin: OriginCustom},
	// Owner, 2026-11-07 (#2719): the Ch'in Tomb cave's authored 6-8 second
	// respawn delays keep it feeling empty; when on, respawning cave nests
	// (regions 32770-32775) draw over 1-3 seconds instead. Nests and drops
	// are unchanged. "off" is native.
	{Env: "SRO_JANGAN_CAVE_RESPAWN", NomadVar: "jangan_cave_respawn", Default: "off"},
	// Port-only, not native: the Ch'in Tomb floors' native nests stand in
	// clumps with long walkable gaps between them; when on, 2,959 copies
	// of nearby tomb nests stand in those gaps (monster/jangan_cave_nests.go).
	// The catalogue publishes the nests the shard runs. "off" is native.
	{Env: "SRO_JANGAN_CAVE_EXTRA_NESTS", NomadVar: "jangan_cave_extra_nests", Default: "off", Catalogue: true},
	// Port-only, not native: Alexandria's cap-110 field nests hold one
	// monster each; when on, each holds six and 922 copies stand on its
	// empty ground (monster/alexandria_nests.go). Needs SRO_CAP110_MONSTERS.
	// The catalogue publishes the nests the shard runs. "off" is native.
	{Env: "SRO_ALEXANDRIA_EXTRA_NESTS", NomadVar: "alexandria_extra_nests", Default: "off", Catalogue: true, Requires: "SRO_CAP110_MONSTERS"},
	// Owner, 2026-10-13 (F7): Lucky Powder stacks to 500; 2026-10-14:
	// arrows and bolts stack to 2500. "off" is native. The catalogue
	// publishes the caps the shard runs, so it reads the setting too.
	{Env: "SRO_STACK_SIZES", NomadVar: "stack_sizes", Default: "arrow=2500,bolt=2500,luckypowder=500", Catalogue: true, Source: Built},
	// Owner, 2026-10-17: Qin-Shi Emperor Tomb monsters, skills and walk-in
	// portals (port-only, not native: v1.150 shipped Tomb visual assets
	// before the Legend IV server tables); opened in the shard defaults
	// 2026-10-21 (GH #1013). "off" is native.
	{Env: "SRO_QINSHI_TOMB", NomadVar: "qinshi_tomb", Default: "on", Catalogue: true},
	// Port-only, not native: the Jangan town gate also offers the Qin-Shi
	// Emperor Tomb floors 1-4 (40000 gold, level 70+, the Alexandria
	// rows' terms; floor 4 by corner), shown by the client as one
	// "Ch'in Tomb" row opening the floor list. Needs SRO_QINSHI_TOMB.
	// "off" is native.
	{Env: "SRO_JANGAN_TOMB_TELEPORT", NomadVar: "jangan_tomb_teleport", Default: "off"},
	// Port-only, not native: every Silk Road town gate (Jangan, Donwhang,
	// Hotan, Samarkand, Constantinople) also leads straight to the other
	// four, for the native chain's 5000 gold per gate skipped. "off" is
	// native in code. Owner, 2026-11-21: on in the next release; on is
	// this shard's deployed value.
	{Env: "SRO_CROSS_CITY_TELEPORT", NomadVar: "cross_city_teleport", Default: "on"},
	// The Alexandria city of a build_alexandria_variant.py game root: its
	// regions, gates and NPCs (port-only, not native; internal/game/world/
	// alexandria). "off" is native and hides them from a variant's data;
	// the catalogue's NPC list follows it.
	{Env: "SRO_ALEXANDRIA", NomadVar: "alexandria", Default: "off", Catalogue: true},
	// Port-only, not native: hide Alexandria's degree-11 shop goods
	// (#2842). The original game sold them there, so "off" is native;
	// "on" is for operators who want degree-11 gear from grinding only.
	// The catalogue's shop lists follow it.
	{Env: "SRO_ALEXANDRIA_HIDE_D11_GOODS", NomadVar: "alexandria_hide_d11_goods", Default: "off", Catalogue: true},
	// Port-only, not native: WebTransport as a public endpoint (epic
	// #1451). "off" keeps the loopback/development transport; "on" lets
	// the GameWorld serve WT publicly under its explicit TLS pair and
	// origin list. Server only: clients learn endpoints from the shard
	// catalogue, never from this switch.
	{Env: "SRO_WEBTRANSPORT_PUBLIC", NomadVar: "webtransport_public", Default: "off"},
	// Port-only, not native: large WebTransport records gzip-compressed
	// for the clients that ask (about 3 MB of JSON on a session's first
	// entry otherwise). "off" sends every record raw. Server only: a
	// client always asks, and the record itself says what it is.
	{Env: "SRO_WEBTRANSPORT_COMPRESSION", NomadVar: "webtransport_compression", Default: "off"},
}
