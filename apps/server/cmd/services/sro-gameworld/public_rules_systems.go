/*
===========================================================================

public_rules_systems.go - the systems rows of the public rules page

One run of the "Original vs OpenSRO" list, in the page's display order
(public_rules.go joins the runs). The game systems: jobs and Most Wanted, teleports and movement, the Magic POP machine, the social windows, notices, rankings, honor and the events.

===========================================================================
*/
package main

import (
	"fmt"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/market"
	"os"
	"strings"

	livepresence "opensro.online/server/internal/game/social"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/dynamicranking"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/fireworks"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/social/eventbot"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/uniquehistory"
	"opensro.online/server/internal/game/uniquestatus"
	"opensro.online/server/internal/game/wardrobe"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/townarea"
)

/*
================
systemsRules

The rows in display order, each read through the function the game
reads its setting with.
================
*/
func systemsRules(items *action.Runtime, settings *tunables.Settings) []publicstats.Rule {
	// The Magic POP page reports what the machine serves, not just the
	// switch: the flag is on while its tables are absent, and the v1.150
	// machine and pool v2 are what ConfigureGacha settled.
	gachaV1696, gachaPoolV2 := items.GachaRuleState()
	thiefCartTownAreasOn, _ := townarea.ThiefCartTownAreasFromEnv()
	transportSpeed, _ := enterworld.TransportSpeedFromEnv()
	rideFactor, rideOn, _ := enterworld.MallRideSpeedFromEnv()
	flagWar, _ := action.FlagWarSettingsFromEnv()
	eventCalls := action.EventCallsFromEnv()
	testKills := settings.Int(tunables.MostWantedTestKills)
	magicPopSealNow := magicPopSealRuleNow()
	eventBotNow := "Nobody answers to the name EventBot; no automated chat events run."
	if eventbot.EnabledFromEnv() {
		eventBotNow = "EventBot announces the schedule file's chat events, takes entries and answers by whisper, draws each round's winner and pays the file's item prize (audited, capped per account per day)."
	}
	return []publicstats.Rule{
		{Flag: monster.EnvJobMonsterAggression, On: monster.JobMonsterAggressionFromEnv(),
			Native: "Thief and hunter monsters wait out the ordinary spawn hold before they can attack, and hit for their authored damage.",
			Now:    "NPC thieves and hunters attack immediately. They deal normal damage to trade transports and double damage to other targets. Against a trade transport or combat pet, direct damage from one NPC ambush skill is limited to 25% of maximum HP across all its hits. Player attacks are unchanged.",
			Why:    "Owner request (#2474) so a trade-run ambush is a threat from the first second; the original returns with one setting."},
		{Flag: enterworld.EnvJobTransportSpeed, On: transportSpeed.Job != 1,
			Native: "Job trade transports move at their original speed.",
			Now:    fmt.Sprintf("Job transports including the Fire ox walk and run at %gx their normal speed.", transportSpeed.Job),
			Why:    "Shorter trade runs for traders and thieves. The event caravan keeps its route speed."},
		{Flag: action.EnvTransportFollow, On: action.TransportFollowFromEnv(),
			Native: "A trade transport you step off stays where it stands, and you cannot walk more than 100 m away from it.",
			Now:    "A trade transport you step off follows you on foot, like a pet.",
			Why:    "Requested for the beta so a trader or a thief can fight or loot beside the cargo; the original returns with one setting."},
		{Flag: action.EnvTransportFollowTether, On: action.TransportFollowFromEnv() && action.TransportFollowTetherFromEnv(),
			Native: "A trade transport you step off stays put; the 100 m limit holds you near where it stands.",
			Now:    "While your transport follows you, you still cannot walk more than 100 m away from it.",
			Why:    "So a trader cannot run far ahead of a transport held back by a fight; it applies only while transports follow."},
		{Flag: action.EnvCastFinishesWalk, On: action.CastFinishesWalkFromEnv(),
			Native: "A skill or attack pressed as you arrive starts where the server has you, which can pull you back a short way.",
			Now:    "A skill or attack pressed as you arrive starts where you stand, when the server's copy of your walk is under 0.4 s behind.",
			Why:    "This client walks your clicks at once, a round trip ahead of the server; the original client waits for the server and never slides back (#6419)."},
		{Flag: action.EnvTransportReviveRecovery, On: action.TransportReviveRecoveryFromEnv(),
			Native: "If you revive in town far from your trade transport, you can only walk closer to it.",
			Now:    "Walk freely after reviving in town until you are within 100 m of your transport. Clean destroys it and drops its cargo where it stands.",
			Why:    "You can detour around walls while the cargo stays in the field."},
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
		{Flag: action.EnvTradeDelivery, On: action.TradeDeliveryFromEnv() && items.HonorWallet != nil,
			Native: "Deliveries pay the normal trade proceeds.",
			Now:    "On profitable foreign deliveries of your own purchases, earn 75% extra gold on the first 10M spent per account per rolling 45 minutes. Every 10M delivered earns 1 wallet Honor. Partial progress carries over."},
		{Flag: action.EnvTradeTaxProfitOnly, On: action.TradeTaxProfitOnlyFromEnv(),
			Native: "A fortress tax is taken from the full price of trade goods, both when you buy them and when you sell them in that fortress's town.",
			Now:    "A fortress tax on trade goods is taken only from the profit of a sale in that fortress's town. Buying trade goods is not taxed. All other shop prices keep the normal tax.",
			Why:    "Requested because a 20% tax on the full price was more than a short trade run earns; the original returns with one setting."},
		{Flag: action.EnvTradeTiers, On: action.TradeTiersFromEnv(),
			Native: "Every trade good is worth 348 gold, a caravan's stars count its goods against the trader's level, and every route pays its listed price.",
			Now: fmt.Sprintf("Trade goods are worth %d times as much (%s for a 348 good): buying, selling, stolen goods at the Den and the cargo value all scale, so profit, trader job EXP, hunter shares, the weekly trade pool and the fortress trade tax are %d times larger too. ", enterworld.TradeGoodsPriceFactor, groupedGold(348*enterworld.TradeGoodsPriceFactor), enterworld.TradeGoodsPriceFactor) +
				"Stars follow how full the transport stands (capped at the 101-slot reference bag for mall transports): 2, 3, 4 and 5 stars at 1/5, 2/5, 7/10 and full load. " +
				fmt.Sprintf("Selling specialty goods to another town raises the PROFIT (sale minus cost) by Silkroad town distance, both ways: 1 town +%d%%, 2 towns +%d%%, 3 towns +%d%%, 4 towns +%d%%.",
					settings.Int(tunables.TradeRouteDonwhangPercent), settings.Int(tunables.TradeRouteHotanPercent),
					settings.Int(tunables.TradeRouteSamarkandPercent), settings.Int(tunables.TradeRouteConstantinoplePercent)) +
				fmt.Sprintf(" A 5-star caravan is a target: everyone nearby sees its stars over the transport. A thief who sells while the transport shows 5 stars earns +%d%% more gold, "+
					"and hunters escorting a trader's 5-star sale earn +%d%% more gold. Every stack is a sale of its own, so on a just full transport only the first stack gets this bonus: after it the transport shows fewer stars. A hunter who kills a thief caught attacking a 5-star caravan earns up to +%d%% more job experience: "+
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
			Native: "A job suit shows your job and gates job play; only the Chinese suits' Str and Int versions add a stat, 1 STR or 1 INT, printed on the suit.",
			Now: "While you wear a job suit, your job level grants a tier: tier 1 at job level 1, then at 2, 3, 5 and 7. " +
				"A tier adds STR and INT (1, 5, 10, 15 and 20 by tier) and 1% move speed per tier, on top of any stat printed on the suit, shown as a buff with your job's icon (not on the suit's tooltip) for 7 days from each wear. " +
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
		{Flag: action.EnvEarnDropRows, On: action.EarnDropRowsFromEnv(),
			Native: "Immortal and Astral stones and the damage scrolls never drop; uniques leave Gacha Cards on the ground.",
			Now:    "Champions and giants drop an Immortal or Astral stone of degree 1-5 at 0.5%, uniques degree 6-10 at 10% (degree 10 from level 90), Forgotten World bosses degree 6-10 at 15%, and Tahomet, Medusa, the Ch'in Tomb floor 5-6 bosses and the 91-100 Forgotten World bosses degree 10 at 10%; uniques also drop a 10% damage increase, absorption or both scroll at 2%. Degree 9 and 10 stones drop here although the shop sells them elsewhere.",
			Why:    "Wave 1 \"Earn, Don't Buy\": the stones left the Item Mall, so the hard kills supply a tradable market."},
		{Flag: market.EnvConsignment, On: market.FromEnv() && items.HonorWallet != nil,
			Native: "The original game has no account Market.",
			Now:    "Marked Magic POP " + resaleSeals("and") + " equipment and eligible Honor rewards can sell once for gold. List from your bag. A buyer can share through personal storage and cannot resell.",
			Why:    "Hunters can sell spare rewards while cards, vouchers and free supplies stay protected."},
		{Flag: action.EnvGachaEarnSources, On: action.GachaEarnSourcesFromEnv(),
			Native: "Gacha Cards come only from the Item Mall.",
			Now:    "A Styria Clash win can pay one Gacha Card, up to three a day. Jewel Boxes can also award a card, up to three a day per account: the exchange stops at the third and keeps your other boxes. Earned cards bind to the recipient. Redeem tickets at Gori and check the prize tooltip for Market eligibility.",
			Why:    "Wave 1 \"Earn, Don't Buy\": the draw is earned by play, and binding keeps alt accounts and gold farms from feeding it."},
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
			Now: "Using a premium ticket while another runs replaces the running one, and its unused time is added to the new ticket's end. " +
				"The daily allowance restarts with the new ticket. A weaker ticket is refused and not used up: one with a lower bonus of a kind both tickets have, " +
				"with fewer hours a day, or with the same hours over a shorter period. A skill-only ticket can replace a full one, and the EXP bonus then ends.",
			Why: "Owner request (#1624): a better premium bought with silk could not be used until a four-week ticket expired."},
		{Flag: action.EnvStarterPremium, On: action.StarterPremiumFromEnv(),
			Native: "A new character starts without a premium.",
			Now: fmt.Sprintf("Every new character starts with Premium Gold Time PLUS already running for %d days, counted from its creation. Characters created before this rule do not receive it.",
				action.StarterPremiumDays),
			Why: "Requested by a player, so a new character has time to earn its first Honor points."},
		{Flag: enterworld.EnvUnicornLikeRudolph, On: enterworld.UnicornLikeRudolphFromEnv(),
			Native: "The Unicorn summon takes one bag slot each and can be neither sold to a merchant, traded, stored nor dropped.",
			Now:    "It works like the Rudolph summon: it stacks to 50, sells to merchants at the Rudolph's price, and can be traded, stored and dropped.",
			Why:    "The winter event's snow flake gifts hand out many Unicorns; the original rule returns with one setting."},
		{Flag: enterworld.EnvChristmasRewardStacks, On: enterworld.ChristmasRewardStacksFromEnv(),
			Native: "Jewel Boxes stack to 10. The winter event's scroll, Monster Summon Scroll, Pandora's Box, firework and luck potion rewards stack 10 high.",
			Now:    fmt.Sprintf("Jewel Boxes stack to %d. Winter gift stacks hold at least 50. Exchange prices and odds are unchanged.", enterworld.JewelBoxStackCap),
			Why:    "The winter gifts filled a new bag slot every ten; the original rule returns with one setting."},
		{Flag: enterworld.EnvMallTransportSpeed, On: transportSpeed.Mall != 1,
			Native: "Item Mall transports (buffalo, rhinoceros, white elephant) move at their listed speed.",
			Now:    fmt.Sprintf("Mall trade transports walk and run at %gx their normal speed.", transportSpeed.Mall),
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
			Now:    "A trader's sale scores job points from its profit and a thief's sale at the thieves' merchant scores more, up to 250 a run and 1000 a day per account, shared by all its characters. Every day at 05:00 server time the last 7 days are ranked per job: #1 is King, the top 10% Gold and the top 30% Silver.",
			Why:    "Owner-approved spec (#3530), so job play has a standing of its own that alts and bots cannot buy."},
		{Flag: envFireworks, On: fireworksLastDay() != "",
			Native: "Fireworks are items: each is one short effect over the player who uses it.",
			Now: fmt.Sprintf("Until the end of %s (UTC) everyone can type /fireworks outdoors: a five-minute show of fifty kinds plays around the spot, under a night sky. Only one show burns within %d meters and at most %d in the world. A place rests a minute after a show, and one account can start one every %d minutes.",
				fireworksLastDay(), int(fireworks.ShowRange/caravanai.UnitsPerMeter), fireworks.MaxShows, fireworks.AccountWaitMs/fireworks.MsPerMinute),
			Why: "A celebration for the New Year; the limits keep a crowd from starting many shows in one place."},
		{Flag: action.EnvPvpQueue, On: action.PvpDuelFromEnv(),
			Native: "Players duel only in the open field, by PK or a guild war; nothing rates them.",
			Now:    "The crossed-swords icon queues a ranked 1v1, or a 2v2 for a party of exactly two. Matches pair similar Elo ratings, never two characters of one account, and not the same pair again within 10 minutes. Both sides are taken to a field spot for a countdown of at most 30 seconds in which nobody can attack and which ends 5 seconds after every fighter presses Ready, then fight rounds of at most three minutes until one side wins three (at most nine; a tie after nine is a draw). When the time runs out the healthier side takes the round; if both stand within 10% of each other, the one that dealt more damage does. Deaths cost nothing, outsiders cannot interfere, return scrolls are refused, and leaving the fight for 5 seconds, surrendering or logging out forfeits. No hit pushes a fighter out of the arena. Everyone returns where they stood when the match began. The PvP Kings board ranks each mode by Elo.",
			Why:    "Owner request (2026-12-11): ranked duels with a public standing."},
		{Flag: commerce.EnvMerchantSafety, On: commerce.MerchantSafetyEnabled(),
			Native: "NPCs use each item's original resale price.",
			Now:    "NPCs pay 20% of the lowest base gold price for ordinary D9 and D10 attribute and magic stones, up to 400,000 and 470,000 gold respectively, before town tax. Special stones are excluded. Confirm purchases of 100 million gold or more, or at least 10 million when spending half your gold or more.",
			Why:    "Let players recover some gold from spare stones and catch costly quantity mistakes before checkout."},
		{Flag: action.EnvComboResume, On: action.ComboResumeFromEnv(),
			Native: "A combo stage can be refused when its target falls down.",
			Now:    "If a knockdown interrupts your combo, an existing basic attack on that same target can resume when it stands. Moving, stopping or switching targets cancels it.",
			Why:    "Keep the player's existing attack order without replaying the skill."},
		{Flag: action.EnvCrownUniqueGain, On: action.CrownUniqueGainFromEnv(),
			Native: "The Crown bonus can make a Unique kill miss its Berserk refill.",
			Now:    "An eligible finishing blow on a Unique fills all five Berserk slots, even with Crown. You cannot earn points while Berserk is active.",
			Why:    "A full refill needs no bonus. Applying the bonus could overflow the original chance calculation."},
		{Flag: action.EnvBerserkLooks, On: action.BerserkLooksFromEnv(),
			Native: "Berserk always has the same look.",
			Now:    "The Magic POP's Berserk look scrolls work: for one hour, your Berserk turns you into a panda, a penguin or a white tiger. Another scroll replaces the look. You cannot use one while Berserk is active.",
			Why:    "Owner decision (2026-12-25): players win these scrolls and could not use them."},
		{Flag: action.EnvEventCalls, On: eventCalls,
			Native: "Capture the Flag registers at Event So-Ok in a town, and the Battle Arena and Styria Clash at the Arena Manager; their countdowns are notices only.",
			Now:    "Look in All or Event chat for Capture the Flag, Battle Arena and Styria Clash invitations. Select Click here to register from the field. Each event still checks eligibility. Guild Battle Arena requires the guild master to select entrants at the Arena Manager.",
			Why:    "Owner request (2026-12-17): join the events the way a PvP queue invitation joins, without walking to town."},
		{Flag: honor.EnvEnabled, On: honor.Enabled(os.Getenv(honor.EnvEnabled)),
			Native: "Honor points come only from Academy graduations; the storage keeper's Honor Ranking ranks Academies and its buffs go to their masters.",
			Now:    "Activity Honor belongs to one character. Spend your permanent balance without lowering your weekly score. Unique hunts, achievements, So-ok's winter exchange and the fortress holder bonus give balance only. The top 50 receive buffs at 00:00 and 12:00 UTC. Weekly scores reset Monday at 00:00 UTC. Academy graduations no longer pay Honor.",
			Why:    "Owner-approved (2026-11-30): Academy graduation was farmed with throwaway characters; honor now rewards play, and the weekly race starts fresh."},
		honorSourcesRule(),
		academyRewardRule(),
		{Flag: livepresence.EnvV1696Social, On: livepresence.V1696SocialFromEnv(),
			Native: "A party matching listing shows only its title, leader, member count and level range.",
			Now:    "Party leaders can confirm Appoint to hand over leadership. Their matching listing closes. The later interface also shows names, races, levels and two masteries on right-click.",
			Why:    "Owner-approved (2026-12-03): the later interface's party, guild and community actions, behind one setting."},
		{Flag: action.EnvAttendance, On: action.AttendanceFromEnv(),
			Native: "There is no attendance calendar; logging in on consecutive days earns nothing.",
			Now:    "Each account keeps one monthly attendance calendar, shared by all its characters. A day runs from 04:00 to 04:00 server time, and a new month starts empty. Each reward tier can pay its listed items once per month per account.",
			Why:    "Owner ask (#3255), so regular play has a monthly goal of its own."},
		{Flag: action.EnvAttendanceAuto, On: action.AttendanceFromEnv() && action.AttendanceAutoFromEnv(),
			Native: "There is no attendance calendar.",
			Now:    "Entering the world checks the account in for the day: no button to find first. A second character, or a later entry the same day, adds nothing.",
			Why:    "Wave 1 \"Earn, Don't Buy\": attendance pays only when players find the calendar window, so the check-in comes to them."},
		{Flag: enterworld.EnvSkinChangeRules, On: action.SkinChangeRulesFromEnv(),
			Native: "The Character skin change scroll changes sex as often as it is used.",
			Now:    "A change of sex opens again 30 days later; a change of face, height or build is free of it. Every new character gets one bound scroll that works up to level 40, skips the wait and leaves the bag at level 41. Each change of sex tells the character's guild \"<name> changed form\". Check F10 or the storage keeper for the current purchase terms.",
			Why:    "Wave 1 \"Earn, Don't Buy\": a change of identity is earned and visible, and the starter copy fixes a day-one misclick."},
		{Flag: wardrobe.Env, On: wardrobe.Cosmetic(),
			Native: "The smith adds magic options to hats, outfits and attachments.",
			Now:    "Hats, outfits and attachments are cosmetic. The smith no longer grants options. Existing options stay on the items but give no combat or alchemy bonus. Earned flags and Devil's Spirits keep their effects.",
			Why:    "Hourly Silk lets everyone choose a look without making an outfit required for combat."},
		{Flag: action.EnvBalloonBuffOff, On: action.BalloonBuffOffFromEnv(),
			Native: "v1.150 has no balloons; the later clients' mall balloons each cast a damage, absorb, STR or INT buff while worn.",
			Now:    "The balloons are worn for their looks only: none casts its buff.",
			Why:    "Wave 1 \"Earn, Don't Buy\": silk buys looks and convenience, never a stat (decision 13)."},
		{Flag: action.EnvAnnouncePlus, On: action.AnnouncementsFromEnv().Plus,
			Native: "Reinforcement results are private.",
			Now:    "Everyone sees \"[<player>] has succeded in augmenting <<item>> to [+N].\" for +9 and above.",
			Why:    "Requested for the beta; the original returns with one setting."},
		{Flag: action.EnvAnnouncePlusTiers, On: action.AnnouncementsFromEnv().PlusTiers,
			Native: "A +10 or +11 success reads like any other.",
			Now:    "A +10 plus notice leads with \"Great success!\" and one of +11 or above with \"LEGENDARY!\"; +9 reads as before.",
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
			Now:    flagWarScheduleNow(flagWar, eventCalls), Why: flagWarScheduleWhy(flagWar)},
		{Flag: action.EnvFlagWarPractice, On: flagWar.Practice && flagWar.MinPlayers > 2,
			Native: "The regular sign-up minimum applies.",
			Now:    "Exactly two registrations from separate accounts can start 1v1 practice. Both players must be ready. Only contributors who finish can earn practice Honor.",
			Why:    "Play even in a quiet hour. No trophies or Gacha Cards in practice."},
		{Flag: action.EnvFlagWarAI, On: flagWar.AI, Native: "Only registered players take part.", Now: "After players split evenly, AI fills both teams to eight. Invite AI teammates to your party.", Why: "Smaller groups can play a full match."},
		{Flag: action.EnvFlagWarKillTrophies, On: flagWar.KillTrophies, Native: "The carrier's killer earns a trophy within nine levels.", Now: "Each opposing human pays one kill trophy per match to the first opponent within nine levels who kills them. Up to eight per account per day, resetting at 04:00 UTC. Bot kills never pay.", Why: "Reward combat while preventing trophy farming from bots."},
		{Flag: action.EnvFlagWarTrophyExchange, On: flagWar.TrophyExchange, Native: "So-Ok does not exchange CTF trophies.", Now: "Exchange each CTF trophy with So-Ok for a random buff scroll or, rarely, a Rudolph Summon Scroll. Only contributors receive the winning team trophy, up to eight per account per day, resetting at 04:00 UTC.", Why: "Give trophies a use throughout the year."},
		{Flag: action.EnvFlagWarMinPlayers, On: true,
			Native: "A Capture the Flag match starts when enough players have registered for two teams.",
			Now:    flagWarReadinessNow(flagWar.MinPlayers, eventCalls),
			Why:    "Up to 16 ready players enter in sign-up order. Take the key from a monster to open your gate. Camp revival takes 30 seconds after you request it. Each regular-match winner earns a trophy."},
	}
}

/*
================
flagWarReadinessNow

The town condition follows the same switch as flagWarReady.
================
*/
func flagWarReadinessNow(minimum int, calls bool) string {
	location, cancel := "in town", "with So-Ok"
	if calls {
		location, cancel = "in town or in the field", "with So-Ok or your private chat link"
	}
	if minimum == 1 {
		return fmt.Sprintf("One player ready %s can start. Dismount, end trades, remove job suits and battle capes, and finish any quest blocking travel. Cancel %s before the start.", location, cancel)
	}
	return fmt.Sprintf("A regular match needs at least %d registered players ready %s. Dismount, end trades, remove job suits and battle capes, and finish any quest blocking travel. Cancel %s before the start.", minimum, location, cancel)
}

/*
================
flagWarScheduleNow
================
*/
func flagWarScheduleNow(flagWar action.FlagWarSettings, calls bool) string {
	times := flagWar.StartTimes()
	var schedule string
	switch {
	case flagWar.Hourly:
		schedule = fmt.Sprintf("Capture the Flag starts every hour, on the hour (UTC), and lasts %d minutes.", int(action.FlagWarMatchLength().Minutes()))
	case len(times) == 1:
		schedule = fmt.Sprintf("One Capture the Flag match a day at %s UTC.", times[0])
	default:
		schedule = fmt.Sprintf("%d Capture the Flag matches a day at %s UTC.", len(times), strings.Join(times, ", "))
	}
	signup := " Level 20 and up can register with Event So-Ok in the ten minutes before each start."
	if calls {
		signup += " You can also use the links in All or Event chat at 10, 5 and 1 minute before the start. Watch the live registration count and countdown for the last spot."
	}
	if flagWar.Practice && flagWar.MinPlayers > 2 {
		signup += " Exactly two registrations from separate accounts start 1v1 practice. Contributors who finish can earn practice Honor. No trophies or Gacha Cards."
	}
	return schedule + signup
}

/*
================
flagWarScheduleWhy
================
*/
func flagWarScheduleWhy(flagWar action.FlagWarSettings) string {
	if flagWar.Hourly {
		return "Owner decision (2026-12-10): a match every hour, so players at any hour can field one and earn its honor."
	}
	if len(flagWar.StartTimes()) == 1 {
		return "The owner's daily slot, so the one match a day is a meeting point."
	}
	return "Wave 1 \"Earn, Don't Buy\": a match pays honor, and a second window half a day away gives players on the other side of the world one too."
}

/*
================
resaleSeals

The seals a new Magic POP prize can be passed on with, joined by word.
A Sun won while SRO_MAGIC_POP_SUN_ACCOUNT_BOUND runs has no transfer.
================
*/
func resaleSeals(word string) string {
	if action.MagicPopSunAccountBound() {
		return "Star " + word + " Moon"
	}
	return "Star, Moon " + word + " Sun"
}
