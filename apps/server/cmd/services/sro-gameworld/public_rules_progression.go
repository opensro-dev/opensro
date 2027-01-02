/*
===========================================================================

public_rules_progression.go - the progression and economy rows of the public rules page

One run of the "Original vs OpenSRO" list, in the page's display order
(public_rules.go joins the runs). Progression and economy: storage and pet pages, the beta growth and drop rates, masteries, unique loot, silk, the shops and the Item Mall, alchemy and the caravan rules.

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"time"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/macro"
	"opensro.online/server/internal/game/magiccube"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/tombbox"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/climate"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// strIntBuildRule: who may hurt which copy (monster.MonsterRef.AttackRefused).
const strIntBuildRule = "A strictly physical character can damage the STR copy only; everyone else, balanced characters included, can damage the INT copy only."

/*
================
progressionRules

The rows in display order, each read through the function the game
reads its setting with.
================
*/
func progressionRules(settings *tunables.Settings) []publicstats.Rule {
	// The boot refuses a malformed unique tuning, so the zero values here
	// are what a running shard with the settings empty means.
	uniqueLootDegree, uniqueSealChances, _ := progression.UniqueTuningFromEnv()
	silkRate, _ := action.BetaSilkFromEnv()
	silkActiveOnly, _ := action.BetaSilkActiveOnlyFromEnv()
	silkPresence, _ := action.BetaSilkPresenceFromEnv()
	earnedTradable, _ := action.EarnedSilkTradableFromEnv()
	stackSizes, _ := enterworld.StackSizesFromEnv()
	alchemyRates, _ := alchemy.ReinforceRatesFromEnv()
	alchemyMaxPlus, _ := alchemy.ReinforceMaxPlusFromEnv()
	teamDeathRevive, _ := action.TeamDeathReviveFromEnv()
	noAssimilation, _ := alchemy.NoAssimilationFromEnv()
	stoneCheckFirst, _ := alchemy.StoneCheckFirstFromEnv()
	banditCap, _ := caravan.BanditCapFromEnv()
	dropMix, _ := progression.BetaDropMixFromEnv()
	growth := progression.BetaGrowthFromEnv()
	rebuild, _ := betaRebuildPolicy()
	betaMastery, _ := progression.BetaMasteryFromEnv()
	betaMasteryNow := "The native race-specific mastery totals apply."
	if betaMastery > 0 {
		betaMasteryNow = fmt.Sprintf("Every character may train masteries up to a total of %d; each mastery's own limits stay.", betaMastery)
	}
	betaMasteryEarly, _ := enterworld.BetaMasteryEarlyFromEnv()
	levelCap, _ := progression.LevelCapFromEnv()
	mobLevelClampOn, _ := monster.MobLevelClampFromEnv()
	shopGoods, _ := commerce.ExtraGoodsFromEnv()
	janganAlchemyOn, _ := commerce.JanganAlchemyShopActiveFromEnv()
	// The elixirs leave the smith for the grocer while the regrouped
	// Jangan alchemy shop is in force (alchemyshop.go, #1850).
	elixirDropsNow := "Elixirs no longer drop; the Jangan blacksmith sells them for 1,000,000 gold."
	if janganAlchemyOn {
		elixirDropsNow = "Elixirs no longer drop; Jangan's grocer, OpenSRO Alchemy - Jangan, sells them for 1,000,000 gold."
	}
	goldSinkHour, _ := commerce.GoldSinkHourFromEnv()
	xlPotionsOn, _ := commerce.TownXLPotionsFromEnv()
	aboveDegree9GoodsOff, _ := commerce.AboveDegree9GoodsOffFromEnv()
	petPages, _ := companion.PetInventoryPagesFromEnv()
	storagePages, _ := storagePagesFromEnv()
	mallGoods, _ := commerce.MallExtraGoodsFromEnv()
	mallCategoriesOn, _ := commerce.MallCategoriesFromEnv()
	mallP2WScrollsOff, _ := commerce.MallP2WScrollsOffFromEnv()
	mallPowerItemsOff, _ := commerce.MallPowerItemsOffFromEnv()
	earnGoods, _ := commerce.HonorEarnGoodsFromEnv()
	pricing := mallPricingFromEnv()
	rondoNow := "is listed for silk"
	silkNow := "Silk still buys convenience and looks"
	if pricing.converts() {
		rondoNow = "is listed for Activity Honor and gold"
		silkNow = "Silk buys wardrobe items, stall booths and global chat"
		if pricing.rate.CosmeticBalloons {
			silkNow += " as well as cosmetic balloons"
		}
		if silkPetsSold() {
			silkNow += ", plus account-bound pets, mounts and trade transports"
		}
		silkNow += ". F10 shows which other packages cost gold or Activity Honor"
	}
	nasrunDropsOn := nasrun.UniqueDropsEnabled(os.Getenv)
	nasrunMallNow := "The Item Mall lists Spirits and extension gear, and with SRO_MALL_CATEGORIES on also the authored Sabakun's Jewel offer."
	nasrunRewards := "Eligible contributors roll separately for a Devil's Spirit and Sabakun's Jewel."
	if nasrunDropsOn {
		nasrunMallNow = "Hunt eligible uniques for Spirits and Sabakun's Jewel."
		if honor.Enabled(os.Getenv(honor.EnvEnabled)) {
			nasrunMallNow += " The Honor Shop also sells both."
			nasrunRewards += " These kills also pay spendable Activity Honor. The Honor Shop sells bound Spirits and jewels, plus seven days of extension gear for Honor or gold."
		}
	}
	nasrunGearNow := " The Item Mall keeps only the extension gear on its Nasrun Others shelf."
	if mallPowerItemsOff {
		nasrunGearNow = ""
	}
	p2wStillSold := "the EXP boosters and the reverse return and high-speed return scrolls are still sold"
	if mallPowerItemsOff {
		p2wStillSold = "the reverse return and high-speed return scrolls are still sold"
	}
	alchemyMaxPlusNow := fmt.Sprintf("The native +%d reinforcement ceiling applies.", alchemy.NativeReinforceCeiling)
	if alchemyMaxPlus > 0 {
		alchemyMaxPlusNow = fmt.Sprintf("Reinforcement stops at +%d.", alchemyMaxPlus)
	}
	return []publicstats.Rule{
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
			Why:    "Fast early levels, then a steadier climb toward the current level cap."},
		{Flag: progression.EnvBetaQuestBands, On: growth.Enabled && os.Getenv(progression.EnvBetaQuestBands) != "",
			Native: "Quest rewards follow normal growth.",
			Now:    "Ordinary quests use their own experience rates. Road to 100 chapters pay the fixed amounts in the journal.",
			Why:    "Faster hunting does not multiply a saved quest reward."},
		{Flag: progression.EnvBetaDropMix, On: progression.BetaGrowthFromEnv().Enabled && dropMix != nil,
			Native: "Every kind of item drops at the retail rate.",
			Now:    "Each item kind has its own beta drop rate; by default equipment keeps the raised rate while potions, pills, scrolls, arrows and alchemy materials drop at the retail rate.",
			Why:    "So raised drops bring gear rather than a floor of potions."},
		{Flag: progression.EnvBetaSkillExpRate, On: growth.Enabled,
			Native: "Skill experience comes at the retail rate.",
			Now:    fmt.Sprintf("Skill experience comes %d times as fast on top of the level rate.", growth.SkillExpRate),
			Why:    "Testers can train skills without long grinding."},
		{Flag: progression.EnvHuntSkillFloor, On: growth.Enabled && growth.HuntSkillFloor > 0,
			Native: "Hunting has no minimum skill EXP multiplier.",
			Now:    fmt.Sprintf("From level %d, the total hunting Skill EXP multiplier is at least x%d. Type /sp in All chat to check your rate privately. Every %d Skill EXP gives 1 SP.", progression.LevelCap, growth.HuntSkillFloor, progression.SkillExpPerSP),
			Why:    "Keep training affordable as the leveling pace slows."},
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
		{Flag: envRebuild, On: rebuild,
			Native: "Mastery budgets apply from character creation.",
			Now:    fmt.Sprintf("Chinese characters share a %d mastery limit. Europeans get twice their level, up to 240. Early builds above budget get all spent skill points back and a bound Stat Recall scroll. If your bag is full, leave a slot free for the next restart.", progression.TotalMasteryCapChina),
			Why:    "Everyone plays under the same limit. Builds within budget stay intact."},
		{Flag: progression.EnvBetaMastery, On: betaMastery > 0,
			Native: nativeMasteryTotals,
			Now:    betaMasteryNow,
			Why:    "Testers can try every mastery tree on one character."},
		{Flag: enterworld.EnvBetaMasteryEarly, On: betaMasteryEarly && betaMastery == 0,
			Native: nativeMasteryTotals,
			Now: fmt.Sprintf("Characters created before %s keep the beta's total of %d; characters created since use the native totals.",
				enterworld.EarlyBetaCutoff.Format("2 January 2006"), enterworld.EarlyBetaMasteryCap),
			Why: "Early testers trained past the native totals; they keep training, and new characters start native."},
		{Flag: progression.EnvBetaSealRates, On: progression.BetaSealRatesFromEnv().Enabled(),
			Native: "Each Seal of Star, Moon and Sun drops at the rare rate, and degree-9 Star and Moon only from monsters of level 76 to 85.",
			Now:    "Seals of degrees 1 to 8 drop up to three times as often; at degrees 9 and 10 Star drops up to three times and Moon up to twice as often, Sun as before, and degree-9 Star and Moon also from monsters of level 86 to 94.",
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
			Now:    "Every unique the server announces can leave up to two Magic Pop tickets, in a dungeon too. A dungeon boss it does not announce can leave one.",
			Why:    "Owner-approved for the beta, so every unique kill can pay a ticket; the original returns with one setting."},
		{Flag: progression.EnvUniqueMaxLevelLoot, On: progression.UniqueRulesFromEnv().MaxLevelLoot,
			Native: "A unique's equipment is rolled from the table of the unique's own level.",
			Now:    "Every unique's equipment rolls at the level cap's degree: degree 9 at cap 90, 10 at cap 100, 11 at cap 110, whatever the unique's own level, and its ordinary pieces take the top strength tier.",
			Why:    "Opt-in beta tuning, so every unique pays the cap's table; off keeps the native equipment table for every unique."},
		{Flag: loot.EnvHighLevelSeals, On: loot.HighLevelSealsEnabled(),
			Native: "Monsters above level 94 never drop sealed (SoX) equipment: no rare row exists past level 94.",
			Now: "Monsters of level 91-94 can drop their degree-10 Seal of Moon beside the Seal of Star, and monsters of level 95-110 can drop the Seal of Star and Moon of the degree their level drops, " +
				"at up to the level-94 rate (about 0.27% of equipment drops). This field bonus adds no Seal of Sun drops.",
			Why: "Opt-in tuning so the endgame field has a seal roll; off keeps the native table."},
		{Flag: progression.EnvUniqueSealDrops, On: progression.UniqueRulesFromEnv().SealDrops,
			Native: "A unique drops sealed (SoX) equipment only from its ordinary rare roll, without a guaranteed seal reward.",
			Now:    "Every unique kill can leave a Seal of Star of the top degree, and a Seal of Moon on up to one kill in five. A Seal of Sun can drop at up to the unique's own chance: Tiger Girl and Cerberus 1%, Captain Ivy and Uruchi 5%, Isyutaru 8%, Lord Yarkan 10%, Demon Shaitan 15%, the White Viper 50% and the Black Viper 25% (STR and INT copies alike); other uniques guarantee no Sun. A unique whose Sun beats the one-in-five Moon gets a Moon at up to 5 points above its Sun instead: the White Viper up to 55%, the Black Viper up to 30%.",
			Why:    "Opt-in beta tuning to reward competition for uniques; off keeps ordinary rare rolls without a guaranteed seal reward."},
		{Flag: progression.EnvUniqueHighLevelSun, On: progression.UniqueRulesFromEnv().SealDrops && progression.UniqueRulesFromEnv().HighLevelSun,
			Native: "A unique drops sealed (SoX) equipment only from its ordinary rare roll, without a guaranteed seal reward.",
			Now:    "Every field unique of level 93 or more that has no Seal of Sun chance of its own (Ghost Sereness, the four beasts, Flame Master and the like) can leave a Seal of Sun on up to 5% of kills, one in twenty.",
			Why:    "Owner-chosen (2026-12-17): the top uniques paid no degree-10 Sun while a level-20 one did; off leaves the Sun to the listed uniques."},
		fieldSunPublicRule(),
		{Flag: progression.EnvUniqueLootDegree, On: uniqueLootDegree > 0,
			Native: "A unique's equipment is rolled from the table of the unique's own level.",
			Now:    fmt.Sprintf("Every unique's equipment and seals roll at degree %d, whatever the level cap.", uniqueLootDegree),
			Why:    "Owner-chosen for this release (2026-12-06); the cap's degree returns with one setting."},
		{Flag: progression.EnvUniqueSealChances, On: uniqueSealChances.Named,
			Native: "A unique drops sealed (SoX) equipment only from its ordinary rare roll, without a guaranteed seal reward.",
			Now:    fmt.Sprintf("Every unique kill can leave a Seal of Moon at up to %d%% and a Seal of Sun at up to %d%%, the same for every unique; these replace the Moon and Sun chances above.", uniqueSealChances.Moon, uniqueSealChances.Sun),
			Why:    "Owner-chosen for this release (2026-12-06); the shipped chances return with one setting."},
		strIntUniquesPublicRule(),
		{Flag: progression.EnvBetaShopOnlyDegree9, On: progression.BetaShopOnlyDegree9FromEnv().Enabled(),
			Native: "Monsters drop magic stones and attribute stones of every degree; Lucky Powder never drops.",
			Now:    shopOnlyNow(commerce.ShopOnlyFromEnv().Degree10()),
			Why:    "Beta balance: the top alchemy degree is bought with gold."},
		{Flag: progression.EnvElixirDropsOff, On: progression.ElixirDropsFromEnv().Off(),
			Native: "Monsters drop elixirs.",
			Now:    elixirDropsNow,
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
		{Flag: nasrun.Env, On: nasrun.Enabled(os.Getenv(nasrun.Env)), Native: "Avatar storage holds four avatars: hat, dress, attachment and flag.", Now: "A fifth avatar socket holds a Devil's Spirit. " + nasrunMallNow, Why: "Optional port-only step toward the later Devil's Spirit (#3456)."},
		{Flag: nasrun.UniqueDropsEnv, On: nasrunDropsOn,
			Native: "The later Item Mall sells Devil's Spirits; uniques award no Spirit tokens or lucky drops.",
			Now:    nasrunRewards + nasrunGearNow,
			Why:    "Owner decision (#4360): the Devil's Spirit and Sabakun's Jewel come from uniques and their tokens, not the mall."},
		{Flag: tombbox.Env, On: tombbox.Enabled(os.Getenv(tombbox.Env)), Native: "The Ch'in Tomb's second floor holds no treasure box, and no monster drops the boxes' keys.", Now: "Four treasure boxes stand on the tomb's second floor. Tomb monsters can drop their keys, and a key opens its box for gold, potions, a recipe, a top-degree item, damage or guards.", Why: "The v1.150 client defines the boxes, keys and talk; the later client removed the boxes (#4810)."},
		{Flag: gearexchange.Env, On: gearexchange.Enabled(os.Getenv(gearexchange.Env)), Native: "Clothing and jewelry made for another race or gender can only be sold or traded.", Now: "A town's protector trader swaps clothing or jewelry in your bag for the same piece made for your race and gender. Plus, blue options and stat percentages stay. The gold fee follows what active players hold; Moon costs two times and Sun four times the Star fee, and lower levels and pieces without a seal pay less.", Why: "A drop for the wrong character stays useful, and the fee takes gold out of the game."},
		{Flag: magiccube.Env, On: magiccube.Enabled(os.Getenv(magiccube.Env)), Native: "The game has no Magic Cube: elixirs stay in the bag.", Now: "The Item Mall sells sixteen Magic Cubes that hold matching elixirs (weapon, armor, accessory or shield); a cube refuses sale or consignment while it holds any, and dropping, trading or stalling one keeps its elixirs with it.", Why: "Optional port-only step toward the later Magic Cube (#3906)."},
		{Flag: macro.Env, On: macro.Enabled(os.Getenv), Native: "The game has no macro window: only the v1.150 auto-potion.", Now: "The server keeps each character's SRO Macro settings (auto-potion, auto-skill and auto-hunt) and their on/off states, and returns them at every login.", Why: "Optional port-only step toward the later official SRO Macro (#3907)."},
		{Flag: action.EnvSarinExtended, On: action.SarinExtended() && monster.QinShiTombFromEnv(), Native: "The Sarin gate opens twice daily for ten minutes.", Now: "Enter floor 5 at 05:00, 11:00, 17:00 or 23:00 UTC. Each opening lasts 20 minutes.", Why: "More time zones can join the same scheduled fight."},
		{Flag: action.EnvMagicPopTransfer, On: action.MagicPopTransferEnabled(), Native: "No private transfer of bound Magic POP gear.", Now: "Deposit eligible Magic POP seal equipment in personal storage. Another character on this account can withdraw and confirm permanent binding. This spends the one Market sale. The depositor can take it back for free.", Why: "Move a prize privately without risking another buyer."},
		{Flag: commerce.EnvTransportTiers, On: commerce.TransportTiersEnabled(), Native: "One Honor price for premium carts.", Now: "Ordinary F10 haulers cost gold. Faster or scaling variants cost gold plus 2 or 3 Activity Honor. Stable stock is unchanged.", Why: "Start trading for gold and earn better transports."},
		{Flag: commerce.EnvStyleShop, On: commerce.StyleShopEnabled(), Native: "Original skin scroll and firework offers.", Now: "At F10 the skin change scroll costs 150 Silk. Spin, Star Shower and Cross Star fireworks cost 2 Silk each. All four bind to your character.", Why: "Spend Silk on appearance and celebrations."},
		{Flag: commerce.EnvMallSilkPets, On: silkPetsSold(), Native: "The Item Mall sells pets and mounts for small Silk prices.", Now: "The F10 pets, mounts and trade transports sold for gold and Honor can also be bought with Silk. A pickup pet costs 500, an attack or Fellow pet 1,000, a mount scroll 75 and a transport 5 to 75. The Silk copy is account-bound.", Why: "Give saved Silk something lasting to buy."},
		{Flag: action.EnvMagicPopChoice, On: action.MagicPopChoiceEnabled(), Native: "Magic POP filters prizes by your character.", Now: "Choose China or Europe before selecting a Magic POP prize. Odds and equipment requirements stay the same.", Why: "Pick the right prize for another build."},
		{Flag: action.EnvMagicPopDirectTrade, On: action.MagicPopDirectTradeEnabled(), Native: "Bound Magic POP gear cannot be offered directly.", Now: "Trade marked Magic POP " + resaleSeals("or") + " gear once. Both players confirm the prize binds to the receiving account. This uses the same transfer as a Market sale or sibling claim.", Why: "Gift, swap or sell a prize to the player you choose."},
		{Flag: action.EnvMagicPopSunAccountBound, On: action.MagicPopSunAccountBound(), Native: "Magic POP hands out no Seal of Sun.", Now: "Seal of Sun gear won from Magic POP is account-bound. Share it through personal storage; it cannot be traded or sold on the Market. Star, Moon, monster drops and Sun gear won before this rule are unchanged.", Why: "Players voted for it on 2026-12-24."},
		{Flag: sookarena.Env, On: sookarena.Enabled(os.Getenv(sookarena.Env)), Native: "Event So-ok offers no solo survival arena.", Now: "Three entries per account per UTC day, five stages and checkpoint chests. Waves give 5x EXP/SP. Bosses have 5% field HP and give 25% of field EXP/SP. With earned Magic Pop cards enabled, the chest can include up to 2 bound cards at stage 1, 4 at stage 2, 6 at stage 3, 8 at stage 4 and 10 at stage 5. Continuing replaces the previous chest.", Why: "Optional port-only survival event."},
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
		{Flag: action.EnvBetaSilkPresence, On: silkRate > 0 && silkPresence,
			Native: "Silk is bought for the account.",
			Now:    "The hourly silk runs at full speed while a person plays: the game notices your mouse and keys (it sends counts, never what you type or where you click). Time with nobody at the keyboard, a scripted browser or the Auto Hunt macro switched on earns a quarter of the silk.",
			Why:    "Owner decision (2026-12-11): bots sent game commands all day and earned as much silk as players; they still earn, at a quarter."},
		{Flag: action.EnvEarnedSilkTradable, On: earnedTradable,
			Native: "Item Mall purchases are bound to the account.",
			Now:    "Regular Silk purchases spend Earned Silk first. Eligible goods can be traded when paid entirely with Earned Silk. The Monkey and pickup renewal always bind to the purchasing character. Check the binding notice before confirming.",
			Why:    "Starter and granted Silk cannot be converted into tradable goods."},
		{Flag: envBetaPremiumBridge, On: betaPremiumBridgeEnabled(),
			Native: "Premium is obtained through the regular shop.",
			Now:    "At the December Honor changeover, each existing account with a free personal storage slot received one four-week Premium Gold Time PLUS. Full warehouses were skipped. The gift does not repeat on login or restart.",
			Why:    "This one-time gift gives players time to earn their first renewal. Regular prices stay the same."},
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
		{Flag: action.EnvStorageTakeAll, On: action.StorageTakeAllFromEnv(),
			Native: "An open warehouse, personal or guild, is emptied by hand, one drag at a time.",
			Now:    "Withdraw All and Deposit All buttons beside an open warehouse's own sort button move every item the one way or the other, one ordinary storage move at a time, same as a drag. Depositing the whole bag into a guild warehouse asks first.",
			Why:    "A convenience the original never had; it stays off unless the shard turns it on."},
		{Flag: action.EnvReverseReturnParty, On: action.ReverseReturnPartyFromEnv(),
			Native: "Reverse Return Scrolls cannot take you directly to a party member.",
			Now:    "A Reverse Return Scroll can take you to an eligible party member.",
			Why:    "The later client offers party travel. Shards can leave it off to keep scouting important during Unique hunts."},
		{Flag: action.EnvReverseReturnLimits, On: action.ReverseReturnLimitsFromEnv(),
			Native: "A reverse return works in battle and has no reuse time.",
			Now:    "A reverse return cannot start until 20 seconds after the last hit you gave or took. After one, the next waits 30 seconds, and a map location waits 1 minute. The waits are per character and keep running while you are offline.",
			Why:    "Unlimited jumps made scouting Uniques and escaping a lost fight free; the original rule returns with one setting."},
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
		{Flag: commerce.EnvShopGoldSinks, On: goldSinkHour > 0,
			Native: "The Immortal and Astral stones of degrees 1-8 and the HP and MP +1000 and +2000 instant potions are Item Mall goods, and Lucky Powder costs 54,469 gold.",
			Now: fmt.Sprintf("NPC shops sell them for gold, priced in hours of median level 80-90 income (%s gold an hour): "+
				"the stones (Immortal %s to %s gold, Astral twice that) at Jangan's alchemy stones, the instant potions at every herbalist (+1000 for %s, +2000 for %s). "+
				"Degree-9 Lucky Powder costs %s gold in every shop, half an elixir.",
				groupedGold(int64(goldSinkHour)), goldSinkGold(goldSinkHour, "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_01"),
				goldSinkGold(goldSinkHour, "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_08"), goldSinkGold(goldSinkHour, "ITEM_MALL_HP_INC_1000_POTION"),
				goldSinkGold(goldSinkHour, "ITEM_MALL_HP_INC_2000_POTION"),
				goldSinkGold(goldSinkHour, "ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_09")),
			Why: "Wave 1 \"Earn, Don't Buy\": power is earned, not bought; gold buys reinforcement, and pricing in hours keeps it right after every drop retune."},
		{Flag: commerce.EnvJanganAlchemyShop, On: janganAlchemyOn,
			Native: "Jangan's grocer is Grocery Trader Jinjin, her alchemy goods share one tab, and the smith sells the elixirs.",
			Now:    "Jangan's grocer is OpenSRO Alchemy - Jangan: elixirs and powders, attribute stones, alchemy stones and degree-10 stones (at the degree-9 prices) on four tabs of their own, the elixirs moved from the smith.",
			Why:    "A player's request: one alchemy shop in Jangan."},
		{Flag: commerce.EnvTownXLPotions, On: xlPotionsOn,
			Native: "Each town's potion merchant sells its own HP and MP sizes; X-Large potions sell only in Hotan, and Jangan's universal pills end at medium.",
			Now:    "Jangan, Donwhang, Constantinople and Samarkand also sell X-Large HP and MP potions at Hotan's price of 900 gold, and Jangan the large universal pill at 150 gold.",
			Why:    "The owner's convenience set: the endgame potions in every town."},
		{Flag: commerce.EnvMallExtraGoods, On: len(mallGoods) > 0,
			Native: "The Item Mall lists the v1.150 goods.",
			Now:    "It also lists avatar outfits the client ships but its mall never listed.",
			Why:    "Beta balance: the outfits were already in the game data."},
		{Flag: commerce.EnvMallCategories, On: mallCategoriesOn,
			Native: "The Item Mall's categories are the v1.150 shops: Expendables, Avatar, Pet, Premium and Alchemy.",
			Now:    "A HOT shop joins them with Halloween exclusives and recommended goods, Premium and Alchemy gain tabs of their own, and the Destroyer Rondo " + rondoNow + ".",
			Why:    "Owner ask (#3257): the later mall's shape. It is the v1.696 client's own layout (#3916), so it stands by default; SRO_MALL_CATEGORIES=off is the operator opt-out back to the shipped mall."},
		{Flag: commerce.EnvMallP2WScrollsOff, On: mallP2WScrollsOff,
			Native: "The Item Mall sells damage increase and absorption scrolls, resurrection scrolls and the instant return scroll.",
			Now:    "The Item Mall no longer sells the combat and resurrection scrolls or the armor gender switch tools. The resurrection scrolls sell for gold at the herbalists (the gold sinks), uniques drop the 10% damage scrolls (the drop rows), and the 20% scrolls and the gender tools are gone. Ones a player already owns still work; " + p2wStillSold + ".",
			Why:    "Owner decision (2026-11-28): silk must not buy a combat edge. The high-speed return scroll came back (owner, 2026-11-30): a faster trip to town is no combat edge. The gender switch tools left too (owner, 2026-12-06): silk must not replace farming a set. The resurrection and 10% damage scrolls came back as gold goods and loot, never for honor (owner, 2026-12-10): honor that buys damage would pay the fights' winners twice."},
		{Flag: commerce.EnvMallPowerItemsOff, On: mallPowerItemsOff,
			Native: "The Item Mall sells reinforcement stones, runes, instant potions, Gacha Cards, growth pets, premium and time tickets and EXP boosters for silk.",
			Now:    "NPCs sell reinforcement stones and instant potions for gold. Earn Gacha Cards, growth pets and tickets through play. " + silkNow + ", and items a player already owns keep working.",
			Why:    "Wave 1 \"Earn, Don't Buy\": power and growth speed are earned in the game, not bought with silk."},
		{Flag: commerce.EnvHonorEarnGoods, On: len(earnGoods) > 0,
			Native: "Gacha Cards, premium and time tickets, EXP boosters, pets, rides and transports are Item Mall goods.",
			Now:    "Open the Item Mall (F10) for Honor goods. Only marked rewards allow one gold Market sale. Prices cover the entire pack. Some items also require gold. Each account can buy up to 3 Gacha Cards and each character up to 2 booster uses per Honor day, across all packs. The storage keeper’s Honor Shop carries the remaining offers. Sealed weapons come from drops and Magic POP.",
			Why:    "Wave 1 \"Earn, Don't Buy\": honor is earned only by playing and is per character, so neither silk nor an alt account can buy power."},
		{Flag: action.EnvNameChangeScroll, On: action.NameChangeScrollFromEnv(),
			Native: "A character's name never changes.",
			Now:    "The Item Mall sells a name-change scroll for " + pricing.priceText(action.NameChangePriceSilk) + "; the new name applies at the next login, renames cool down for 30 days, and the old name stays reserved for 90 days.",
			Why:    "Owner decision (#1689): a paid, rate-limited way to fix a name."},
		{Flag: commerce.EnvStatResetScroll, On: commerce.ResetScrollEnabledFromEnv(commerce.ResetScrolls[commerce.StatReset]),
			Native: "Stat points come back only through the level-tier recall scrolls.",
			Now:    "The Item Mall sells a Stat Recall (All Levels) for " + pricing.priceText(commerce.ResetScrolls[commerce.StatReset].Silk) + ": every stat point you spent comes back, at any level.",
			Why:    "Owner decision (2026-11-21): one stat reset for every level."},
		{Flag: commerce.EnvSkillResetScroll, On: commerce.ResetScrollEnabledFromEnv(commerce.ResetScrolls[commerce.SkillReset]),
			Native: "Skill and mastery points come back one rank at a time, for gold and restoration potions.",
			Now:    "The Item Mall sells a Scroll of Skill Restore for " + pricing.priceText(commerce.ResetScrolls[commerce.SkillReset].Silk) + ": every skill is forgotten, every mastery goes back to 0 and every spent point comes back.",
			Why:    "Owner decision (2026-11-21): a full build change for silk."},
		{Flag: commerce.EnvWeaponSwitchScroll, On: equipSwitchOn(commerce.EnvWeaponSwitchScroll),
			Native: "A weapon keeps its kind for good.",
			Now:    "The Item Mall sells a weapon switch scroll for " + pricing.priceText(commerce.EquipSwitchScrolls[commerce.SwitchWeapon].Silk) + ": use it on a weapon in the bag to turn it into another kind, Chinese or European, of the same degree, grade and seal; its plus and blue options are kept.",
			Why:    "Owner decision: try another build without farming the weapon again."},
		{Flag: commerce.EnvArmorSwitchScroll, On: equipSwitchOn(commerce.EnvArmorSwitchScroll),
			Native: "Armor and shields keep their race for good.",
			Now:    "The Item Mall sells an armor switch scroll for " + pricing.priceText(commerce.EquipSwitchScrolls[commerce.SwitchArmor].Silk) + ": use it on armor or a shield in the bag to turn it into the same piece of the other race (robe and garment, light armor and protector, heavy armor and armor); its plus and blue options are kept.",
			Why:    "Owner decision (2026-11-21): change race without farming the gear again."},
		{Flag: commerce.EnvAccessorySwitchScroll, On: equipSwitchOn(commerce.EnvAccessorySwitchScroll),
			Native: "Accessories keep their race for good.",
			Now:    "The Item Mall sells an accessory switch scroll for " + pricing.priceText(commerce.EquipSwitchScrolls[commerce.SwitchAccessory].Silk) + ": use it on an earring, necklace or ring in the bag to turn it into the same accessory of the other race; its plus and blue options are kept.",
			Why:    "Owner decision (2026-11-21): change race without farming the gear again."},
		{Flag: simulation.EnvBetaPlayerMap, On: simulation.BetaPlayerMapEnabled(),
			Native: "The world map shows only your own position.",
			Now:    "The world map also shows other players.",
			Why:    "Helps testers find each other on a small shard."},
		{Flag: transport.EnvAccountMultiWorld, On: transport.AccountMultiWorldEnabled(),
			Native: "An account has one character in the world at a time; a second login is refused.",
			Now:    "Each browser tab can play a different character of the same account at once.",
			Why:    "Players can play several of their characters together."},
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
		{Flag: alchemy.EnvStoneCheckFirst, On: stoneCheckFirst,
			Native: "A magic stone the item cannot take is still used up when the attempt fails.",
			Now:    "A magic stone the item cannot take is refused at once and is not used up.",
			Why:    "Players lost stones to attempts that could never work; the original rule returns with one setting."},
		{Flag: caravan.EnvBanditCap, On: banditCap > 0,
			Native: "A caravan ambush has as many bandits as its cargo's value calls for, with no limit.",
			Now:    fmt.Sprintf("At most %d bandits per ambush.", banditCap),
			Why:    "A full load drew dozens of bandits at once; the cap keeps an ambush fightable."},
		{Flag: caravan.EnvStarAmbush, On: caravan.StarAmbushFromEnv(),
			Native: "A caravan ambush has one bandit per cargo star, sometimes one more, and rarely twice as many.",
			Now:    "An ambush is fixed by the cargo's stars: 1 star 2 bandits, 2 stars 3, 3 stars 4, 4 stars 7, 5 stars 10.",
			Why:    "Requested for the beta so a bigger cargo draws a clearly bigger ambush; the original returns with one setting."},
		{Flag: caravan.EnvAmbushOff, On: caravan.AmbushOffFromEnv(),
			Native: "A loaded trade transport on a battlefield draws the native thief or hunter ambush pack.",
			Now:    "The native trade caravan ambush pack is not spawned.",
			Why:    "Lets a trade run go ahead without the native ambush pack; the original returns with one setting."},
		{Flag: monster.EnvMobLevelClamp, On: mobLevelClampOn,
			Native: "Every monster keeps its own level, hit points, defence, attack and rewards, however high its level.",
			Now: fmt.Sprintf("Ordinary monsters above the level cap (%d) stand at level %d. Their hit points, defence, attack, parry, evasion, hit rate and EXP drop by the growth a typical monster gains over the levels they lost, so each keeps its own character, and they keep 1%% more per level they lost (at most 20%%) on hit points, defence, attack and EXP. They drop what a level-%d monster drops, plus their own special items.",
				levelCap, levelCap-1, levelCap-1),
			Why: "Owner request: the higher monsters match the level gap while staying a little stronger; the original returns with one setting."},
		{Flag: monster.EnvJobMonsterSpeed, On: monster.JobMonsterSpeedFromEnv(),
			Native: "Thief and hunter monsters move at their original speed.",
			Now:    "Thief and hunter monsters walk and run 30% faster.",
			Why:    "Requested for the beta so job ambushes keep up with a transport; the original returns with one setting."},
	}
}

