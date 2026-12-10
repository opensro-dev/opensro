/*
===========================================================================

public_rules.go - the "Original vs OpenSRO" list the public API serves (P9)

Every player-facing port-only switch, read through the same function the
game reads it with, so the site shows the shard's live setting, plus the
deliberate deviations that have no switch. Operator-only switches (movement
clip telemetry, data paths, GM commands) are not player-facing and are left
out; public_rules_unlisted.go names each shard setting left out and why, and a test
keeps every setting either here or there.

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"strconv"
	"time"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/dynamicranking"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/macro"
	"opensro.online/server/internal/game/magiccube"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/progression"
	livepresence "opensro.online/server/internal/game/social"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/social/eventbot"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/tombbox"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/uniquehistory"
	"opensro.online/server/internal/game/uniquestatus"
	"opensro.online/server/internal/game/world/alexandria"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/climate"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/transport"
)

// chancePer10000PerPercent turns a chance in 10000 into a percent.
const chancePer10000PerPercent = 100

/*
================
equipSwitchOn

Whether the equipment switch scroll behind one flag is on.
================
*/
func equipSwitchOn(env string) bool {
	for _, scroll := range commerce.EquipSwitchScrolls {
		if scroll.Env == env {
			return commerce.EquipSwitchEnabledFromEnv(scroll)
		}
	}
	return false
}

