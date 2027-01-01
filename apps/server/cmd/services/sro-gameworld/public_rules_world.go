/*
===========================================================================

public_rules_world.go - the world and content rows of the public rules page

One run of the "Original vs OpenSRO" list, in the page's display order
(public_rules.go joins the runs). World and content: the AI caravans, the level cap, the optional expansion's monsters, dungeons and temples, Alexandria and the daily quest managers.

===========================================================================
*/
package main

import (
	"fmt"
	"os"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/alexandria"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
worldRules

The rows in display order, each read through the function the game
reads its setting with.
================
*/
func worldRules(caravanScheduled bool) []publicstats.Rule {
	levelCap, _ := progression.LevelCapFromEnv()
	pharaohGear, _ := monster.PharaohGearRateFromEnv()
	fwCooldownMs := temple.EntryCooldownMs()
	fwCooldownNow := "The Dimension Hole's reuse wait and the Forgotten World re-entry wait both last the native five hours (300 minutes)."
	if fwCooldownMs != temple.CooldownMs {
		fwCooldownNow = fmt.Sprintf("The Dimension Hole's reuse wait and the Forgotten World re-entry wait both last %d minutes.", fwCooldownMs/(60*1000))
	}
	alexandriaOn, _ := alexandria.EnabledFromEnv()
	dailyManagersOn, _ := simulation.DailyQuestManagersFromEnv()
	dailyQuestsOn, _ := quest.DailyQuestsFromEnv(os.Getenv)
	hideAlexandriaD11, _ := commerce.AlexandriaHideD11GoodsFromEnv()
	caravanCfg := caravanai.ConfigFromEnv()
	gearRule := " Agents wear +5 weapons, armour, shields and accessories."
	if caravanai.SunRosterEnabled() {
		gearRule = " Agents wear +5 weapons and +7 armour, shields and accessories. Seal of Sun agents charge twice the base hire and renewal fee. Trader goods cost the same."
	}
	petRule := "Job suits, Fortress War, Capture the Flag, Styria Clash and Battle Arena use original pet combat stats. Free-battle capes dismiss growth pets."
	if companion.JobPetExpansionEnabled() {
		petRule = "Traders, hunters and thieves keep attack pet gear and training in the open world. Fortress War, Capture the Flag, Styria Clash and Battle Arena use original pet combat stats. Free-battle capes dismiss growth pets."
	}
	// The instanced worlds name their missing entrance only while the
	// entry rule is off; with it on the sentence read as a closed door.
	fwWorldsNow := "Forgotten World's instanced worlds (Togui Village, Flame Mountain and the Shipwreck) and their monsters are loaded on the server, and the talismans register into the Collection Book."
	if !monster.ForgottenWorldEntryEnabled() {
		fwWorldsNow += " They have no entrance unless the Forgotten World entry rule is also on."
	}
	return []publicstats.Rule{
		{Flag: monster.EnvJobWar, On: caravanScheduled && monster.JobWarEnabled(), Native: "No scheduled caravan crosses the roads.", Now: "The Job War: a Behemoth caravan walks from Donwhang to Hotan at the shard's scheduled times. Hunters escort it and Thieves raid its loads, for gold, job experience and Activity Honor (when the shard runs it).", Why: "A port-only job event, admitted behind this switch; the original roads return with one setting."},
		{Flag: caravanai.EnvAICaravans, On: caravanCfg.Enabled,
			Native: "These autonomous player-like caravan agents are a port-only addition.",
			Now: fmt.Sprintf("AI traders, hunters and thieves use the three-town highway. Nearby Hunters can escort recruiting Traders for gold, staying close for nearly the whole run, with at most %d paid deliveries per Hunter per UTC day; hiring an AI agent costs %s gold, at most %d at once.",
				caravanai.MaxPaidEscortsPerDay, caravanai.GoldText(caravanCfg.HireFeeGold), caravanai.MaxHiresPerPlayer) + gearRule,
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
			Now:    fwWorldsNow,
			Why:    "Instanced group hunting for the optional cap-110 expansion."},
		{Flag: monster.EnvForgottenWorldEntry, On: monster.ForgottenWorldEntryEnabled(),
			Native: "There is no way into Forgotten World.",
			Now:    "Killing monsters can raise a Dimension Pillar; its summons drop Dimension Holes. A Hole used anywhere outside an instance world opens a gate to Togui Village, Flame Mountain or the Shipwreck that only its user can enter, within the world's level band and the re-entry limit below. Inside, clearing each hive's monsters activates the next nests, opens the area's gates and posts the area's notices.",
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
			Now:    "Hotan's fortress has its own war, at the same time as Jangan's. A guild applies at the fortress official in Hotan for 1,000,000 gold. The guild that holds the fortress sets Hotan's tax and collects it, and its members can wear a Hotan title.",
			Why:    "A fortress the later client fights over, for guilds in the west."},
		{Flag: monster.EnvBanditFortress, On: monster.BanditFortressEnabled(),
			Native: "The Bandit fortress by Jangan holds no fortress war.",
			Now:    "The Bandit fortress joins the fortress war with its fort stone, gate and towers.",
			Why:    "The later client's fortress beside Jangan, run once the shard has guilds enough to fill it."},
		{Flag: fortress.EnvFortIntroduction, On: fortress.IntroductionEnabled(),
			Native: "A fortress shows no introduction text.",
			Now:    "The guild holding a fortress can write an introduction of up to 120 letters at its fortress manager (Experimental: Fortress introduction); its master writes it, its members read it, and a fortress war's end clears it.",
			Why:    "The later server's fortress introduction (#5341), for guilds that hold a fortress and want to say who they are."},
		{Flag: fortress.EnvFortressBless, On: fortress.BlessingEnabled(),
			Native: "A fortress manager sells no buff.",
			Now:    "The guild holding a fortress and its union can buy a blessing at the fortress manager: more damage, damage absorption, hit rate, parry rate or movement speed, by fortress. It costs the player gold and their guild points, one blessing runs at a time, and each has an hour of reuse.",
			Why:    "The later server's fortress blessing (#4980), so holding a fortress gives its members something to use."},
		{Flag: fortress.EnvFortressQuests, On: fortress.QuestsEnabled(),
			Native: "A fortress war pays nothing for what a player does in it.",
			Now:    "During a fortress war, destroying a tower, gate, fort stone, headquarters or flag pays skill experience to the player who dealt it the most damage. So do 10, 20 and 30 guards and 10, 30, 60 and 100 enemy players, which also pay a siege scroll. A party shares the experience, and each member nearby gets a scroll.",
			Why:    "The later server's siege quests (#4979), so attackers and defenders are paid for fighting and not only for holding the fortress."},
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
		muhanRule(),
		battleArenaRule(),
		styriaClashRule(),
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
			Now:    "Growth and Fellow pets use expansion gear and training in the open world, Forgotten World and Muhan wave defence. Gear can add up to 300% of base HP. Trained attacks still hit monsters only. Recovery kits heal a share of the pet's base HP for its level plus a share of its effective max HP, so a kit heals the same share at every level. Half the active gear HP bonus also applies to the base HP heal. For example, +100% HP gear increases that part by 50%. A fallen combat pet starts a 60-second owner-wide recovery timer and revives at 30% HP and MP.",
			Why:    petRule},
		{Flag: action.EnvFellowRiding, On: action.FellowRidingFromEnv(),
			Native: "A Fellow pet fights at your side; nobody rides one.",
			Now:    "A summoned Fellow can be ridden: it presents its saddle model and carries its rider at its own run speed, like a transport.",
			Why:    "The later client's Fellow riding (v1.696), admitted behind this switch; the original behaviour returns with one setting."},
		{Flag: action.EnvFellowLoadout, On: action.FellowLoadoutFromEnv(),
			Native: "Fellows use the original companion inventory.",
			Now: "Fellows can equip role gear and learn readied skills in their loadout window; Fellow levels 30, 60 and 90 add a role milestone. " +
				"An SP recovery amulet stores 80% of hunted skill EXP, up to 400,000, to withdraw later. Worn gear and stored skill EXP live in the Fellow's scroll: " +
				"a scroll holding stored skill EXP or its bound starter gear cannot be traded, stored, dropped or sold, and any worn gear keeps it from the merchant. " +
				"With Fellow riding on, a Fellow needs a saddle to be ridden.",
			Why: "The later client's Fellow equipment and skills (v1.696). The gear's scaling, the 10% equipment drop, the storage cap and the milestone timings are this server's own. " +
				"Turning the switch off leaves worn gear and stored skill EXP in the scroll until it is on again."},
		{Flag: action.EnvFellowEvolution, On: action.FellowEvolutionFromEnv(),
			Native: "Growth pets have no evolution service.",
			Now:    "A nearby stable keeper can evolve a living, dismissed growth pet into a Fellow. The service uses one potion and 50,000 gold. The pet keeps its name and level and starts at zero experience.",
			Why:    "The later client's Fellow evolution (v1.696). Activity Honor buys the potions."},
		{Flag: alchemy.EnvAlchemyBox, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvAlchemyBox)),
			Native: "Alchemy works in the classic window, and degree-12 equipment cannot be dismantled for its advanced materials.",
			Now:    "Alchemy opens in the tabbed Alchemy box (Manufacture, Strengthening, Disjoint, Dismantle); degree-12 equipment dismantles with an Advanced Destroyer Rondo.",
			Why:    "The later client's Alchemy box (v1.696), admitted behind this switch; the original behaviour returns with one setting."},
		{Flag: alchemy.EnvSocketAlchemy, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvSocketAlchemy)),
			Native: "Items have no sockets.",
			Now:    "A Magic Stone of Sockets makes a socket on a weapon or a chest piece, up to three. A socket stone fills one at a random level; a Destruction Rondo clears one and destroys its stone.",
			Why:    "The later client's socket alchemy (v1.188 rules, v1.696 stones), admitted behind this switch."},
		{Flag: alchemy.EnvCrafting, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvCrafting)),
			Native: "Nothing can be crafted.",
			Now:    "The jewelers of Jangan, Constantinople and Hotan teach recipes for socket stones: the three lower grades for free, the fourth for 80,000 gold. The Craft window makes them from alchemy elements and the Artisan's Magic Stones the same shops sell. Every piece has its own chance.",
			Why:    "The later client's crafting (v1.696), admitted behind this switch; it needs socket alchemy."},
		{Flag: alchemy.EnvJobEquipment, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvJobEquipment)),
			Native: "Hunters and thieves wear a job suit and nothing else of their own.",
			Now:    "Hunters and thieves have gear of their own, which counts while they wear the job suit. Every 100 points of Job Honor they keep pay one Shining Stone, when the shard runs Job Honor. The Craft window makes ten pieces in five grades from the stones. A Stone of Dismantling from the jewelers turns a piece back into some Shining Stones.",
			Why:    "The later client's job equipment (v1.696), admitted behind this switch."},
		{Flag: alchemy.EnvSiegeEngines, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvSiegeEngines)),
			Native: "A fortress gate or tower only falls to the attackers' own weapons.",
			Now:    "Attackers can bring a battering ram against the gate and a catapult against the guard towers. The fortress officials of Jangan and Hotan sell the two recipes for 500,000 gold, and the guild shops the five materials for 20,000 gold apiece; a machine takes ten of each and level 75. After one is built, its recipe waits three hours. A machine can only be called inside a fortress during its war, and leaves when the war ends.",
			Why:    "The later client's siege weapons (v1.696), admitted behind this switch."},
		{Flag: alchemy.EnvAwakenStones, On: alchemy.BoxEnabled(os.Getenv(alchemy.EnvAwakenStones)),
			Native: "Equipment keeps its degree.",
			Now:    "An Awaken Stone of the same degree turns equipment of the 11th degree or higher into the next degree's. A success removes everything on the item but its socket stones; a failure destroys only the stone.",
			Why:    "The later client's item upgrade (v1.696), admitted behind this switch."},
		{Flag: simulation.EnvDailyQuestManagers, On: dailyManagersOn, Native: "No town has a Daily Quest Manager.", Now: "Wei Yan (Jangan), Bai Man (Donwhang), Dasra (Hotan), Asshur (Constantinople) and Senlaf (Samarkand) stand in town and greet you; their daily quests follow SRO_DAILY_QUESTS.", Why: "The later client's Daily Quest Managers (v1.696), admitted behind this switch; the original town returns with one setting."},
		{Flag: quest.EnvRoad, On: quest.RoadEnabled(), Native: "No Road to 100 contracts.", Now: "At levels 90 to 99 see Dasra in Hotan. Each chapter pays 40% of its listed level and skill EXP once. Hunt in Jangan Cave B3 or B4 solo or with a party. Your first Job War hunter base or thief sale today can finish one open chapter instead.", Why: "A short session can advance a character without a daily streak."},
		{Flag: quest.EnvDailyQuests, On: dailyQuestsOn, Native: "The Daily Quest Managers offer no quest.", Now: "The Daily Quest Managers offer daily quests: each can be done once per real day and pays experience, skill points and Activity Honor (when the shard runs it).", Why: "A port-only daily-quest table, admitted behind this switch (it needs the managers); the original managers return with one setting."},
	}
}

/*
================
siegeDungeonRule

Use the manager's readiness check so a shard with the switch on but
no cave map never advertises an entrance it cannot serve (#6794).
================
*/
func siegeDungeonRule(items *action.Runtime) publicstats.Rule {
	rule := publicstats.Rule{
		Flag:   siegedungeon.Env,
		On:     siegedungeon.Enabled() && items.SiegeDungeonServed(),
		Native: "The fortress manager offers no Cave of Discipline.",
	}
	if !rule.On {
		rule.Now = rule.Native
		return rule
	}
	cfg := siegedungeon.Config()
	rule.Now = fmt.Sprintf("The holding guild and its union can enter the Cave of Discipline at the fortress manager. "+
		"A fortress can open it up to %d times a day. First entry per run costs you %s gold and your guild %s guild points. "+
		"Re-entry to the same run is free.", cfg.DailyCreationLimit, groupedGold(cfg.EntryGold), groupedGold(int64(cfg.EntryGuildPoints)))
	rule.Why = "The later fortress dungeon gives the defending alliance a group hunt between wars."
	return rule
}