/*
================
goldSinkGold

A gold sink's price, grouped, at the shard's hour.
================
*/
func goldSinkGold(hour uint64, codename string) string {
	return groupedGold(int64(commerce.GoldSinkPrice(hour, codename)))
}

/*
================
shopOnlyNow

The shop-only rule's text: degree 10 joins degree 9 while the shop
sells it (progression/shoponly.go).
================
*/
func shopOnlyNow(degree10 bool) string {
	if degree10 {
		return "Degree-9 and degree-10 magic stones, attribute stones and Lucky Powder no longer drop; Jangan's alchemy shop sells them, and every town's grocer sells the Lucky Powder."
	}
	return "Degree-9 magic stones and attribute stones no longer drop; Jangan's smith and grocer sell them, and every town's grocer sells degree-9 Lucky Powder."
}

// nativeMasteryTotals is the native total-mastery rule, as the server
// enforces it (progression.NativeMasteryLimit).
var nativeMasteryTotals = fmt.Sprintf("The total of all mastery levels is capped at %d for Chinese characters and at twice the level, up to %d, for Europeans.",
	progression.TotalMasteryCapChina, progression.TotalMasteryCapEuropeCeiling)

/*
================
strIntUniquesPublicRule

The STR and INT copies of the field uniques (SRO_STR_INT_UNIQUES): only for
events, in place of some of the normal field spawns, or beside all of them.
================
*/
func strIntUniquesPublicRule() publicstats.Rule {
	where := monster.StrIntUniquesFromEnv()
	rule := publicstats.Rule{Flag: monster.EnvStrIntUniques, On: where != monster.StrIntOff,
		Native: "Each field unique spawns once per species: one Tiger Girl, one Cerberus, one Uruchi, and so on.",
		Now:    "Events can spawn Tiger Girl, Cerberus, Captain Ivy, Uruchi, Isyutaru, Lord Yarkan, Demon Shaitan and many other bosses, such as Selket, Seth and Baal, in three kinds: the normal one, a STR copy and an INT copy, with the same strength and loot. " + strIntBuildRule + " In the field only the normal ones appear, on their usual timers.",
		Why:    "Port-only: the original has no such split, so an event can give physical and magical characters a boss each."}
	if where == monster.StrIntPairs {
		rule.Now = "When Tiger Girl, Cerberus, Captain Ivy, Uruchi, Isyutaru, Lord Yarkan or Demon Shaitan is due, every second time on average an STR copy and an INT copy spawn instead of the normal one, far from each other and with the same strength and loot. " + strIntBuildRule + " The notices and the Unique Status window never tell which of the two it was. Events can spawn these copies and those of many other bosses, too."
		rule.Why = "Port-only: the original has no such split, so here a physical and a magical group more often have a unique each; the single spawn returns with one setting."
	}
	if where == monster.StrIntField {
		rule.Now = "Tiger Girl, Cerberus, Captain Ivy, Uruchi, Isyutaru, Lord Yarkan and Demon Shaitan also have an STR copy and an INT copy on the species' own spawn points, so all three can be up at once on their usual timers and loot, though never two of them on the same spot. " + strIntBuildRule
		rule.Why = "Port-only: the original has no such split, so a physical and a magical party can each hunt the same species here; the single spawn returns with one setting."
	}
	return rule
}