/*
================
publicRules

Built once at boot from the runtime it describes: the switches are read
from the environment at startup, and the Magic POP entries from the state
ConfigureGacha settled (a flag whose tables were absent serves the v1.150
machine, so the page must say so).
================
*/
func publicRules(items *action.Runtime) publicstats.RulesResponse {
	// The boot refuses a malformed unique tuning, so the zero values here
	// are what a running shard with the settings empty means.
	uniqueLootDegree, uniqueSealChances, _ := progression.UniqueTuningFromEnv()
	silkRate, _ := action.BetaSilkFromEnv()
	silkActiveOnly, _ := action.BetaSilkActiveOnlyFromEnv()
	earnedTradable, _ := action.EarnedSilkTradableFromEnv()
	stackSizes, _ := enterworld.StackSizesFromEnv()
	alchemyRates, _ := alchemy.ReinforceRatesFromEnv()
	alchemyMaxPlus, _ := alchemy.ReinforceMaxPlusFromEnv()
	teamDeathRevive, _ := action.TeamDeathReviveFromEnv()
	noAssimilation, _ := alchemy.NoAssimilationFromEnv()
	banditCap, _ := caravan.BanditCapFromEnv()
	dropMix, _ := progression.BetaDropMixFromEnv()
	growth := progression.BetaGrowthFromEnv()
	betaMastery, _ := progression.BetaMasteryFromEnv()
	betaMasteryNow := "The native race-specific mastery totals apply."
	if betaMastery > 0 {
		betaMasteryNow = fmt.Sprintf("Every character may train masteries up to a total of %d; each mastery's own limits stay.", betaMastery)
	}
	betaMasteryEarly, _ := enterworld.BetaMasteryEarlyFromEnv()
	levelCap, _ := progression.LevelCapFromEnv()
	// The Magic POP page reports what the machine serves, not just the
	// switch: the flag is on while its tables are absent, and the v1.150
	// machine and pool v2 are what ConfigureGacha settled.
	gachaV1696, gachaPoolV2 := items.GachaRuleState()
	pharaohGear, _ := monster.PharaohGearRateFromEnv()
	mobLevelClampOn, _ := monster.MobLevelClampFromEnv()
	fwCooldownMs := temple.EntryCooldownMs()
	fwCooldownNow := "The Dimension Hole's reuse wait and the Forgotten World re-entry wait both last the native five hours (300 minutes)."
	if fwCooldownMs != temple.CooldownMs {
		fwCooldownNow = fmt.Sprintf("The Dimension Hole's reuse wait and the Forgotten World re-entry wait both last %d minutes.", fwCooldownMs/(60*1000))
	}
	alexandriaOn, _ := alexandria.EnabledFromEnv()
	dailyManagersOn, _ := simulation.DailyQuestManagersFromEnv()
	shopGoods, _ := commerce.ExtraGoodsFromEnv()
	janganAlchemyOn, _ := commerce.JanganAlchemyShopActiveFromEnv()
	xlPotionsOn, _ := commerce.TownXLPotionsFromEnv()
	hideAlexandriaD11, _ := commerce.AlexandriaHideD11GoodsFromEnv()
	aboveDegree9GoodsOff, _ := commerce.AboveDegree9GoodsOffFromEnv()
	thiefCartTownAreasOn, _ := townarea.ThiefCartTownAreasFromEnv()
	petPages, _ := companion.PetInventoryPagesFromEnv()
	storagePages, _ := storagePagesFromEnv()
	mallGoods, _ := commerce.MallExtraGoodsFromEnv()
	mallCategoriesOn, _ := commerce.MallCategoriesFromEnv()
	mallP2WScrollsOff, _ := commerce.MallP2WScrollsOffFromEnv()
	rideFactor, rideOn, _ := enterworld.MallRideSpeedFromEnv()
	flagWar, _ := action.FlagWarSettingsFromEnv()
	settings := tunables.Current()
	testKills := settings.Int(tunables.MostWantedTestKills)
	alchemyMaxPlusNow := fmt.Sprintf("The native +%d reinforcement ceiling applies.", alchemy.NativeReinforceCeiling)
	if alchemyMaxPlus > 0 {
		alchemyMaxPlusNow = fmt.Sprintf("Reinforcement stops at +%d.", alchemyMaxPlus)
	}
	magicPopSealNow := magicPopSealRuleNow()
	eventBotNow := "Nobody answers to the name EventBot; no automated chat events run."
	if eventbot.EnabledFromEnv() {
		eventBotNow = "EventBot announces the schedule file's chat events, takes entries and answers by whisper, draws each round's winner and pays the file's item prize (audited, capped per account per day)."
	}
	caravanCfg := caravanai.ConfigFromEnv()
	return publicstats.RulesResponse{
		Rules: []publicstats.Rule{
			{Flag: caravanai.EnvAICaravans, On: caravanCfg.Enabled,
				Native: "These autonomous player-like caravan agents are a port-only addition.",
				Now: fmt.Sprintf("AI traders, hunters and thieves use the three-town highway. Nearby Hunters can escort recruiting Traders for gold, staying close for nearly the whole run, with at most %d paid deliveries per Hunter per UTC day; hiring an AI agent costs %s gold.",
					caravanai.MaxPaidEscortsPerDay, caravanai.GoldText(caravanCfg.HireFeeGold)),
				Why: "Populates the trade roads with optional job encounters."},
			{Flag: progression.EnvMaxLevel, On: levelCap > progression.LevelCap,
				Native: "The character level cap is 90.",
				Now:    fmt.Sprintf("The character level cap is %d, using the installed v1.150 experience curve.", levelCap),
				Why:    "Optional progression past the native cap."},
			{Flag: monster.EnvCap110Monsters, On: monster.Cap110Enabled(),
				Native: "The v1.150 monster population and equipment drop catalog.",
				Now:    "Alexandria field monsters at levels 100-110 and database equipment drops through level 110.",
				Why:    "An outdoor leveling route for the optional cap-110 expansion."},
			{Flag: monster.EnvCap110Level100, On: monster.Cap110Level100Enabled(),
				Native: "The expansion field population stands or falls as one switch.",
				Now:    "Alexandria's level-100 field monsters are admitted for hunting; levels 101-110 follow the population switch.",
				Why:    "Levels 95-99 gain a hunting ground at the level-100 monsters ahead of the full expansion."},
			{Flag: enterworld.EnvCap110SetBonuses, On: enterworld.SetBonusesEnabled(),
				Native: "The v1.150 client has no degree-10/11 equipment sets; a worn piece grants its own stats only.",
				Now:    "Wearing 2, 4 or 6 pieces of one degree-11 set activates that tier - the highest met replaces the lower - reinforcing each worn piece and raising abnormal resistance.",
				Why:    "Completes the optional cap-110 expansion's equipment sets."},
			{Flag: monster.EnvPharaohTomb, On: monster.PharaohTombEnabled(),
				Native: "There is no Pharaoh Tomb.",
				Now:    "The Pharaoh Tombs open from Kings Valley, each a shared area of level 100-110 monsters and bosses.",
				Why:    "Endgame hunting for the optional cap-110 expansion."},
			{Flag: pharaohtemple.EnvPharaohTemple, On: pharaohtemple.Enabled(),
				Native: "There is no Pharaoh Temple.",
				Now:    "The Pharaoh Temple opens in the Storm and Cloud Desert: two desert gates (one for the merchant and hunter jobs, one for the thief job) lead to the Temple and its six sanctums, for characters of level 105 and over.",
				Why:    "Endgame dungeon for the optional cap-110 expansion."},
			{Flag: monster.EnvCap110Temple, On: monster.TempleEnabled(),
				Native: "There is no Forgotten World.",
				Now:    "Forgotten World's instanced worlds (Togui Village, Flame Mountain and the Shipwreck) and their monsters are loaded on the server, and the talismans register into the Collection Book. They have no entrance unless the Forgotten World entry rule is also on.",
				Why:    "Instanced group hunting for the optional cap-110 expansion."},
			{Flag: monster.EnvForgottenWorldEntry, On: monster.ForgottenWorldEntryEnabled(),
				Native: "There is no way into Forgotten World.",
				Now:    "Killing monsters can raise a Dimension Pillar; its summons drop Dimension Holes. A Hole used anywhere outside an instance world opens a gate to Togui Village, Flame Mountain or the Shipwreck that only its user can enter, within the world's level band and the re-entry limit below. Inside, clearing each hive's monsters activates the next nests, opens the area's gates and posts the v1.188 trigger notices.",
				Why:    "Ports the v1.188 entry chain for the optional Forgotten World."},
			{Flag: temple.EnvShipwreckFrom90, On: temple.ShipwreckFrom90Enabled(),
				Native: "The Shipwreck's lower worlds and their Dimension Holes admit characters of level 91 to 100.",
				Now:    "The Shipwreck's lower worlds and their Dimension Holes admit characters of level 90 to 100. Every other Forgotten World band keeps its levels.",
				Why:    "At the level-90 cap a character can raise the Shipwreck's pillar and win its Holes, but could never use them (owner 2026-12-04)."},
			{Flag: temple.EnvCooldownMinutes, On: fwCooldownMs != temple.CooldownMs,
				Native: "A Dimension Hole cannot be used again for five hours (300 minutes), and the same five hours keep a player out of a Forgotten World they just entered.",
				Now:    fwCooldownNow,
				Why:    "Owner request (2026-12-04): on a small shard one death or a short run ended a player's evening."},
			{Flag: monster.EnvSkytemple, On: monster.SkytempleEnabled(),
				Native: "There is no Sky Temple.",
				Now:    "The Sky Temple's four fields open above Jangan's Jupiter Temple, hunting grounds of monsters at levels 131 to 178.",
				Why:    "Higher hunting grounds for the optional expansion's upper levels."},
			{Flag: monster.EnvJanganCaveExtraNests, On: monster.JanganCaveExtraNestsEnabled(),
				Native: "The Jangan cave's monsters stand in camps with long empty corridors and halls between them.",
				Now:    "About 3,000 more groups of the same monsters stand in those gaps, so the floors fill evenly.",
				Why:    "Players walked a long way between camps. Off by default; the original camps alone are the native setting."},
			{Flag: monster.EnvAlexandriaExtraNests, On: monster.AlexandriaExtraNestsEnabled(),
				Native: "Alexandria's field monsters stand alone, one per spot, with long empty ground between them.",
				Now:    "Each spot holds six monsters, and about 900 more spots stand on the empty ground.",
				Why:    "Parties found too little to hunt in Alexandria. Off by default; the original field alone is the native setting."},
			{Flag: monster.EnvRoc, On: monster.RocEnabled(),
				Native: "There is no Roc chain: the village chief offers none of its quests and no quest monster stands on the Roc mountain.",
				Now:    "The village chief offers the Roc chain's first quest, and its feather masks and rock golem clones stand on the Roc mountain.",
				Why:    "The way to the Roc, the later clients' Roc mountain boss, opens one step at a time."},
			{Flag: monster.EnvArabia, On: monster.ArabiaEnabled(),
				Native: "There is no Arabia.",
				Now:    "The Arabia continent opens east of Jangan: Baghdad town, its three fields and Petra, hunting grounds of monsters at levels 120 to 130.",
				Why:    "Higher hunting grounds for the optional expansion's upper levels."},
			{Flag: monster.EnvBaghdadDungeon, On: monster.BaghdadDungeonEnabled(),
				Native: "There is no Baghdad dungeon.",
				Now:    "The Baghdad dungeon opens from the city's own portals: a shared dungeon of monsters at levels 120 to 130 beneath Baghdad.",
				Why:    "The dungeon half of the Arabia expansion, opened apart from the continent."},
			{Flag: monster.EnvConstantinople, On: monster.ConstantinopleEnabled(),
				Native: "Constantinople has no fortress; Jangan's is the only fortress war.",
				Now:    "The Constantinople fortress stands west of the city with its gates, towers and fort stone, and joins the fortress war beside Jangan's.",
				Why:    "The second fortress of the later client, for guilds that outgrow one war."},
			{Flag: monster.EnvHotanFortress, On: monster.HotanFortressEnabled(),
				Native: "Hotan's fortress holds no fortress war.",
				Now:    "The Hotan fortress joins the fortress war with its fort stone, gates and towers, and its official stands at the fortress.",
				Why:    "A fortress the later client fights over, for guilds in the west."},
			{Flag: monster.EnvBanditFortress, On: monster.BanditFortressEnabled(),
				Native: "The Bandit fortress by Jangan holds no fortress war.",
				Now:    "The Bandit fortress joins the fortress war with its fort stone, gate and towers.",
				Why:    "The later client's fortress beside Jangan, run once the shard has guilds enough to fill it."},
			{Flag: fortress.EnvFortIntroduction, On: fortress.IntroductionEnabled(),
				Native: "A fortress shows no introduction text.",
				Now:    "The guild holding a fortress can write an introduction of up to 120 letters at its fortress manager (Experimental: Fortress introduction); its master writes it, its members read it, and a fortress war's end clears it.",
				Why:    "The later server's fortress introduction (#5341), for guilds that hold a fortress and want to say who they are."},
			{Flag: monster.EnvJanganFortress, On: !monster.JanganFortressEnabled(),
				Native: "Jangan's fortress holds a fortress war every week.",
				Now:    "Jangan's fortress holds no fortress war: its list row, applications and siege world are closed.",
				Why:    "A shard too small to fill the war; its holder and treasury are kept for when it opens again."},
			{Flag: monster.EnvCap110Qinshi, On: monster.QinshiEnabled(),
				Native: "The Qin-Shi Emperor Tomb holds its v1.150 monsters.",
				Now:    "The tomb's upper floors also hold the later database's level 81-110 monsters.",
				Why:    "Levels 91-99 gain a hunting ground in the optional cap-110 expansion."},
			{Flag: monster.EnvJupiter, On: monster.JupiterEnabled(),
				Native: "There is no Jupiter field.",
				Now:    "The Jupiter field stands open: a shared area of level 111-120 monsters.",
				Why:    "High-level hunting from a later client, imported as optional content."},
			{Flag: monster.EnvJupiterTemple, On: monster.JupiterTempleEnabled(),
				Native: "There are no Mirror Dimension temples.",
				Now:    "The two Mirror Dimension temple sets stand beside the Jupiter field, each a shared area of level 111-120 monsters.",
				Why:    "High-level hunting from a later client, imported as optional content."},
			{Flag: monster.EnvMuhan, On: monster.MuhanEnabled(),
				Native: "There is no Muhan, the Battlefield of Infinity.",
				Now:    "Muhan, the Battlefield of Infinity, stands open: eight arenas (solo and party, for levels 75, 85, 95 and 105) each run twenty waves of monsters.",
				Why:    "Wave-defence hunting from a later client, imported as optional content."},
			{Flag: battlearena.Env, On: battlearena.Enabled(),
				Native: "There is no Battle Arena.",
				Now:    "The Battle Arena takes applications at the arena manager: random, party and guild matches on the later client's Score and Capture the Flag arenas, paid in arena coins the arena exchanger trades for goods.",
				Why:    "Player-versus-player matches from a later client, imported as optional content."},
			{Flag: monster.EnvHunting2, On: monster.Hunting2Enabled(),
				Native: "There is no second hunting ground set.",
				Now:    "The second hunting grounds stand open: a shared area of level 49-140 monsters.",
				Why:    "More hunting ground from a later client, imported as optional content."},
			{Flag: monster.EnvExportWorld, On: monster.ExportWorldEnabled(),
				Native: "The world is the v1.150 map and the lands the port has imported.",
				Now:    "Lands from the pinned content archive join the world, one imported area at a time.",
				Why:    "Areas from a later client, imported as optional content."},
			{Flag: monster.EnvPharaohGearRate, On: pharaohGear > 1,
				Native: "A Pharaoh Tomb elite or unique rolls its equipment at the original rate.",
				Now:    fmt.Sprintf("A Pharaoh Tomb elite or unique rolls its equipment %d times as often.", pharaohGear),
				Why:    "The tomb's gear is rare by design; testers need to see it."},
			{Flag: alexandria.EnvAlexandria, On: alexandriaOn,
				Native: "The world is the v1.150 map; Alexandria is not part of it.",
				Now:    "The Alexandria city is open, with its gates, ferry and townspeople.",
				Why:    "Optional Alexandria expansion, imported from a later client."},
			{Flag: commerce.EnvAlexandriaHideD11Goods, On: hideAlexandriaD11,
				Native: "Alexandria's smith, armourer and accessory shops sell degree-11 gear and alchemy, as the original game's shops did.",
				Now:    "Degree-11 goods are hidden from Alexandria's shops; degree-11 gear comes from monster drops only.",
				Why:    "An operator choice for shards that want degree-11 gear earned by grinding, not bought."},
			{Flag: companion.EnvAttackPetExpansion, On: companion.AttackPetExpansionEnabled(),
				Native: "Growth pets use their original skills and stats.",
				Now:    "Bear, wolf, penguin and crow have two active and three passive skill rows. Monster equipment drops can also yield same-degree pet gear with up to six bonuses; the database controls its relative drop chance.",
				Why:    "Owner-approved attack-pet expansion; competitive and instanced worlds keep original stats."},
			{Flag: action.EnvFellowRiding, On: action.FellowRidingFromEnv(),
				Native: "A Fellow pet fights at your side; nobody rides one.",
				Now:    "A summoned Fellow can be ridden: it presents its saddle model and carries its rider at its own run speed, like a transport.",
				Why:    "The later client's Fellow riding (v1.696), admitted behind this switch; the original behaviour returns with one setting."},
			{Flag: alchemy.EnvAlchemyBox, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvAlchemyBox)),
				Native: "Alchemy works in the classic window, and degree-12 equipment cannot be dismantled for its advanced materials.",
				Now:    "Alchemy opens in the tabbed Alchemy box (Manufacture, Strengthening, Disjoint, Dismantle); degree-12 equipment dismantles with an Advanced Destroyer Rondo.",
				Why:    "The later client's Alchemy box (v1.696), admitted behind this switch; the original behaviour returns with one setting."},
			{Flag: simulation.EnvDailyQuestManagers, On: dailyManagersOn, Native: "No town has a Daily Quest Manager.", Now: "Wei Yan (Jangan), Bai Man (Donwhang), Dasra (Hotan), Asshur (Constantinople) and Senlaf (Samarkand) stand in town and greet you; their daily quests are not offered yet.", Why: "The later client's Daily Quest Managers (v1.696), admitted behind this switch; the original town returns with one setting."},
			{Flag: EnvStoragePages, On: storagePages.Personal > 0,
				Native: "A storage keeper's warehouse holds 5 pages (150 slots).",
				Now:    storagePagesNow("The warehouse", storagePages.Personal),
				Why:    "Requested by players and approved by the owner: more storage without an expansion item."},
			{Flag: EnvGuildStoragePages, On: storagePages.Guild > 0,
				Native: "Guild storage opens at guild level 2 with 1 page and grows one page a level to 4 pages at level 5.",
				Now:    guildStoragePagesNow(storagePages),
				Why:    "Requested by players and approved by the owner: guild storage that keeps up with the larger warehouse."},
			{Flag: companion.EnvGrabPetInventoryPages, On: petPages.Grab > 0,
				Native: "A grab pet's bag holds 28 slots.",
				Now:    petInventoryPagesNow("grab pet", petPages.Grab),
				Why:    "Owner-requested convenience: more grab pet storage without a per-pet upgrade item."},
			{Flag: companion.EnvTransportPetInventoryPages, On: petPages.Transport > 0,
				Native: "A transport's cargo bag holds its authored size.",
				Now:    petInventoryPagesNow("transport", petPages.Transport),
				Why:    "Owner-requested convenience: more transport cargo without a per-pet upgrade item."},
			{Flag: progression.EnvBetaGrowth, On: progression.BetaGrowthFromEnv().Enabled,
				Native: "Retail experience, skill point and drop rates.",
				Now:    "Raised beta rates for experience, skill points and drops.",
				Why:    "A beta lasts weeks, not years; testers need to reach the content."},
			{Flag: progression.EnvBetaGrowthBands, On: growth.Enabled && growth.Bands.Count > 0,
				Native: "Every level earns experience and skill points at the retail rate.",
				Now:    growth.Bands.Describe(),
				Why:    "Fast early levels, then a steadier climb through the cap-110 levels."},
			{Flag: progression.EnvBetaDropMix, On: progression.BetaGrowthFromEnv().Enabled && dropMix != nil,
				Native: "Every kind of item drops at the retail rate.",
				Now:    "Each item kind has its own beta drop rate; by default equipment keeps the raised rate while potions, pills, scrolls, arrows and alchemy materials drop at the retail rate.",
				Why:    "So raised drops bring gear rather than a floor of potions."},
			{Flag: progression.EnvBetaSkillExpRate, On: growth.Enabled,
				Native: "Skill experience comes at the retail rate.",
				Now:    fmt.Sprintf("Skill experience comes %d times as fast.", growth.SkillExpRate),
				Why:    "Testers can train skills without long grinding."},
			{Flag: progression.EnvBetaDropRate, On: growth.Enabled,
				Native: "A kill rolls each of its drops once.",
				Now: fmt.Sprintf("A kill rolls each of its drops %d times, except a Forgotten World treasure box's or boss's talismans: they roll once, at %d times the retail chance.",
					growth.DropRate, progression.BetaTalismanFactor),
				Why: "So plus upgrades and alchemy can be tried without long farming."},
			{Flag: progression.EnvBetaDropCap, On: growth.Enabled && growth.DropCap > 0,
				Native: "A monster drops as many items as its rolls give, within its own capacity.",
				Now:    fmt.Sprintf("A kill drops at most %d ordinary items.", growth.DropCap),
				Why:    "The raised rate shows as better finds rather than a carpet of potions."},
			{Flag: progression.EnvBetaGoldRate, On: growth.Enabled,
				Native: "Gold heaps hold the retail amount.",
				Now:    fmt.Sprintf("Each gold heap holds %d times the retail amount.", growth.GoldRate),
				Why:    "Testers can afford the shop goods the beta sells for gold."},
			{Flag: progression.EnvBetaRareRate, On: growth.Enabled,
				Native: "Rare (Seal) equipment drops at the retail chance.",
				Now:    fmt.Sprintf("Rare (Seal) equipment drops %d times as often.", growth.RareRate),
				Why:    "Beta balance, so testers can try seal gear."},
			{Flag: progression.EnvBetaMastery, On: betaMastery > 0,
				Native: "The total of all mastery levels is capped at 300 for Chinese characters and at twice the level, up to 240, for Europeans.",
				Now:    betaMasteryNow,
				Why:    "Testers can try every mastery tree on one character."},
			{Flag: enterworld.EnvBetaMasteryEarly, On: betaMasteryEarly && betaMastery == 0,
				Native: "The total of all mastery levels is capped at 300 for Chinese characters and at twice the level, up to 240, for Europeans.",
				Now: fmt.Sprintf("Characters created before %s keep the beta's total of %d; characters created since use the native totals.",
					enterworld.EarlyBetaCutoff.Format("2 January 2006"), enterworld.EarlyBetaMasteryCap),
				Why: "The closed beta's testers trained past the native totals; they keep training, and new characters start native."},
			{Flag: progression.EnvBetaSealRates, On: progression.BetaSealRatesFromEnv().Enabled(),
				Native: "Each Seal of Star, Moon and Sun drops at the rare rate, and degree-9 Star and Moon only from monsters of level 76 to 85.",
				Now:    "Seals of degrees 1 to 8 drop three times as often; at degree 9 Star drops three times and Moon twice as often, Sun as before, and Star and Moon also from monsters of level 86 to 94.",
				Why:    "Beta balance, so testers can try seal gear."},
			{Flag: progression.EnvSunEventOnly, On: progression.SunEventOnlyFromEnv().Enabled(),
				Native: "Degree-9 Seal of Sun gear drops from monsters, and the honor shop lists it.",
				Now:    "Degree-9 Seal of Sun gear drops only from unique monsters; Sun gear you already own is kept, and every other drop keeps its chance. No shop sells it either way.",
				Why:    "Requested for the beta, to keep the top seal rare; the original returns with one setting."},
			{Flag: progression.EnvSunDropRate, On: progression.SunRateFromEnv().Active(),
				Native: "Degree-9 Seal of Sun gear almost never drops from monsters.",
				Now:    fmt.Sprintf("It drops from monsters of level 76 to 90 at up to %d times its original chance, but never wider than the Moon class, so a Sun stays about twice as rare as a Moon.", progression.SunRateFromEnv().MassMultiplier()),
				Why:    "Owner-approved for the beta so the top seal enters the economy from hunting; shops never sell it, and the original chance returns with one setting."},
			sealPityPublicRule(),
			{Flag: progression.EnvWinterSummonBalance, On: progression.WinterSummonBalanceFromEnv().On,
				Native: "Each Snow Slave hunt completed summons 40 White Knights, one per point from level 20 to 100, standing until the event ends and piling on points still held; each loots as a full unique.",
				Now:    "Knights land on the 20 points of levels 60 to 100, never on a point whose last knight or Princess still stands, and stay an hour (a Princess two). A White Knight loots as a champion with one more pass, drops one or two snow flakes, and pays a unique's special items on one kill in ten; a Princess keeps a unique's loot, its special items on one kill in two. The hunt's goal counts at least 20 players, or the day's average if more.",
				Why:    "Owner-approved balance for a shard of about 30 players: the knights were the cheapest SoX on the map, and a restart made the next wave cheap; the original rows return with one setting."},
			{Flag: progression.EnvSunCurveFix, On: progression.SunCurveFixFromEnv(),
				Native: "Degree-8 Seal of Sun gear is rarer than degree-9: a level-71 monster's Sun expects more kills than a level-88 one's.",
				Now:    "The degree-8 Sun class is widened to the degree-9 class's effective width, so a field Sun expects the same kills at either degree.",
				Why:    "Owner-approved so no degree's Sun is harder than the top degree's; the original rows return with one setting."},
			{Flag: progression.EnvUniqueGapExempt, On: progression.UniqueRulesFromEnv().GapExempt,
				Native: "A monster's drops thin out once you are more than six levels above it and stop entirely far above it, uniques included.",
				Now:    "A unique's drops ignore the level gap: a level-90 hunter loots Tiger Girl as fully as a level-20 one.",
				Why:    "Owner-approved for the beta, so capped hunters can still hunt the low-level uniques; the original returns with one setting."},
			{Flag: progression.EnvUniquePopTicket, On: progression.UniqueRulesFromEnv().PopTicket,
				Native: "A unique's assigned rewards are rolled per kill, and the level-gap rule can refuse every one of them.",
				Now:    "Every unique kill leaves exactly two Magic Pop tickets.",
				Why:    "Owner-approved for the beta, so every unique kill pays its ticket; the original returns with one setting."},
			{Flag: progression.EnvUniqueMaxLevelLoot, On: progression.UniqueRulesFromEnv().MaxLevelLoot,
				Native: "A unique's equipment is rolled from the table of the unique's own level.",
				Now:    "Every unique's equipment rolls at the level cap's degree: degree 9 at cap 90, 10 at cap 100, 11 at cap 110, whatever the unique's own level, and its ordinary pieces take the top strength tier.",
				Why:    "Opt-in beta tuning, so every unique pays the cap's table; off keeps the native equipment table for every unique."},
			{Flag: loot.EnvHighLevelSeals, On: loot.HighLevelSealsEnabled(),
				Native: "Monsters above level 94 never drop sealed (SoX) equipment: no rare row exists past level 94.",
				Now: "Monsters of level 91-94 drop their degree-10 Seal of Moon beside the Seal of Star, and monsters of level 95-110 can drop the Seal of Star and Moon of the degree their level drops, " +
					"at the level-94 rate (about 0.27% of equipment drops). A Seal of Sun stays a unique and alchemy reward.",
				Why: "Opt-in tuning so the endgame field has a seal roll; off keeps the native table."},
			{Flag: progression.EnvUniqueSealDrops, On: progression.UniqueRulesFromEnv().SealDrops,
				Native: "A unique drops sealed (SoX) equipment only from its ordinary rare roll, without a guaranteed seal reward.",
				Now:    "Every unique kill leaves one Seal of Star of the top degree and a Seal of Moon on a kill in five. A Seal of Sun drops at the unique's own chance: Tiger Girl and Cerberus 1%, Captain Ivy and Uruchi 5%, Isyutaru 8%, Lord Yarkan 10%, Demon Shaitan 15%, the White Viper 50% and the Black Viper 25% (STR and INT copies alike); other uniques guarantee no Sun.",
				Why:    "Opt-in beta tuning to reward competition for uniques; off keeps ordinary rare rolls without a guaranteed seal reward."},
			{Flag: progression.EnvUniqueLootDegree, On: uniqueLootDegree > 0,
				Native: "A unique's equipment is rolled from the table of the unique's own level.",
				Now:    fmt.Sprintf("Every unique's equipment and guaranteed seals roll at degree %d, whatever the level cap.", uniqueLootDegree),
				Why:    "Owner-chosen for this release (2026-12-06); the cap's degree returns with one setting."},
			{Flag: progression.EnvUniqueSealChances, On: uniqueSealChances.Named,
				Native: "A unique drops sealed (SoX) equipment only from its ordinary rare roll, without a guaranteed seal reward.",
				Now:    fmt.Sprintf("Every unique kill leaves a Seal of Moon at %d%% and a Seal of Sun at %d%%, the same for every unique; these replace the Moon and Sun chances above.", uniqueSealChances.Moon, uniqueSealChances.Sun),
				Why:    "Owner-chosen for this release (2026-12-06); the shipped chances return with one setting."},
			{Flag: monster.EnvStrIntUniques, On: monster.StrIntUniquesEnabled(),
				Native: "Each field unique spawns once per species: one Tiger Girl, one Cerberus, one Uruchi, and so on.",
				Now:    "Tiger Girl, Cerberus, Captain Ivy, Uruchi, Isyutaru, Lord Yarkan and Main Shaitan also have an STR copy and an INT copy on the species' own spawn points, so all three can be up at once on their usual timers and loot, though never two of them on the same spot. A strictly physical character can damage the STR copy only; everyone else, balanced characters included, can damage the INT copy only.",
				Why:    "Port-only: the original has no such split, so a physical and a magical party can each hunt the same species here; the single spawn returns with one setting."},
			{Flag: progression.EnvBetaShopOnlyDegree9, On: progression.BetaShopOnlyDegree9FromEnv().Enabled(),
				Native: "Monsters drop magic stones and attribute stones of every degree; Lucky Powder never drops.",
				Now:    "Degree-9 magic stones and attribute stones no longer drop; Jangan's smith and grocer sell them, and every town's grocer sells degree-9 Lucky Powder.",
				Why:    "Beta balance: the top alchemy degree is bought with gold."},
			{Flag: progression.EnvElixirDropsOff, On: progression.ElixirDropsFromEnv().Off(),
				Native: "Monsters drop elixirs.",
				Now:    "Elixirs no longer drop; the Jangan blacksmith sells them for 1,000,000 gold.",
				Why:    "Beta balance: gold buys enhancement, so elixirs keep a steady price."},
			{Flag: progression.EnvAlchemyMaterialDropsOff, On: progression.MaterialDropsFromEnv().Off(),
				Native: "Monsters drop alchemy materials (claws, hides and other monster parts).",
				Now:    "Alchemy materials no longer drop.",
				Why:    "A community vote brought the parts back, so they drop as in the original; this only applies if the removal is switched back on."},
			{Flag: progression.EnvAboveDegree9DropsOff, On: progression.AboveDegree9DropsFromEnv().Off(),
				Native: "Monsters drop items of every degree their level allows, degree 10 and 11 included in the new areas.",
				Now:    "No monster drops an item above degree 9: equipment, elixirs, Lucky Powder, stones, tablets or elements. Every degree-9-and-below drop keeps its chance, and items already owned are kept.",
				Why:    "The level cap stays 90 while community polls decide what the new areas drop; this keeps new degree-10 gear out of the economy until they close."},
			{Flag: commerce.EnvAboveDegree9GoodsOff, On: aboveDegree9GoodsOff,
				Native: "The port's later-client stock sells degree 10 stones and degree 10-11 Lucky Powder in the shops, and degree 10-11 Astral and Immortal stones in the Item Mall.",
				Now:    "No shop and no Item Mall sells an item above degree 9: Jangan's 10th-degree tab is gone, and degree 9 is the strongest stone or powder on any shelf. Items already owned are kept.",
				Why:    "The level cap stays 90, so degree 10+ items stay out of the economy from every source, shops included; the switch brings the stock back when the cap rises."},
			{Flag: nasrun.Env, On: nasrun.Enabled(os.Getenv(nasrun.Env)), Native: "Avatar storage holds four avatars: hat, dress, attachment and flag.", Now: "A fifth avatar socket holds a Devil's Spirit. The Item Mall lists Spirits and extension gear, and with SRO_MALL_CATEGORIES on also the authored Sabakun's Jewel offer, unless SRO_NASRUN_UNIQUE_DROPS reserves the Spirits and the jewel for uniques.", Why: "Optional port-only step toward the later Devil's Spirit (#3456)."},
			{Flag: nasrun.UniqueDropsEnv, On: nasrun.UniqueDropsEnabled(os.Getenv),
				Native: "The later Item Mall sells Devil's Spirits; uniques award no Spirit tokens or lucky drops.",
				Now:    "Unique kills award Spirit tokens and lucky drops; honor shops sell token goods, and the mall keeps only extension gear on its Nasrun Others shelf.",
				Why:    "Owner decision (#4360): the Devil's Spirit and Sabakun's Jewel come from uniques and their tokens, not the mall."},
			{Flag: tombbox.Env, On: tombbox.Enabled(os.Getenv(tombbox.Env)), Native: "The Ch'in Tomb's second floor holds no treasure box, and no monster drops the boxes' keys.", Now: "Four treasure boxes stand on the tomb's second floor. Tomb monsters can drop their keys, and a key opens its box for gold, potions, a recipe, a top-degree item, damage or guards.", Why: "The v1.150 client defines the boxes, keys and talk; the later client removed the boxes (#4810)."},
			{Flag: magiccube.Env, On: magiccube.Enabled(os.Getenv(magiccube.Env)), Native: "The game has no Magic Cube: elixirs stay in the bag.", Now: "The Item Mall sells sixteen Magic Cubes that hold matching elixirs (weapon, armor, accessory or shield); a cube refuses sale or consignment while it holds any, and dropping, trading or stalling one keeps its elixirs with it.", Why: "Optional port-only step toward the later Magic Cube (#3906)."},
			{Flag: macro.Env, On: macro.Enabled(os.Getenv), Native: "The game has no macro window: only the v1.150 auto-potion.", Now: "The server keeps each character's SRO Macro settings (auto-potion, auto-skill and auto-hunt) and their on/off states, and returns them at every login.", Why: "Optional port-only step toward the later official SRO Macro (#3907)."},
			{Flag: sookarena.Env, On: sookarena.Enabled(os.Getenv(sookarena.Env)), Native: "Event So-ok offers no solo survival arena.", Now: "Three private survival entries per account per UTC day, shared by its characters, five stages, fivefold EXP/SP and checkpoint reward chests.", Why: "Optional port-only survival event."},
			{Flag: progression.EnvHalloweenEvent, On: progression.HalloweenEventFromEnv().ActiveAt(time.Now()),
				Native: "No Halloween event runs: monsters drop no jewelry boxes and So-ok offers no gift exchange.",
				Now:    "During the event window, monsters drop jewelry boxes and So-ok exchanges each box for a random gift or sixty boxes for an event helmet; boxes left when the window ends are removed at the next world entry.",
				Why:    "The original Halloween Day event, rebuilt for its seasonal window."},
			christmasRule(time.Now()),
			{Flag: climate.Env, On: climate.Enabled(os.Getenv(climate.Env)),
				Native: "Every region follows its climate: spells of rain and, in the cold lands, snow come and go, and each change of weather fades in over about half a minute.",
				Now:    "As native while on (the default). Off, the server sends no weather and the sky stays clear.",
				Why:    "The original server's weather cycle, from its climate tables; the switch lets a shard turn it off."},
			{Flag: progression.EnvHalloweenHelmetSeal, On: progression.HalloweenHelmetSealFromEnv().Enabled(),
				Native: "The event helmets trade like any other item.",
				Now:    "The eight event helmets cannot be traded, stalled, stored, given to a pet or dropped: they stay with the character that earned them. A helmet may still be sold to an NPC merchant, which destroys it; the sale never puts it on the buyback bench, so no other player can take it.",
				Why:    "A helmet the event paid was never meant to reach another player."},
			{Flag: action.EnvBetaSilk, On: silkRate > 0,
				Native: "Silk is bought for the account.",
				Now:    "Every full hour in the world earns silk, up to a cap.",
				Why:    "Lets testers try the Item Mall; beta silk never reaches the launch shard."},
			{Flag: action.EnvBetaSilkActiveOnly, On: silkRate > 0 && silkActiveOnly,
				Native: "Silk is bought for the account.",
				Now:    "The hourly silk counts only while you play: each action keeps it going for ten minutes.",
				Why:    "A character left idle in town earned as much as one playing."},
			{Flag: action.EnvEarnedSilkTradable, On: earnedTradable,
				Native: "Item Mall purchases are bound to the account.",
				Now:    "Silk you earn by playing is its own balance, spent first: an item it pays for whole can be traded. Anything the starter, a grant or a referral paid for stays bound. The mall shows both balances and says which way a buy lands before you confirm.",
				Why:    "Retail binds mall items because its silk is bought with money; ours is earned by playing, so earned silk buys tradable goods. Granted silk cannot be farmed into tradable items."},
			{Flag: enterworld.EnvBetaStarterKit, On: enterworld.BetaStarterKitEnabled(),
				Native: "Characters start with the retail creation items only.",
				Now:    "Every character also holds a return scroll and a speed scroll that are never used up.",
				Why:    "Testers spend their time on the systems under test, not on walking."},
			{Flag: companion.EnvPetPacing, On: companion.PoliciesFromEnv().Pacing,
				Native: "Grab and growth pets run at their full projected speed.",
				Now:    "Grab and growth pets run at four fifths of it.",
				Why:    "Owner-approved beta pacing for pets."},
			{Flag: chat.EnvChatItemLinks, On: chat.ItemLinksFromEnv(),
				Native: "Chat lines are text only.",
				Now:    "Alt+click an item while typing to link it in the line; readers hover the link for the item's tooltip.",
				Why:    "Owner decision 2026-11-07: players show items in chat."},
			{Flag: action.EnvStorageAutoStack, On: action.StorageAutoStackFromEnv(),
				Native: "A quick move into or out of storage takes the first empty slot.",
				Now:    "A quick move lands on a matching stack with room first.",
				Why:    "Owner decision: storage fills less with split stacks."},
			{Flag: store.EnvQuickCharacterDelete, On: store.QuickCharacterDeleteFromEnv(),
				Native: "A deleted character can be restored for seven days before it is gone.",
				Now:    "A deleted character can be restored for one day before it is gone; the character select screen counts down that day.",
				Why:    "Owner decision 2026-11-27: seven days held names and slots too long."},
			{Flag: enterworld.EnvInventoryPages, On: enterworld.InventoryPagesFromEnv(),
				Native: "A new character carries one page of 32 bag slots, and the six expansion quests add 16 more.",
				Now:    "A new character carries two and a half pages (80 bag slots), and the expansion quests still add their 16, reaching the full three pages. Turning the rule off is native only for what new characters start with: a character already raised keeps its larger bag and every item in it.",
				Why:    "Owner decision 2026-11-07 (#2769): players found the expansion quests not worth half a page."},
			{Flag: action.EnvRaisedGoldCaps, On: action.RaisedGoldCapsFromEnv() || action.StorageGoldDepositLimitFromEnv() != action.NativeStorageGoldDepositLimit,
				Native: "A stall offer asks at most 1,000,000,000 gold, and one warehouse gold deposit moves at most 100,000,000.",
				Now: fmt.Sprintf("A stall offer asks at most %s gold, and one warehouse gold deposit moves at most %s.",
					groupedGold(int64(action.StallPriceLimitFromEnv())), groupedGold(int64(action.StorageGoldDepositLimitFromEnv()))),
				Why: "Large trades and shared warehouse funds needed more room than the original's caps allowed; the original caps return with one setting."},
			{Flag: action.EnvWideTradeGold, On: action.WideTradeGoldFromEnv(),
				Native: "One trade window carries at most 4,294,967,295 gold.",
				Now:    "One trade window carries any amount of gold the player holds.",
				Why:    "Owner decision 2026-11-26 (#4264): players moving more than 100 billion gold needed dozens of trades."},
			{Flag: action.EnvInventorySort, On: action.InventorySortFromEnv(),
				Native: "Items stay where the player put them; the bag, the warehouse and a pet's bag are tidied by hand, one drag at a time.",
				Now:    "A button beside the close button of the inventory, the warehouse, the guild warehouse and a pet's bag merges partial stacks and orders the items by kind. It makes the same moves a player's drags would, one at a time, and the server checks each one.",
				Why:    "A convenience the original never had; it stays off unless the shard turns it on."},
			{Flag: action.EnvReverseReturnMap, On: action.ReverseReturnMapFromEnv(),
				Native: "The reverse return scroll offers the last recall point and the last death point.",
				Now:    "It also offers places on the map: the later client's own list when the server imported it, else town gates and unique monster areas.",
				Why:    "Later clients offer a map choice; the destinations are places the original already sends players to."},
			{Flag: enterworld.EnvHuntingGuide, On: enterworld.HuntingGuideFromEnv(),
				Native: "The world map shows no monster information.",
				Now:    "Players who turn on the Experimental Hunting guide see approximate hunting areas, with species and levels, on the world map.",
				Why:    "Owner-approved beginner guide; each player opts in, and it is off for everyone else."},
			{Flag: commerce.EnvShopExtraGoods, On: len(shopGoods) > 0,
				Native: "NPC shops sell the v1.150 stock.",
				Now:    "Some NPC shops also sell extra goods for gold, such as elixirs and degree-9 stones.",
				Why:    "Beta balance: gold buys enhancement."},
			{Flag: commerce.EnvJanganAlchemyShop, On: janganAlchemyOn,
				Native: "Jangan's grocer is Grocery Trader Jinjin, her alchemy goods share one tab, and the smith sells the elixirs.",
				Now:    "Jangan's grocer is OpenSRO Alchemy - Jangan: elixirs and powders, attribute stones, alchemy stones and degree-10 stones (at the degree-9 prices) on four tabs of their own, the elixirs moved from the smith.",
				Why:    "A player's request: one alchemy shop in Jangan."},
			{Flag: commerce.EnvTownXLPotions, On: xlPotionsOn,
				Native: "Each town's potion merchant sells its own HP and MP sizes; X-Large potions sell only in Hotan.",
				Now:    "Jangan, Donwhang, Constantinople and Samarkand also sell X-Large HP and MP potions at Hotan's price of 900 gold.",
				Why:    "The owner's convenience set: the endgame potions in every town."},
			{Flag: commerce.EnvMallExtraGoods, On: len(mallGoods) > 0,
				Native: "The Item Mall lists the v1.150 goods.",
				Now:    "It also lists avatar outfits the client ships but its mall never listed.",
				Why:    "Beta balance: the outfits were already in the game data."},
			{Flag: commerce.EnvMallCategories, On: mallCategoriesOn,
				Native: "The Item Mall's categories are the v1.150 shops: Expendables, Avatar, Pet, Premium and Alchemy.",
				Now:    "A HOT shop joins them with Halloween exclusives and recommended goods, Premium and Alchemy gain tabs of their own, and the Destruction Rondo is listed for silk.",
				Why:    "Owner ask (#3257): the later mall's shape. It is the v1.696 client's own layout (#3916), so it stands by default; SRO_MALL_CATEGORIES=off is the operator opt-out back to the shipped mall."},
			{Flag: commerce.EnvMallP2WScrollsOff, On: mallP2WScrollsOff,
				Native: "The Item Mall sells combat, resurrection and EXP scrolls, premium time, alchemy stones, attack pets and Magic POP cards.",
				Now:    "The Item Mall no longer sells anything that makes a character stronger or level faster: combat and resurrection scrolls, armor gender switch tools, Magic POP cards, Immortal and Astral stones, 12th Magic Proof Stones, sealed runes, instant HP and MP potions, attack and fellow pets, the Extension Gear, premium services, Gold and Silver Time tickets and EXP boosters. Ones a player already owns still work. Return scrolls, recovery potion bags, expansions, resets, grab pets, vehicles and avatars are still sold.",
				Why:    "Owner decisions: silk must not buy a combat edge (2026-11-28) or replace farming a set (2026-12-06). Wave 1, Earn, Don't Buy: power and growth come from play, through drops, gold and Activity Honor; silk buys convenience and looks."},
			{Flag: action.EnvNameChangeScroll, On: action.NameChangeScrollFromEnv(),
				Native: "A character's name never changes.",
				Now:    "The Item Mall sells a name-change scroll for 500 silk; the new name applies at the next login, renames cool down for 30 days, and the old name stays reserved for 90 days.",
				Why:    "Owner decision (#1689): a paid, rate-limited way to fix a name."},
			{Flag: commerce.EnvStatResetScroll, On: commerce.ResetScrollEnabledFromEnv(commerce.ResetScrolls[commerce.StatReset]),
				Native: "Stat points come back only through the level-tier recall scrolls.",
				Now:    "The Item Mall sells a Stat Recall (All Levels) for 690 silk: every stat point you spent comes back, at any level.",
				Why:    "Owner decision (2026-11-21): one stat reset for every level."},
			{Flag: commerce.EnvSkillResetScroll, On: commerce.ResetScrollEnabledFromEnv(commerce.ResetScrolls[commerce.SkillReset]),
				Native: "Skill and mastery points come back one rank at a time, for gold and restoration potions.",
				Now:    "The Item Mall sells a Scroll of Skill Restore for 690 silk: every skill is forgotten, every mastery goes back to 0 and every spent point comes back.",
				Why:    "Owner decision (2026-11-21): a full build change for silk."},
			{Flag: commerce.EnvWeaponSwitchScroll, On: equipSwitchOn(commerce.EnvWeaponSwitchScroll),
				Native: "A weapon keeps its kind for good.",
				Now:    "The Item Mall sells a weapon switch scroll for 1490 silk: use it on a weapon in the bag to turn it into another kind, Chinese or European, of the same degree, grade and seal; its plus and blue options are kept.",
				Why:    "Owner decision: try another build without farming the weapon again."},
			{Flag: commerce.EnvArmorSwitchScroll, On: equipSwitchOn(commerce.EnvArmorSwitchScroll),
				Native: "Armor and shields keep their race for good.",
				Now:    "The Item Mall sells an armor switch scroll for 990 silk: use it on armor or a shield in the bag to turn it into the same piece of the other race (robe and garment, light armor and protector, heavy armor and armor); its plus and blue options are kept.",
				Why:    "Owner decision (2026-11-21): change race without farming the gear again."},
			{Flag: commerce.EnvAccessorySwitchScroll, On: equipSwitchOn(commerce.EnvAccessorySwitchScroll),
				Native: "Accessories keep their race for good.",
				Now:    "The Item Mall sells an accessory switch scroll for 990 silk: use it on an earring, necklace or ring in the bag to turn it into the same accessory of the other race; its plus and blue options are kept.",
				Why:    "Owner decision (2026-11-21): change race without farming the gear again."},
			{Flag: simulation.EnvBetaPlayerMap, On: simulation.BetaPlayerMapEnabled(),
				Native: "The world map shows only your own position.",
				Now:    "The world map also shows other players.",
				Why:    "Helps testers find each other on a small shard."},
			{Flag: transport.EnvAccountMultiWorld, On: transport.AccountMultiWorldEnabled(),
				Native: "An account has one character in the world at a time; a second login is refused.",
				Now:    "Each browser tab can play a different character of the same account at once.",
				Why:    "Closed beta (owner, 2026-11-11): testers play several of their characters together."},
			{Flag: enterworld.EnvStackSizes, On: len(stackSizes) > 0,
				Native: "Retail stack sizes.",
				Now:    "Larger stacks for some item kinds.",
				Why:    "Less bag management during testing."},
			{Flag: alchemy.EnvReinforceRates, On: alchemyRates != nil,
				Native: "Each elixir has its own success chance per plus, at least 10%.",
				Now:    "One gentler table for every elixir: +1 always succeeds, falling to 5% for +11; powders, Luck and premium bonuses still add.",
				Why:    "Players asked for it; the original rates return with one setting."},
			{Flag: alchemy.EnvReinforceMaxPlus, On: alchemyMaxPlus > 0,
				Native: "Items can be reinforced far beyond +11.",
				Now:    alchemyMaxPlusNow,
				Why:    "The success table ends at +11; the cap keeps gear in the balanced range."},
			{Flag: action.EnvTeamDeathRevive, On: !teamDeathRevive,
				Native: "A death in a free battle or the arena revives on the spot, at any level.",
				Now:    "A free-battle or arena death revives in town above level 10, like any other death.",
				Why:    "A shard setting; the original rule returns with one setting."},
			{Flag: alchemy.EnvNoAssimilation, On: noAssimilation,
				Native: "A successful attribute or magic stone can also reroll a white stat or a magic option (assimilation).",
				Now:    "A successful attribute or magic stone changes only its own stat.",
				Why:    "Players asked for it; the original rule returns with one setting."},
			{Flag: caravan.EnvBanditCap, On: banditCap > 0,
				Native: "A caravan ambush has as many bandits as its cargo's value calls for, with no limit.",
				Now:    fmt.Sprintf("At most %d bandits per ambush.", banditCap),
				Why:    "A full load drew dozens of bandits at once; the cap keeps an ambush fightable."},
			{Flag: caravan.EnvStarAmbush, On: caravan.StarAmbushFromEnv(),
				Native: "A caravan ambush has one bandit per cargo star, sometimes one more, and rarely twice as many.",
				Now:    "An ambush is fixed by the cargo's stars: 1 star 2 bandits, 2 stars 3, 3 stars 4, 4 stars 7, 5 stars 10.",
				Why:    "Requested for the beta so a bigger cargo draws a clearly bigger ambush; the original returns with one setting."},
			{Flag: monster.EnvMobLevelClamp, On: mobLevelClampOn,
				Native: "Every monster keeps its own level, hit points, defence, attack and rewards, however high its level.",
				Now: fmt.Sprintf("Ordinary monsters above the level cap (%d) stand at level %d. Their hit points, defence, attack, parry, evasion, hit rate and EXP drop by the growth a typical monster gains over the levels they lost, so each keeps its own character, and they keep 1%% more per level they lost (at most 20%%) on hit points, defence, attack and EXP. They drop what a level-%d monster drops, plus their own special items.",
					levelCap, levelCap-1, levelCap-1),
				Why: "Owner request: the higher monsters match the level gap while staying a little stronger; the original returns with one setting."},
			{Flag: monster.EnvJobMonsterSpeed, On: monster.JobMonsterSpeedFromEnv(),
				Native: "Thief and hunter monsters move at their original speed.",
				Now:    "Thief and hunter monsters walk and run 30% faster.",
				Why:    "Requested for the beta so job ambushes keep up with a transport; the original returns with one setting."},
			{Flag: monster.EnvJobMonsterAggression, On: monster.JobMonsterAggressionFromEnv(),
				Native: "Thief and hunter monsters wait out the ordinary spawn hold before they can attack, and hit for their authored damage.",
				Now:    "Thief and hunter monsters attack as soon as they spawn, and their damage is doubled.",
				Why:    "Owner request (#2474) so a trade-run ambush is a threat from the first second; the original returns with one setting."},
			{Flag: enterworld.EnvJobTransportSpeed, On: enterworld.JobTransportSpeedFromEnv(),
				Native: "Job trade transports move at their original speed.",
				Now:    "Job trade transports walk and run 30% faster.",
				Why:    "Owner request (#2474) so a loaded transport is not run down as easily; the original returns with one setting."},
			{Flag: action.EnvTransportFollow, On: action.TransportFollowFromEnv(),
				Native: "A trade transport you step off stays where it stands, and you cannot walk more than 100 m away from it.",
				Now:    "A trade transport you step off follows you on foot, like a pet.",
				Why:    "Requested for the beta so a trader or a thief can fight or loot beside the cargo; the original returns with one setting."},
			{Flag: action.EnvTransportFollowTether, On: action.TransportFollowFromEnv() && action.TransportFollowTetherFromEnv(),
				Native: "A trade transport you step off stays put; the 100 m limit holds you near where it stands.",
				Now:    "While your transport follows you, you still cannot walk more than 100 m away from it.",
				Why:    "So a trader cannot run far ahead of a transport held back by a fight; it applies only while transports follow."},
			{Flag: action.EnvJobGoodsTeleport, On: action.JobGoodsTeleportFromEnv(),
				Native: "With a trade transport out you cannot use a town gate, a return scroll or the reverse return (ferries are allowed).",
				Now:    "You can use town gates, return scrolls and the reverse return with a trade transport out; the transport travels with you.",
				Why:    "Requested for the beta, for testing trade runs; the original returns with one setting."},
			{Flag: townarea.EnvThiefCartTownAreas, On: thiefCartTownAreasOn,
				Native: "A thief with a transport out is stopped at a town's protected ground; the outer streets of some towns are open ground the cart can reach.",
				Now:    "The cart is also stopped at the walls of those towns (Hotan, Constantinople and Samarkand).",
				Why:    "Owner decision: thieves should not bring stolen goods into any part of a town."},
			{Flag: action.EnvMostWanted, On: action.MostWantedFromEnv(),
				Native: "Job kills earn job EXP only.",
				Now: "Each job kill while suited adds to a streak; every 10 is a wanted level (up to 10), worth +1 STR, +1 INT and +1% move speed each, " +
					"and 1%/2%/3% more damage dealt and less taken at levels 3/5/10. Killing a wanted player pays 100,000,000 gold per level. " +
					"Kills of your own account, party, guild or union never count, and one victim counts at most 3 times an hour. Death or taking the suit off ends the streak.",
				Why: "Requested for the beta, to reward job-war streaks and put a price on them; the original returns with one setting."},
			{Flag: action.EnvMostWantedTest, On: action.MostWantedFromEnv() && action.MostWantedTestFromEnv(),
				Native: "There is no Most Wanted rule.",
				Now: fmt.Sprintf("Most Wanted is in test pacing: %d job kills a wanted level (level 10 at %d), the same player counts every time, and the bounty is %s gold per level.",
					testKills, 10*testKills, groupedGold(settings.Int(tunables.MostWantedTestBounty))),
				Why: "Temporary, for testing the rule quickly without moving real gold; the ordinary rule returns with one setting."},
			{Flag: action.EnvMostWantedBountyTransfer, On: action.MostWantedFromEnv() && action.MostWantedBountyTransferFromEnv(),
				Native: "There is no bounty; a kill moves no gold.",
				Now:    "A wanted player's bounty comes out of their own gold: the killer takes up to 100,000,000 per wanted level, never more than the wanted player carries. No new gold enters the game.",
				Why:    "Requested for the beta so a bounty puts the wanted player's own gold at stake; the original returns with one setting."},
			{Flag: action.EnvMostWantedStreakNotice, On: action.MostWantedFromEnv() && action.MostWantedStreakNoticeFromEnv(),
				Native: "There is no Most Wanted rule.",
				Now:    "After every job kill that counts toward Most Wanted, you see your progress to the next wanted level, such as \"Most Wanted: 3/10 to LV 1\". Only you see it.",
				Why:    "Requested after players could not tell whether their kills counted; the rule without the notice returns with one setting."},
			{Flag: action.EnvMostWantedCOSKills, On: action.MostWantedFromEnv() && action.MostWantedCOSKillsFromEnv(),
				Native: "There is no Most Wanted rule.",
				Now:    "A job kill your attack pet or other companion delivers counts toward your streak, wanted level and bounties as if you had dealt the blow yourself.",
				Why:    "Requested so a companion's killing blow is not lost to the rule; the original returns with one setting."},
			{Flag: action.EnvTradeTiers, On: action.TradeTiersFromEnv(),
				Native: "Every trade good is worth 348 gold, a caravan's stars count its goods against the trader's level, and every route pays its listed price.",
				Now: "Trade goods are worth 21 times as much (7,308 for a 348 good): buying, selling, stolen goods at the Den and the cargo value all scale, so profit, trader job EXP, hunter shares, the weekly trade pool and the fortress trade tax are 21 times larger too. " +
					"Stars follow the cargo's gold value: 1 star below 10M, 2 from 10M, 3 from 20M, 4 from 35M, 5 from 50M (bandits, the trade-scale menu and the stars in the transport's bag follow them). " +
					fmt.Sprintf("Selling between Jangan and another town raises the PROFIT (sale minus cost), both ways: Donwhang +%d%%, Hotan +%d%%, Samarkand +%d%%, Constantinople +%d%%.",
						settings.Int(tunables.TradeRouteDonwhangPercent), settings.Int(tunables.TradeRouteHotanPercent),
						settings.Int(tunables.TradeRouteSamarkandPercent), settings.Int(tunables.TradeRouteConstantinoplePercent)) +
					fmt.Sprintf(" A 5-star caravan is a target: everyone nearby sees its stars over the transport. A thief who sells a 5-star load earns +%d%% more gold, "+
						"hunters escorting a trader's 5-star sale earn +%d%% more gold, and a hunter who kills a thief caught attacking a 5-star caravan earns up to +%d%% more job experience: "+
						"the bounty scales with the robbed cargo against the largest ordinary full load, and never pays less than +%d%%.",
						settings.Int(tunables.TradeFiveStarThiefPercent), settings.Int(tunables.TradeFiveStarHunterPercent),
						settings.Int(tunables.TradeFiveStarBountyPercent), settings.Int(tunables.TradeFiveStarBountyFloorPercent)),
				Why: "Requested for the beta so bigger loads and longer roads pay; the original returns with one setting."},
			{Flag: action.EnvTeleportGrace, On: action.TeleportGraceFromEnv(),
				Native: "Only a revival makes you briefly untouchable; a scroll, gate or move arrives as attackable as you left.",
				Now:    "After a return scroll, reverse return scroll, gate or move, you are untouchable for 6 seconds (11 in a fortress war) once loading ends: monsters ignore you and you cannot attack.",
				Why:    "Requested so a slow load cannot end with monsters already attacking; the original returns with one setting."},
			{Flag: action.EnvQuickFuse, On: action.QuickFuseFromEnv(),
				Native: "Fuse plays a short preparation effect (about 0.8 s) before the attempt is sent, and the window takes no new press until the result effect has played.",
				Now:    "Fuse sends the attempt at once and takes the next press as soon as the result arrives; the effects still play.",
				Why:    "Requested so repeated fusing is not slowed by the animation; the success rates are unchanged, and the original timing returns with one setting."},
			{Flag: action.EnvJobSuitHidesArmor, On: action.JobSuitHidesArmorFromEnv(),
				Native: "Only a thief suit hides the armour worn under it; trader and hunter suits are drawn over it.",
				Now:    "Trader and hunter suits hide worn armour too.",
				Why:    "Requested for the beta, so every job suit reads clearly; the original look returns with one setting."},
			{Flag: action.EnvJobSuitTiers, On: action.JobSuitTiersFromEnv(),
				Native: "A job suit shows your job and gates job play; it grants no stats.",
				Now: "While you wear a job suit, your job level grants a tier: tier 1 at job level 1, then at 2, 3, 5 and 7. " +
					"A tier adds STR and INT (1, 5, 10, 15 and 20 by tier) and 1% move speed per tier, shown as a buff with your job's icon for 7 days from each wear. " +
					"Taking the suit off ends it; which suit you wear only picks the look, and every suit still asks its own job level to wear.",
				Why: "Requested for the beta, to make job levels worth climbing in China and Europe alike; the original returns with one setting."},
			{Flag: action.EnvJobDressTownSpawn, On: action.JobDressTownSpawnFromEnv(),
				Native: "Putting a job suit on or taking it off leaves you where you stand.",
				Now:    "Once the suit is on or off, you reappear at the spawn point of the nearest town.",
				Why:    "Requested so a rival job player who watched you change cannot follow you; the original returns with one setting."},
			{Flag: "SRO_JOB_BLOCK_RESURRECTION_SCROLL", On: settings.Int(tunables.JobBlockResurrectionScroll) == 1,
				Native: "A player in a job suit who falls can use a resurrection scroll like anyone else.",
				Now:    "While you wear a job suit, resurrection scrolls cannot be used.",
				Why:    "Requested so a job player who falls cannot get straight back up in the fight; the original returns with one setting."},
			{Flag: "SRO_JOB_BLOCK_REVERSE_RETURN_SCROLL", On: settings.Int(tunables.JobBlockReverseReturnScroll) == 1,
				Native: "A player in a job suit can use a reverse return scroll to go back to their last recall or death point.",
				Now:    "While you wear a job suit, reverse return scrolls cannot be used.",
				Why:    "Requested so a job player cannot jump straight back to where they fell; the original returns with one setting."},
			{Flag: action.EnvMoonlitThiefSuit, On: action.MoonlitThiefSuitFromEnv(),
				Native: "The level-20 thief suits look as they always have: a black hood with red trim, or the European suit's own look.",
				Now:    "They wear the Moonlit Ash look: the higher thief suit's outfit in ash-silver silk with pale-gold trim. Only the look changes.",
				Why:    "Picked for the beta by the community's balance advisor; the original look returns with one setting."},
			{Flag: chat.EnvWhisperJobAlias, On: chat.WhisperJobAliasEnabled(),
				Native: "A whisper resolves its target by character name only; a job alias cannot be whispered to.",
				Now:    "A whisper typed to the job alias of a player wearing their job suit reaches that player.",
				Why:    "Every name a player can see should be a name the server can route to."},
			{Flag: action.EnvFastDenReturn, On: action.FastDenReturnFromEnv(),
				Native: "The Bandit Den Return Scroll counts down 5 minutes before the thief arrives.",
				Now:    "It counts down 2 minutes 30 seconds.",
				Why:    "Owner-approved for the beta; the original countdown returns with one setting."},
			{Flag: action.EnvUniqueDamageRank, On: action.UniqueDamageRankFromEnv(),
				Native: "When a unique dies, the shard is told only who killed it.",
				Now:    "Everyone who damaged it also sees the twelve players who did the most damage, with each one's share and party place, and their own place.",
				Why:    "So every attacker sees what their part was. Off by default; the original notice alone is the native setting."},
			{Flag: eventbot.EnvEventBot, On: eventbot.EnabledFromEnv(),
				Native: "Nobody answers to the name EventBot; the original runs no automated chat events.",
				Now:    eventBotNow,
				Why:    "Automated chat events from the shard's schedule file, with drawn winners and audited item prizes. Off by default; the original silence is the native setting."},
			{Flag: movement.EnvCaveSeamStep, On: movement.CaveSeamStepFromEnv(),
				Native: "A monster chasing you through a cave can get stuck pacing at a few doorways.",
				Now:    "It steps through those doorways and keeps following.",
				Why:    "The original's whole-unit steps stop just short of a few doorways; the original step returns with one setting."},
			{Flag: movement.EnvCaveModernChase, On: movement.CaveModernChaseFromEnv(),
				Native: "A monster chasing you through a cave follows the original's room-by-room route, which can leave it pacing back and forth in some rooms.",
				Now:    "It follows a modern path planner that finds the way through the rooms and corridors to you.",
				Why:    "Owner-approved for gameplay: in tests the original route lost more chases; the original route returns with one setting."},
			{Flag: movement.EnvCaveObstacleEscape, On: movement.CaveObstacleEscapeFromEnv(),
				Native: "A monster standing inside the space of a cave pillar cannot step further in, which blocks two ramps in the Donwhang cave for chasing monsters.",
				Now:    "A monster can walk out of a pillar's space in any direction; walking into one from outside is still blocked. Players' own walking is unchanged.",
				Why:    "Owner-approved for gameplay: those ramps trapped chasing monsters; the original pillar test returns with one setting."},
			{Flag: movement.EnvClosedObjectRescue, On: movement.ClosedObjectRescueFromEnv(),
				Native: "A character that logs in inside a tree trunk or a rock stays there and cannot walk out.",
				Now:    "Logging in inside one moves the character to the nearest open ground.",
				Why:    "A player was stuck inside a tree with every move refused; the original returns with one setting."},
			{Flag: movement.EnvDeepWaterRefusal, On: movement.DeepWaterRefusalFromEnv(),
				Native: "A character can walk anywhere the ground allows, including along the bottom of deep water.",
				Now:    "A click on a spot more than 12 units under water is refused.",
				Why:    "An early port rule kept characters out of deep water; the original returns with one setting."},
			{Flag: action.EnvDenNoTransportSummon, On: action.DenNoTransportSummonFromEnv(),
				Native: "A transport can be summoned while the Bandit Den Return Scroll counts down.",
				Now:    "No transport can be summoned during that countdown.",
				Why:    "Thieves left stolen goods on the ground and loaded them just before arriving; the original rule returns with one setting."},
			{Flag: action.EnvMagicPopV1696, On: gachaV1696,
				Native: "The Magic Pop machine offers twelve fixed prizes on one page: six degree 7-8 Seal of Star weapons and six consumables.",
				Now:    "The machine is the later client's Magic POP: a select window picks a class, type and degree, and its prize table pages through event Seal gear and more.",
				Why:    "The owner chose the later client's Magic POP as the default; the original machine returns with one setting."},
			{Flag: action.EnvGachaPoolV2, On: gachaPoolV2,
				Native: "Magic Pop's six weapon prizes are the degree 7-8 Seal of Star weapons, and the losing pool carries no Hwan scroll.",
				Now:    "The six weapons pay their degree-9 Star (Seal of Star) step at 30 in 10000 each, and a losing ticket can draw a Hwan scroll at 300 in 10000. Applies only while the v1.696 Magic POP is off.",
				Why:    "Owner-approved for the beta so a ticket can pay a Star weapon; the retail pool returns with one setting."},
			{Flag: action.EnvMagicPopSealChances, On: action.MagicPopSealChancesActive(),
				Native: "A Magic Pop seal prize wins at its table chance: at degree 9, 30 in 10000 for Star, 20 for Moon and 10 for Sun.",
				Now:    magicPopSealNow,
				Why:    "Owner-approved so the tickets uniques leave pay seals to players who play; the table chances return with one setting."},
			{Flag: action.EnvTraderCargoDrop, On: action.TraderCargoDropFromEnv(),
				Native: "A trader killed while riding a transport, or logging out with one, takes the goods with it; only the transport's own death drops them.",
				Now: "A trader killed while riding drops the goods around the transport. Logging out outside a town kills a loaded transport where it stands and drops " +
					"its goods; in town the transport is dismissed as before. A parked transport stays when its trader dies, and a server restart drops nothing.",
				Why: "Traders made goods vanish by dying on the transport or logging out when thieves or hunters caught them; the original rule returns with one setting."},
			{Flag: action.EnvPremiumUpgrade, On: action.PremiumUpgradeFromEnv(),
				Native: "A premium time ticket refuses while any premium already runs; the running one must expire first.",
				Now: "Using a strictly higher-grade premium of the same family (a bigger daily allowance first, then a longer period) replaces the running lower one. " +
					"A full premium likewise replaces a running skill-only ticket at any grade; a skill-only ticket never replaces a running full premium. " +
					"The replaced ticket's unused time is added to the new ticket's end and the daily allowance restarts with the new ticket; lower or equal grades still refuse.",
				Why: "Owner request (#1624): a better premium bought with silk could not be used until a four-week ticket expired."},
			{Flag: enterworld.EnvMallTransportSpeed, On: enterworld.MallTransportSpeedFromEnv(),
				Native: "Item Mall transports (buffalo, rhinoceros, white elephant) move at their listed speed.",
				Now:    "They move 50% faster.",
				Why:    "Requested for the beta; the original speed returns with one setting."},
			{Flag: enterworld.EnvMallRideSpeed, On: rideOn,
				Native: "Item Mall riding vehicles (ostrich, scarab, tiger) and pets move at their listed speed.",
				Now:    fmt.Sprintf("They move %.0f%% faster.", (rideFactor-1)*100),
				Why:    "Requested for the beta; the original speed returns with one setting."},
			{Flag: action.EnvAnnounceSoxDrop, On: action.AnnouncementsFromEnv().SoxDrop,
				Native: "A Seal of Star, Moon or Sun drop is not announced.",
				Now: fmt.Sprintf("Everyone sees a seal drop notice for degree %d and above: a Star's stays in the Event chat lines, while a Moon's and a Sun's also show in the top-centre banner; a Sun's leads with SEAL OF SUN and its line is coloured, as the Star's and Moon's are by their tiers.",
					settings.Int(tunables.SoxNoticeMinDegree)),
				Why: "Requested for the beta; the original quiet drop returns with one setting."},
			{Flag: "SRO_STABLE_PURIFY_CHANCE", On: settings.Int(tunables.StablePurifyChance) != tunables.StablePurifyChanceNative,
				Native: fmt.Sprintf("Purifying the Sunset Witch's stable with holy water yields a Stable Filth on a roll of %d in 101.", tunables.StablePurifyChanceNative+1),
				Now:    fmt.Sprintf("It yields a Stable Filth on a roll of %d in 101.", settings.Int(tunables.StablePurifyChance)+1),
				Why:    "Owner-approved (#3714): the stable's native odds ask many holy waters for five Filths."},
			{Flag: action.EnvSealBoard, On: action.SealBoardFromEnv(),
				Native: "A seal drop is the looter's own business; nothing tallies them.",
				Now:    "The site's seal board counts the week's Star, Moon and Sun drops for each job alias, resetting every Monday. Aliases only: no character names, and a player who hides from the public pages is not on it.",
				Why:    "Owner-approved vote (#1604 P9), so the week's seal luck is visible without naming anyone's characters."},
			{Flag: action.EnvJobHonor, On: action.JobHonorFromEnv(),
				Native: "Jobs have only their native ranking; nothing scores honor.",
				Now:    "A trader's sale scores honor points from its profit and a thief's sale at the thieves' merchant scores more, up to 250 a run and 1000 a day per account, shared by all its characters. Every day at 05:00 server time the last 7 days are ranked per job: #1 is King, the top 10% Gold and the top 30% Silver.",
				Why:    "Owner-approved spec (#3530), so job play has a standing of its own that alts and bots cannot buy."},
			{Flag: honor.EnvEnabled, On: honor.Enabled(os.Getenv(honor.EnvEnabled)),
				Native: "Honor points come only from Academy graduations; the storage keeper's Honor Ranking ranks Academies and its buffs go to their masters.",
				Now:    "Honor System Rework: activities award honor points to a weekly score and a permanent balance. The Honor Ranking shows the week's characters; at 00:00 and 12:00 UTC its top 50 receive the honor buffs, and every Monday 00:00 UTC the week starts over. The balance never resets and buys at the Honor Shop. Graduations no longer give honor.",
				Why:    "Owner-approved (2026-11-30): Academy graduation was farmed with throwaway characters; honor now rewards play, and the weekly race starts fresh."},
			{Flag: livepresence.EnvV1696Social, On: livepresence.V1696SocialFromEnv(),
				Native: "A party matching listing shows only its title, leader, member count and level range.",
				Now:    "With the later interface option on, right-clicking a party matching listing shows each member's race, level and two masteries, as the later client does.",
				Why:    "Owner-approved (2026-12-03): the later interface's party, guild and community actions, behind one setting."},
			{Flag: action.EnvAttendance, On: action.AttendanceFromEnv(),
				Native: "There is no attendance calendar; logging in on consecutive days earns nothing.",
				Now:    "Each account keeps one monthly attendance calendar, shared by all its characters. A day runs from 04:00 to 04:00 server time, and a new month starts empty. Each reward tier pays its listed items once per month per account.",
				Why:    "Owner ask (#3255), so regular play has a monthly goal of its own."},
			{Flag: action.EnvAnnouncePlus, On: action.AnnouncementsFromEnv().Plus,
				Native: "Reinforcement results are private.",
				Now:    "Everyone sees \"<player> advanced <item> (<seal>) to +N\" for +7 and above.",
				Why:    "Requested for the beta; the original returns with one setting."},
			{Flag: action.EnvAnnouncePlusTiers, On: action.AnnouncementsFromEnv().PlusTiers,
				Native: "A +10 or +11 success reads like any other.",
				Now:    "A +10 plus notice leads with \"Great success!\" and one of +11 or above with \"LEGENDARY!\"; +7 to +9 read as before.",
				Why:    "Owner-approved (#1739); the plain lines return with one setting."},
			{Flag: action.EnvAnnounceJobKill, On: action.AnnouncementsFromEnv().JobKill,
				Native: "Job kills are not announced.",
				Now:    "Everyone sees which job killed which (\"Thief killed Trader\"), no names.",
				Why:    "Requested for the beta; the original returns with one setting."},
			{Flag: action.EnvAnnounceMostWanted, On: action.AnnouncementsFromEnv().MostWanted,
				Native: "Most Wanted levels and bounties are not announced.",
				Now:    "Everyone sees a player's new Most Wanted level and each claimed bounty, by job alias, no names.",
				Why:    "Requested for the beta; the original returns with one setting."},
			{Flag: action.EnvAlchemyBreakNotice, On: action.AnnouncementsFromEnv().Break,
				Native: "An item destroyed by reinforcement is not announced.",
				Now:    "Everyone sees the destroyed item of a player who opted in on the account page, named by job alias (\"a player\" when they set none), never by character name.",
				Why:    "Owner-approved vote (#1604 P7.2); the original silence returns with one setting, and the opt-in stays off until a player turns it on."},
			{Flag: action.EnvAnnounceGachaWin, On: action.AnnouncementsFromEnv().GachaWin,
				Native: "A Magic Pop win shows the winner a banner naming the prize, and no one learns who won.",
				Now:    "Everyone also sees \"<player> won <prize> xN from Magic Pang\" in the Event chat lines; the winner's banner is unchanged.",
				Why:    "Owner report (#2852); the original banner-only win returns with one setting."},
			{Flag: action.EnvAnnouncePlusFail, On: action.AnnouncementsFromEnv().PlusFail,
				Native: "A failed reinforcement is private.",
				Now: fmt.Sprintf("Everyone sees \"<alias> failed +N on <item>: destroyed\", \"saved by Immortal\" or \"dropped to +M\" for a failed reinforce attempted at +%d or above, for every player who has not opted out on the account page or with /plusfail off, named by job alias (\"a player\" when they set none), never by character name.",
					action.AnnouncementsFromEnv().PlusFailMin),
				Why: "Owner report (#2852), made an opt-out for every player by the owner's decision (#3682), keeping the break notice's alias rule (#1738); the original silence returns with one setting, and a single player's silence returns with their opt-out."},
			{Flag: action.EnvAnnounceFailNames, On: action.AnnouncementsFromEnv().FailNames,
				Native: "Reinforcement results are not announced by name, success or failure (the original has no failure notices at all).",
				Now:    "The destroyed-item and failed-reinforce notices name the character, as the success notice does, instead of the job alias.",
				Why:    "Owner decision (2026-12-06, a player report that success and failure named players differently); the alias naming returns with one setting."},
			{Flag: uniquestatus.EnvUniqueStatus, On: uniquestatus.Enabled(os.Getenv),
				Native: "No window lists the uniques; a spawn or a kill is announced as it happens and then is gone.",
				Now:    "The Unique Status window (Experimental row) lists every unique with its level, Alive or Dead, and for the dead when it died (server time) and who killed it - the same states and kill record as the public API's uniques page. A player can mark uniques to be told in game, and in the browser, when they spawn or die.",
				Why:    "Feature request (#3531), so hunters can see which uniques are up without leaving the game; the original silence returns with one setting, and no respawn timing is ever shown."},
			{Flag: uniquehistory.EnvUniqueHistory, On: uniquehistory.Enabled(os.Getenv),
				Native: "A unique kill is announced as it happens and then is gone; no kill history is kept for players.",
				Now:    "The Unique History window (Main Menu, its own Experimental row) lists the shard's latest hundred unique kills - the unique, who killed it and when (server time) - from the same kill record as the public API's uniques page.",
				Why:    "Owner ask in the Main Menu epic (#3256), split out as #4961, so hunters can see who took a unique without leaving the game; the original silence returns with one setting, and no respawn timing is ever shown."},
			{Flag: dynamicranking.EnvDynamicRanking, On: dynamicranking.Enabled(os.Getenv),
				Native: "No window ranks the shard's players; who leads is outside knowledge.",
				Now:    "The Dynamic Ranking window (Main Menu, its own Experimental row) lists the shard's top fifty players by level and by unique kills - the same boards, in the same order, as the public rankings page - composed fresh each time the window asks.",
				Why:    "Owner ask in the Main Menu epic (#3256), split out as #4960, so who leads the shard is readable without leaving the game; the original silence returns with one setting."},
			{Flag: enterworld.EnvMainMenu, On: enterworld.MainMenuFromEnv(),
				Native: "The menu offers no event schedule, achievements or changelog.",
				Now:    "The Main Menu window (Experimental row) also offers Event Schedule, which opens the week's event calendar, Achievements, which shows the progress the shard tracks, and Changelog, which shows the patch notes the catalogue publishes.",
				Why:    "Feature request (#4962), so the week's events, a player's progress and the latest changes are readable without leaving the game; the original menu returns with one setting."},
			{Flag: enterworld.EnvGrantName, On: enterworld.GrantNameFromEnv(),
				Native: "No menu offers the player's titles; the name a player wears is the plain character name.",
				Now:    "The Main Menu window (its own Experimental row) also offers Grant Name, opening the Title window, where the titles a player has earned sit and the one the player wears is chosen.",
				Why:    "Owner ask in the Main Menu epic (#3256), split out as #4959, so earned titles can be seen and the worn one chosen without leaving the game; the original menu returns with one setting."},
			{Flag: action.EnvJobKillNoticeRepeat, On: action.AnnouncementsFromEnv().JobKillRepeat,
				Native: fmt.Sprintf("The same two players' job kills are announced at most once every %d minutes.",
					settings.Int(tunables.JobKillRepeatMinutes)),
				Now: fmt.Sprintf("Every job kill between the same two players is announced, up to %d notices a minute.",
					settings.Int(tunables.JobKillNoticesPerMinute)),
				Why: "Requested for the beta, so repeated kills between one pair can be seen; the window returns with one setting."},
			{Flag: action.EnvThiefPartyBonus, On: action.ThiefPartyBonusFromEnv(),
				Native: "A party's thieves change nothing about its monster rewards.",
				Now: fmt.Sprintf("Each party member dressed as a thief adds %d%% monster EXP and gold for the party, up to %d%%.",
					settings.Int(tunables.ThiefPartyPercentEach), settings.Int(tunables.ThiefPartyPercentCap)),
				Why: "Requested for the beta, to make thieves welcome in hunting parties; the original returns with one setting."},
			{Flag: action.EnvTradeJobBonus, On: action.TradeJobBonusFromEnv(),
				Native: "A trade sale's party hunters take their usual share and the trader its usual profit.",
				Now: fmt.Sprintf("The trader earns %d%% more profit per party hunter nearby (up to %d%%), and each hunter %d%% more gold per party trader (up to %d%%).",
					settings.Int(tunables.TradeJobTraderPercentPerHunter), settings.Int(tunables.TradeJobTraderPercentCap),
					settings.Int(tunables.TradeJobHunterPercentPerTrader), settings.Int(tunables.TradeJobHunterPercentCap)),
				Why: "Requested for the beta, so traders and hunters gain from escorting each other; the original returns with one setting."},
			{Flag: monster.EnvQinShiTomb, On: monster.QinShiTombFromEnv(),
				Native: "Qin-Shi Emperor Tomb has its geometry and entrance in the v1.150 client, without monster spawns or walk-in gates; its door moves nobody.",
				Now:    "Qin-Shi Emperor Tomb is open on all six floors: its door by Jangan admits players of level 70 and above, its gates move between floors, and its monsters are awake.",
				Why:    "Opens the Jangan tomb dungeon shipped in the v1.150 client assets (GH #1013); the original returns with one setting."},
			{Flag: action.EnvJanganTombTeleport, On: action.JanganTombTeleportEnabled(),
				Native: "The Jangan teleporter does not lead into Qin-Shi Emperor Tomb; players walk in through its door.",
				Now:    "The Jangan teleporter also offers Qin-Shi Emperor Tomb floors 1 to 3 and each corner of floor 4 for 40,000 gold, from level 70.",
				Why:    "A quicker way to the tomb floors, on the same terms as the Alexandria rows of the same gate."},
			{Flag: action.EnvCrossCityTeleport, On: action.CrossCityTeleportEnabled(),
				Native: "Each town teleporter leads only to the next town on the Silk Road: Constantinople to Jangan takes four trips.",
				Now:    "Every town teleporter (Jangan, Donwhang, Hotan, Samarkand, Constantinople) leads straight to the other four, for what the trips through the towns between cost (5,000 gold a trip: Constantinople to Jangan is 20,000).",
				Why:    "Saves the walk between gates on long trips; the price stays what the chain of gates costs."},
			{Flag: action.EnvFlagWarStartUTC, On: true,
				Native: "Capture the Flag runs on the reference server's event schedule.",
				Now: fmt.Sprintf("One Capture the Flag match a day at %02d:%02d UTC; sign-up opens ten minutes before the start at Event So-Ok (level 20 and up).",
					flagWar.StartMinuteOfDay/60, flagWar.StartMinuteOfDay%60),
				Why: "The owner's daily slot, so the one match a day is a meeting point."},
			{Flag: action.EnvFlagWarMinPlayers, On: true,
				Native: "A Capture the Flag match starts when enough players have registered for two teams.",
				Now:    fmt.Sprintf("A match starts with at least %d registered players, split evenly between the two teams; the winning team takes a trophy.", flagWar.MinPlayers),
				Why:    "The owner's house minimum."},
		},
		Deviations: []publicstats.Deviation{
			{Title: "Storage Ctrl+click",
				Native: "Items move between bag and storage by dragging.",
				Now:    "Ctrl+click also moves an item between bag and storage."},
			{Title: "Job alias names",
				Native: "A job alias may equal another character's name, and a new character may take a name that equals an existing job alias.",
				Now:    "Both are refused: an alias may not equal another character's name when set, and a character name may not equal an existing job alias at creation."},
			{Title: "Double-click attack",
				Native: "A second click on a monster that drifted can miss it.",
				Now:    "A second press on the same monster within half a second attacks it."},
			{Title: "Skill press while seated",
				Native: "A skill pressed while seated casts from the seat.",
				Now:    "The character stands up, then casts."},
			{Title: "Word wrap",
				Native: "Long text breaks at whatever letter reaches the edge, even mid-word.",
				Now:    "Chat, tooltips and window text break between words."},
			{Title: "Alchemy stone result",
				Native: "A successful magic or attribute stone says the item's enhancement level.",
				Now:    "It says which stat the stone changed, from the old value to the new."},
		},
	}
}

/*
================
groupedGold

A gold amount with comma thousands separators, as the rules page writes it.
================
*/
func groupedGold(gold int64) string {
	digits := strconv.FormatInt(gold, 10)
	var out []byte
	for i := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			out = append(out, ',')
		}
		out = append(out, digits[i])
	}
	return string(out)
}

/*
================
petInventoryPagesNow

The rules page's description of one pet kind's bag pages.
================
*/
func petInventoryPagesNow(kind string, pages uint8) string {
	slots := int(pages) * int(companion.PetInventoryPageSlots)
	return fmt.Sprintf("Every %s's bag holds at least %d pages of %d slots (%d in all). A bag that is smaller gains the slots when summoned; a lower setting never removes an item or shrinks a bag.",
		kind, pages, companion.PetInventoryPageSlots, slots)
}

/*
================
christmasRule

The Christmas switch's rule in the mode it runs (progression/christmas_mode.go):
the winter event (Winter Princess and Knights), or So-Ok's Christmas Gift.
================
*/
func christmasRule(now time.Time) publicstats.Rule {
	native := "No Christmas event runs: the towns stay undecorated, no event snow falls and no winter monsters come."
	if progression.ChristmasModeFromEnv() == progression.ChristmasModeDecoration {
		return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.ChristmasDecorationFromEnv().ActiveAt(now),
			Native: native,
			Now:    "Christmas in the towns: while the season lasts, every city wears its Christmas decoration (trees, snowmen, wreaths and gift boxes) and plays Christmas carols. No event monsters, drops or snow come with it.",
			Why:    "The later client's town decoration and the carols for the season, without an event."}
	}
	if progression.ChristmasModeFromEnv() == progression.ChristmasModeFull {
		return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.ChristmasEventFromEnv().ActiveAt(now),
			Native: native,
			Now:    "The full Christmas event: while it runs, the towns wear their Christmas decoration and play Christmas carols, and it snows for one hour every two hours. Half of the champions born in the open world are Snow Slaves; they leave players alone until hit or taunted, then chase their attacker with a harmless swing; every hit on one lands for 1, and it drops a Snow flake half the time. Ordinary monsters sometimes drop a Jewel Box. So-ok trades every 10 snow flakes for a winter gift, and each Jewel Box for a random gift: a buff scroll or, rarely, a party Monster Summon Scroll or a Pandora's Box (strong monsters to hunt, level 30 and up, outside towns) or Rudolph. The two Server Missions fill as the whole shard plays and summon the White Knights and the Princesses, as in Winter Princess and Knights. When the event ends, the snow flakes and the boxes leave every bag.",
			Why:    "The v1.188 server's winter event and the December 2006 So-Ok's Christmas Gift together, for the season."}
	}
	if progression.ChristmasModeFromEnv() == progression.ChristmasModeSoOk2006 {
		return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.SoOkChristmasFromEnv().ActiveAt(now),
			Native: native,
			Now:    "So-Ok's Christmas Gift: while the event runs, the towns wear their Christmas decoration and play Christmas carols, and it snows for one hour every two hours (on the even UTC hours, none at 04:00), as in the winter event. Ordinary monsters sometimes drop a Jewel Box; Santa So-Ok trades each box for a random gift: a buff scroll or, rarely, a party Monster Summon Scroll or a Pandora's Box (strong monsters to hunt, level 30 and up, outside towns) or Rudolph. When the event ends, the boxes leave every bag.",
			Why:    "The December 2006 event, rebuilt for its seasonal window."}
	}
	return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.ChristmasEventFromEnv().ActiveAt(now),
		Native: native,
		Now:    "Winter Princess and Knights: while the event runs, the towns wear their Christmas decoration and it snows for one hour every two hours. Half of the champions born in the open world are Snow Slaves; they leave players alone until hit or taunted, then chase their attacker with a harmless swing; every hit on one lands for 1, and it drops a Snow flake half the time. So-ok trades every 10 snow flakes for a random gift. Two Server Missions fill as the whole shard plays: So-ok's exchanges complete the Snow Flake Event (18 per player online, plus 100), which gives everyone +20% EXP and skill EXP for an hour; Snow Slave kills complete the Snow Slave Hunting Event (360 per player online, plus 100), whose last hunter wins +100% EXP and skill EXP for three hours. Each hunt completed summons White Knights on 40 fixed points, and every fifth summons the Princesses. When the event ends, the snow flakes leave every bag.",
		Why:    "The v1.188 server's winter event (Server Missions 30001-30004) with the original Christmas snow and the later client's town decoration, for its seasonal window."}
}

/*
================
magicPopSealRuleNow

The Magic Pop seal rule's "Now" text, from the chances the knob names, so
the page cannot drift from the setting (owner 2026-12-06: Star 50, Moon 5,
Sun 2.5). Unset or malformed names the table chances.
================
*/
func magicPopSealRuleNow() string {
	chances, named, err := action.MagicPopSealChancesFromEnv()
	if err != nil || !named {
		return "Every Magic Pop prize wins at its table chance."
	}
	return fmt.Sprintf("A picked Seal of Star wins %s, a Seal of Moon %s and a Seal of Sun %s, at every degree. "+
		"Every other prize keeps its table chance, and a lost roll pays the same consolation as before.",
		chancePercentText(chances[0]), chancePercentText(chances[1]), chancePercentText(chances[2]))
}

/*
================
chancePercentText

A chance in 10000 as a percent with no trailing zeros: 250 is "2.5%".
================
*/
func chancePercentText(per10000 uint32) string {
	return strconv.FormatFloat(float64(per10000)/chancePer10000PerPercent, 'f', -1, 64) + "%"
}
