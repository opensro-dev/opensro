/*
===========================================================================

wiring_register.go - one shard's gameplay lanes onto the transport hub

newGameplayPlane (wiring_gameplay.go) builds the shard's owners; register
installs their cross-owner callbacks and then registers each lane's
transport handlers. Split from wiring_gameplay.go on that boundary:
construction there, hub registration here.

===========================================================================
*/
package main

import (
	"fmt"
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/restriction"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/social/chatfeed"
	"opensro.online/server/internal/game/social/chatlog"
	"opensro.online/server/internal/game/social/community"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/social/shadowmute"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/game/world/temple"
	"opensro.online/server/internal/transport"
)

/*
================
register

Installs validated cross-owner callbacks before registering transport
handlers. Progression callbacks operate on the caller's candidate and must
never acquire another character transaction.
================
*/
func (game *gameplayPlane) register(hub *transport.Hub, loadQuests questDefinitionLoader) error {
	if game.betaSilk != nil {
		// SRO_BETA_SILK_ACTIVE_ONLY (port-only): any player-sent command
		// counts as play (#1604 P5), so the transport hub reports every
		// dispatched game frame; NoteActivity is inert with the flag off.
		hub.OnSessionActivity(game.betaSilk.NoteActivity)
		// SRO_BETA_SILK_PRESENCE (port-only): the client's minute report
		// of a person at the keyboard; inert with the flag off.
		hub.Handle(action.OpBetaSilkPresence, game.betaSilk.HandlePresence)
	}
	if err := game.deps.Validate(); err != nil {
		return fmt.Errorf("bootstrap dependencies: %w", err)
	}
	if err := game.movement.ValidateSecurityPolicy(); err != nil {
		return err
	}
	if game.items.ConstrainMovement == nil {
		return fmt.Errorf("action: pickup movement constraint is required")
	}
	if game.items.CaptureCharacterFrames == nil {
		return fmt.Errorf("action: scene-bound private receipt capture is required")
	}
	if game.items.SpawnRegionAvailable == nil || game.items.ConstrainCompanionSpawn == nil || game.items.CompanionSurfaceHeight == nil {
		return fmt.Errorf("action: companion region and collision admission are required")
	}

	definitions, err := loadQuests()
	if err != nil {
		return fmt.Errorf("quest definitions: %w", err)
	}
	// SRO_DAILY_QUESTS (port-only, custom, #6167): daily_quests.go.
	if err = applyDailyQuestSwitch(definitions); err != nil {
		return err
	}
	// SRO_BETA_MASTERY and SRO_BETA_MASTERY_EARLY (port-only, not native):
	// wiring_mastery.go.
	if err = readMasteryAllowance(game.deps); err != nil {
		return err
	}
	// Port-only, not native (owner, 2026-11-07, #2769): world entry raises
	// a character to the 2.5-page inventory base, never lowers one.
	game.deps.InventoryPages = enterworld.InventoryPagesFromEnv()
	if game.deps.InventoryPages {
		log.Infof("inventory: 2.5-page base ON (%s); off is the native one page", enterworld.EnvInventoryPages)
	}
	// Port-only, not native: storage quick moves prefer a matching stack.
	game.deps.StorageAutoStack = action.StorageAutoStackFromEnv()
	// Port-only, not native (owner, 2026-11-07): item links in player chat;
	// the client learns the per-line limit at world entry.
	if chat.ItemLinksFromEnv() {
		game.deps.ChatItemLinks = tunables.Current().Int(tunables.ChatItemLinksPerMessage)
	}
	if err := game.wireJobRules(); err != nil {
		return err
	}
	// Port-only, not native: a trader's goods stay in the world when the
	// trader dies riding or disconnects in the field.
	game.items.TraderCargoDrop = action.TraderCargoDropFromEnv()
	if game.items.TraderCargoDrop {
		log.Infof("trade: transport cargo drops on rider death and field disconnect (%s)", action.EnvTraderCargoDrop)
	}
	// Port-only, later-native (v1.696). The login offer and the item
	// handler share the same switch, independent of map destinations.
	game.items.ReverseReturnParty = action.ReverseReturnPartyFromEnv()
	game.deps.ReverseReturnParty = game.items.ReverseReturnParty
	// Port-only, custom: the reverse return's battle check and waits.
	game.items.ReverseReturnLimits = action.ReverseReturnLimitsFromEnv()
	game.deps.ReverseReturnLimits = game.items.ReverseReturnLimits
	if game.items.ReverseReturnLimits {
		log.Infof("items: reverse return waits ON (%s)", action.EnvReverseReturnLimits)
	}
	// Port-only, not native: the client's sort button on the bag, the
	// warehouses and companion bags (presentation; the moves are ordinary).
	game.deps.InventorySort = action.InventorySortFromEnv()
	if game.deps.InventorySort {
		log.Infof("items: inventory sort button ON (%s)", action.EnvInventorySort)
	}
	// Port-only, custom: Withdraw All / Deposit All buttons beside an open
	// warehouse's own sort button (presentation; the moves are ordinary).
	game.deps.StorageTakeAll = action.StorageTakeAllFromEnv()
	if game.deps.StorageTakeAll {
		log.Infof("items: warehouse Withdraw All / Deposit All buttons ON (%s)", action.EnvStorageTakeAll)
	}
	// Port-only, not native: the 91-100 Shipwreck band admits level 90
	// (temple/shipwreck90.go); the client prints the Hole band to match.
	game.deps.ShipwreckFrom90 = temple.ShipwreckFrom90Enabled()
	if game.deps.ShipwreckFrom90 {
		log.Infof("temple: shipwreck 91-100 band admits level 90 ON (%s)", temple.EnvShipwreckFrom90)
	}
	// Port-only, not native (owner 2026-12-04, #5690): the Forgotten
	// World re-entry cooldown the shard named, for the Hole's rows
	// (written at build time) and the keeper alike.
	if temple.EntryCooldownMs() != temple.CooldownMs {
		log.Infof("temple: forgotten world re-entry cooldown %d minutes ON (%s)",
			temple.EntryCooldownMs()/(60*1000), temple.EnvCooldownMinutes)
	}
	// Port-only, not native: ten-billion stall prices and wider warehouse
	// deposits (a billion, or the shard's chosen value).
	game.items.RaisedGoldCaps = action.RaisedGoldCapsFromEnv()
	game.items.StorageGoldDepositLimit = action.StorageGoldDepositLimitFromEnv()
	game.deps.RaisedGoldCaps = game.items.RaisedGoldCaps
	game.deps.StorageGoldDepositLimit = game.items.StorageGoldDepositLimit
	if game.items.RaisedGoldCaps || game.items.StorageGoldDepositLimit != action.NativeStorageGoldDepositLimit {
		log.Infof("trade: stall prices to %d and warehouse deposits to %d ON (%s)",
			action.StallPriceLimitFromEnv(), game.items.StorageGoldDepositLimit, action.EnvRaisedGoldCaps)
	}
	// Port-only, not native: one trade table may hold more than the u32
	// range (#4264).
	game.items.WideTradeGold = action.WideTradeGoldFromEnv()
	game.deps.WideTradeGold = game.items.WideTradeGold
	if game.items.WideTradeGold {
		log.Infof("trade: exchange gold above 4,294,967,295 ON (%s)", action.EnvWideTradeGold)
	}
	// Port-only, not native: caravans rated by cargo gold, Jangan route profit.
	game.deps.TradeTiers = game.items.TradeTiers
	// SRO_TELEPORT_GRACE (port-only, not native): teleport arrivals get the
	// revival's untouchable grace from game-ready.
	game.items.TeleportGrace = action.TeleportGraceFromEnv()
	if game.items.TeleportGrace {
		log.Infof("action: teleport arrivals are untouchable for the revival's grace (%s, port-only, not native)", action.EnvTeleportGrace)
	}
	if game.items.TradeTiers {
		log.Infof("trade: stars by cargo gold and Jangan route profit (%s)", action.EnvTradeTiers)
	}
	// Port-only, not native: the Bandit Den scroll counts down half as long,
	// and the client's delay bar learns it at world entry.
	game.items.FastDenReturn = action.FastDenReturnFromEnv()
	game.deps.FastDenReturn = game.items.FastDenReturn
	if game.items.FastDenReturn {
		log.Infof("return: Bandit Den scroll countdown halved (%s)", action.EnvFastDenReturn)
	}
	// Port-only, not native: a unique's attackers see its damage ranking.
	game.items.UniqueDamageRank = action.UniqueDamageRankFromEnv()
	if game.items.UniqueDamageRank {
		log.Infof("unique: damage ranking shown at each unique kill (%s)", action.EnvUniqueDamageRank)
	}
	// Port-only, not native: shard notices for seal drops, high plus and job
	// kills (announce.go).
	game.items.Announce = action.AnnouncementsFromEnv()
	if a := game.items.Announce; a.SoxDrop || a.Plus || a.JobKill || a.MostWanted {
		log.Infof("announce: seal drops %v, plus %v, job kills %v, most wanted %v", a.SoxDrop, a.Plus, a.JobKill, a.MostWanted)
	}
	// Port-only, not native: a party's thieves raise its EXP and gold.
	game.items.ThiefPartyBonus = action.ThiefPartyBonusFromEnv()
	if game.items.ThiefPartyBonus {
		log.Infof("party: +10%% EXP and gold per thief (%s)", action.EnvThiefPartyBonus)
	}
	// Port-only, not native: traders and their hunters earn more together.
	game.items.TradeJobBonus = action.TradeJobBonusFromEnv()
	if game.items.TradeJobBonus {
		log.Infof("trade: party traders and hunters share a gold bonus (%s)", action.EnvTradeJobBonus)
	}
	// Port-only, not native: no transport comes out during the Den countdown.
	game.items.DenNoTransportSummon = action.DenNoTransportSummonFromEnv()
	if game.items.DenNoTransportSummon {
		log.Infof("return: no transport summon during the Bandit Den countdown (%s)", action.EnvDenNoTransportSummon)
	}
	// Port-only, not native: a GM's /SETSPEED.
	game.items.GMSetSpeed = action.GMSetSpeedFromEnv()
	if game.items.GMSetSpeed {
		log.Infof("gm: /SETSPEED ON (%s)", action.EnvGMSetSpeed)
	}
	// Port-only, not native: a GM's /WEATHER (owner 2026-11-26).
	game.items.GMWeather = action.GMWeatherFromEnv()
	if game.items.GMWeather {
		log.Infof("gm: /WEATHER ON (%s)", action.EnvGMWeather)
	}
	// Port-only, not native: the towns snow all the time (owner 2026-11-28).
	game.items.CitySnow = action.CitySnowFromEnv()
	if game.items.CitySnow {
		log.Infof("weather: town snow ON (%s)", action.EnvCitySnow)
	}
	// Port-only, not native: a GM's /FORGE item forge (issue #1980).
	game.items.GMItemForge = action.GMItemForgeFromEnv()
	if game.items.GMItemForge {
		log.Infof("gm: /FORGE ON (%s); forged items are bound", action.EnvGMItemForge)
	}
	// Capture the Flag (native): the daily start and the house minimum.
	flagWar, err := action.FlagWarSettingsFromEnv()
	if err != nil {
		return err
	}
	game.items.FlagWar = flagWar
	if actors, ok := game.deps.Characters.(action.FlagWarActorRegistry); flagWar.AI && ok {
		game.items.FlagWarActors = actors
		game.items.RemoveFlagWarPartyMember = game.parties.RemoveRuntimeActor
		contracted := game.parties.CanPartyWithRuntimeActor
		game.parties.CanPartyWithRuntimeActor = func(division, player, actor string) bool {
			return game.items.FlagWarTeammate(division, player, actor) || (contracted != nil && contracted(division, player, actor))
		}
	}

	log.Infof("flag war: daily starts %s UTC, minimum %d players (%s, %s)",
		strings.Join(flagWar.StartTimes(), ", "), flagWar.MinPlayers,
		action.EnvFlagWarStartUTC, action.EnvFlagWarMinPlayers)
	// Styria Clash (port-only, not native, #3648): the daily start and
	// the smallest side, read whenever the engine is configured.
	styriaSettings, err := action.StyriaSettingsFromEnv()
	if err != nil {
		return err
	}
	game.items.Styria = styriaSettings
	if styria.Enabled() && styriaSettings.Queue {
		log.Infof("styria clash: open queue, a match starts 60 s after both sides field, minimum %d per side (%s, %s)",
			styriaSettings.MinPerSide, action.EnvStyriaSchedule, action.EnvStyriaMinPerSide)
	} else if styria.Enabled() {
		log.Infof("styria clash: daily start %02d:%02d UTC, minimum %d per side (%s, %s)",
			styriaSettings.StartMinuteOfDay/60, styriaSettings.StartMinuteOfDay%60, styriaSettings.MinPerSide,
			action.EnvStyriaStartUTC, action.EnvStyriaMinPerSide)
	}
	// Battle Arena (port-only, not native, #3910): the daily windows,
	// read whenever the lane is configured. An invalid value refuses
	// startup instead of silently moving a daily event.
	arenaSlots, err := battlearena.ScheduleFromEnv()
	if err != nil {
		return err
	}
	game.items.BattleArenaSlots = arenaSlots
	if battlearena.Enabled() {
		log.Infof("battle arena: %d daily windows (%s)", len(arenaSlots), battlearena.EnvSchedule)
	}
	// A team death revives in place natively; "off" is the port-only town rule.
	teamDeathRevive, err := action.TeamDeathReviveFromEnv()
	if err != nil {
		return err
	}
	game.items.TeamDeathTownRule = !teamDeathRevive
	if game.items.TeamDeathTownRule {
		log.Infof("rebirth: team deaths follow the town rule (%s off)", action.EnvTeamDeathRevive)
	}
	// Port-only, not native: the bandits per caravan ambush.
	banditCap, err := caravan.BanditCapFromEnv()
	if err != nil {
		return err
	}
	game.items.CaravanBanditCap = banditCap
	if banditCap > 0 {
		log.Infof("caravan: at most %d bandits per ambush (%s)", banditCap, caravan.EnvBanditCap)
	}
	game.items.CaravanStarAmbush = caravan.StarAmbushFromEnv()
	if game.items.CaravanStarAmbush {
		log.Infof("caravan: a fixed ambush per star replaces the rolled count (%s)", caravan.EnvStarAmbush)
	}
	game.items.CaravanAmbushOff = caravan.AmbushOffFromEnv()
	if game.items.CaravanAmbushOff {
		log.Infof("caravan: native ambush spawns are off (%s)", caravan.EnvAmbushOff)
	}
	game.items.TransportFollow = action.TransportFollowFromEnv()
	game.items.JobChangeCooldownOff = action.JobChangeCooldownOffFromEnv()
	if game.items.TransportFollow {
		log.Infof("cos: a dismounted trade transport follows its trader (%s)", action.EnvTransportFollow)
	}
	game.items.CastFinishesWalk = action.CastFinishesWalkFromEnv()
	if game.items.CastFinishesWalk {
		log.Infof("combat: a cast at range finishes the caster's last moment of walk (%s)", action.EnvCastFinishesWalk)
	}
	game.items.EventCalls = action.EventCallsFromEnv()
	if game.items.EventCalls {
		log.Infof("events: town-registration events post chat calls that join from anywhere (%s)", action.EnvEventCalls)
	}
	game.items.TransportFollowTether = action.TransportFollowTetherFromEnv()
	game.items.TransportReviveRecovery = action.TransportReviveRecoveryFromEnv()
	if game.items.TransportFollow && game.items.TransportFollowTether {
		log.Infof("cos: a following transport keeps its trader within 100 m (%s)", action.EnvTransportFollowTether)
	}
	// Port-only, not native: town teleports admit a trader's transport.
	game.items.JobGoodsTeleport = action.JobGoodsTeleportFromEnv()
	if game.items.JobGoodsTeleport {
		log.Infof("job: town gates and return scrolls admit a trader's transport (%s)", action.EnvJobGoodsTeleport)
	}
	if game.deps.StorageAutoStack {
		log.Infof("storage: quick moves auto-stack ON (%s)", action.EnvStorageAutoStack)
	}
	stats := progression.NewRuntime(game.deps)
	stats.TrainingLocked = func(division string, c *enterworld.Character) bool {
		return game.trainingLocked != nil && game.trainingLocked(division, c)
	}
	if err = applyLevelCap(stats); err != nil {
		return err
	}
	// Content above the max warns at boot and stays (#5013).
	warnUnreachableContent(stats.LevelLimit, definitions.All(), monster.ArabiaEnabled())
	// Guild GP hunting accrual (issue #4051): the SP mint notes each
	// whole SP into the tracker; the tick drains it through the credit
	// door and session close credits the remainder while still guilded.
	game.gpAccrual = guild.NewGpAccrual(game.deps, game.presence)
	stats.SPMintedHook = func(character *enterworld.Character, spMinted int64) {
		game.gpAccrual.NoteSPMinted(game.divisionID, character, spMinted)
	}
	stats.GrowthCommitted = func(character *enterworld.Character, gain progression.GrowthGain, balance int64) {
		if game.recordGrowth != nil {
			game.recordGrowth(character, gain, balance)
		}
	}
	// The configured cap reaches the party-matching bound directly and
	// the client through the world-entry blob (publishedLevelCap keeps
	// the native blob byte-identical with the expansion off).
	game.matches.LevelLimit = stats.LevelLimit
	game.deps.LevelCap = publishedLevelCap(stats.LevelLimit)
	applyMasteryAllowance(stats, game.deps)
	stats.Growth = progression.BetaGrowthFromEnv()
	game.items.PetInventoryPages, err = companion.PetInventoryPagesFromEnv()
	if err != nil {
		return err
	}
	if stats.Growth.Enabled {
		log.Infof("progression: beta growth ON (%s): %s, skill EXP at that pace x%d (hunting floor x%d from level %d), drop passes x%d (at most %d ordinary items a kill, 0 = no cap), gold x%d, rare (SoX) x%d", progression.EnvBetaGrowth, stats.Growth.Bands.Describe(), stats.Growth.SkillExpRate, stats.Growth.HuntSkillFloor, progression.LevelCap, stats.Growth.DropRate, stats.Growth.DropCap, stats.Growth.GoldRate, stats.Growth.RareRate)
		game.items.DropPassRate = stats.Growth.DropRate
		game.items.DropCap = stats.Growth.DropCap
		// Port-only, not native: per-family rates inside the beta rate.
		mix, err := progression.BetaDropMixFromEnv()
		if err != nil {
			return err
		}
		game.items.DropMix = mix
		if mix != nil {
			log.Infof("progression: beta drop mix ON (%s): %v, other families x%d", progression.EnvBetaDropMix, mix, stats.Growth.DropRate)
		}
		game.items.GoldRate = stats.Growth.GoldRate
		game.items.RareRate = stats.Growth.RareRate
		// Attack pets grow at their owner's level pace (owner decision 2026-10-11).
		growth, deps := stats.Growth, game.deps
		game.items.PetExpPace = func(ownerLevel int64) float64 { return growth.ExpPace(deps.LevelData(), ownerLevel) }
		game.items.PartyShareFloor = true
	}
	// Port-only, not native, beta balance (owner 2026-10-13): degree-9
	// alchemy goods only from the shop.
	game.items.ShopOnly = commerce.ShopOnlyFromEnv()
	if game.items.ShopOnly.Enabled() {
		log.Infof("progression: degree-9 Lucky Powder, magic and attribute stones no longer drop (%s)", progression.EnvBetaShopOnlyDegree9)
	}
	// Port-only, not native, beta balance (owner 2026-10-13): per-seal rare
	// rates on top of RareRate. Off is today's rates.
	game.items.SealRates = progression.BetaSealRatesFromEnv()
	if game.items.SealRates.Enabled() {
		log.Infof("progression: beta seal rates ON (%s): degrees 1-8 Star/Moon/Sun x3, degrees 9-10 Star x3 Moon x2 Sun x1, on top of rare (SoX) x%d", progression.EnvBetaSealRates, max(game.items.RareRate, 1))
	}
	// Port-only, not native, beta balance (owner 2026-10-20): the degree-9
	// Sun class of the rare table widens by the rate. The event rule still
	// wins over it - Sun then drops nothing, which must not be silent.
	// Port-only, not native (owner 2026-12-01): the degree-8 Sun class of
	// the rare table widens to the degree-9 class's effective width, so a
	// field Sun is no harder at degree 8 than at degree 9.
	game.items.SunCurveFix = progression.SunCurveFixFromEnv()
	if game.items.SunCurveFix {
		log.Infof("loot: degree-8 Seal of Sun drops level with degree 9 (%s)", progression.EnvSunCurveFix)
	}
	// Port-only, custom (owner 2026-12-24): an ordinary degree-10 monster
	// can drop a degree-10 Seal of Sun (action/fieldsun.go).
	game.items.FieldSunKills, err = progression.FieldSunKillsFromEnv()
	if err != nil {
		return err
	}
	if game.items.FieldSunKills > 0 && game.items.AboveDegree9Drops.Off() {
		log.Warnf("loot: %s is set but drops nothing while %s is on", progression.EnvFieldSunKills, progression.EnvAboveDegree9DropsOff)
	} else if game.items.FieldSunKills > 0 {
		log.Infof("loot: a degree-%d Seal of Sun drops on one eligible kill in %d of ordinary monsters of level %d and above (%s)",
			action.FieldSunDegree, game.items.FieldSunKills, action.FieldSunFirstLevel, progression.EnvFieldSunKills)
	}
	// Port-only, not native (owner 2026-10-27, #1690): seal pity
	// luck-debt counters for top-tier seals. Off is native loot; shadow
	// counts and logs without forcing a drop; the rollup sink is
	// wiring_sealpity.go.
	game.items.SealPity, err = progression.SealPityFromEnv()
	if err != nil {
		return err
	}
	if game.items.SealPity.Enabled() {
		log.Infof("loot: seal pity %s (%s): thresholds from %s (default %s), daily cap %d (%s)",
			game.items.SealPity.Mode().Name(), progression.EnvSealPity, progression.EnvSealPityThresholds,
			progression.DefaultSealPityThresholds, game.items.SealPity.DailyCap(), progression.EnvSealPityDailyCap)
	}
	game.items.SunRate = progression.SunRateFromEnv()
	if game.items.SunRate.Active() {
		log.Infof("loot: degree-9 Seal of Sun drops at class mass up to x%d on levels 76-90, capped at the Moon class (#1605 P1) (%s=%d)", game.items.SunRate.MassMultiplier(), progression.EnvSunDropRate, game.items.SunRate.Rate())
		if game.items.SunEventOnly.Enabled() {
			log.Warnf("loot: %s is on while %s=%d: the event rule excludes every degree-9 Sun drop, so the rate widens a class that drops nothing; turn one of them off", progression.EnvSunEventOnly, progression.EnvSunDropRate, game.items.SunRate.Rate())
		}
	}
	stats.Withdrawal = game.items.WithdrawalHooks()
	stats.BaseStats = game.deps.PlayerBaseStats
	stats.RecoverLevelVitals = func(character *enterworld.Character) error {
		return game.items.RecoverLevelVitals(game.divisionID, character)
	}
	questRates, err := stats.Growth.QuestRatesFromEnv()
	if err != nil {
		return fmt.Errorf("%s: %w", progression.EnvBetaQuestBands, err)
	}
	quests, err := quest.NewRuntime(game.deps, definitions, stats.QuestExperienceUpdater(questRates), stats.SkillPointsUpdater())
	if err != nil {
		return fmt.Errorf("quest runtime: %w", err)
	}
	game.quests = quests
	quests.ApplyRoadExperience = stats.QuestExperienceUpdater(progression.GrowthRates{})
	// Port-only, custom (the Job War daily): the job EXP a daily pays goes
	// through the progression owner inside the reward door, scaled to the
	// grade and outside the week's contribution.
	quests.ApplyJobExperience = stats.QuestJobExperienceUpdater()
	game.items.InstanceEventSink = func(event action.InstanceEvent) {
		quests.DispatchInstanceEvent(quest.InstanceEvent{
			Kind:       quest.InstanceEventKind(event.Kind),
			Division:   event.Division,
			Definition: event.Definition,
			World:      event.World,
			Name:       event.Name,
			Gid:        event.Gid,
			Accepted:   event.Accepted,
		})
	}
	game.deps.NormalizeEntryQuests = quests.NormalizeEntryRecords
	game.deps.RemoveExpiredEventBoxes = game.items.RemoveExpiredEventItems
	game.deps.RemoveExpiredRentItems = game.items.RemoveExpiredRentItems
	game.deps.EntryEventFrames = game.items.EntryEventFrames
	game.deps.EntryEventGroups = game.items.EntryEventGroups
	game.deps.SceneWeatherFrames = game.items.SceneWeatherFrames
	if err := game.wireQuestRoster(quests); err != nil {
		return err
	}
	// The quest runtime's doors and the item lane's quest hooks live
	// with the quest composition (wiring_quests.go).
	game.wireQuestDoors(quests)
	game.items.UpdateExperience = stats.ExperienceUpdater()
	game.items.UpdateHuntExperience = stats.HuntExperienceUpdater(game.items.EscrowFellowSkillExperience)
	// SRO_SKIN_CHANGE_RULES: the starter skin scroll leaves at level 41.
	stats.LevelsGained = game.items.RetireStarterSkinScroll
	// The Academy cumulated buff earns and drains on each member's kill
	// share (#2270); the runtime's ledger keeps it door-free in the grant.
	game.items.TrainingCampKill = game.mentorInvites.CampKillGrant
	game.items.RefundExperience = stats.ExperienceRefundUpdater()
	game.items.GrantFixedSkillExperience = stats.FixedSkillExperienceUpdater()
	game.items.GrantFixedExperience = stats.UnscaledExperienceUpdater()
	game.items.RecallStatPoints = stats.StatRecallUpdater()
	game.items.RecallSkills = stats.SkillRecallUpdater()
	game.items.ApplyDeathPenalty = stats.DeathPenaltyUpdater()
	game.items.UpdateJobExperience = stats.JobExperienceUpdater()
	// Delivery resolves sessions from their bindings alone and never reads the
	// character store: the action runtime publishes from inside character
	// doors (the store's write lock), where any store read would deadlock.
	game.items.PushCharacterFrames = func(divisionID, characterName string, frames []wire.Frame) {
		for _, session := range hub.CharacterSessions(divisionID, characterName) {
			action.SendFrames(session, frames)
		}
	}
	game.items.CharacterScene = func(divisionID, characterName string) (uint64, bool, bool) {
		for _, session := range hub.CharacterSessions(divisionID, characterName) {
			revision, live := session.SceneRevision()
			return revision, live, true
		}
		return 0, false, false
	}
	// A member's guild frames: 0x3B29 deltas only while the session holds
	// that guild's block (guild/baseline.go), every other frame as is, in
	// one enqueue.
	game.items.PushGuildFrames = func(divisionID, characterName string, guildID int64, frames []wire.Frame) {
		for _, session := range hub.CharacterSessions(divisionID, characterName) {
			guild.WithBlock(session, guildID, func(holds bool) {
				if kept := guild.FilterDeltas(holds, frames); len(kept) > 0 {
					action.SendFrames(session, kept)
				}
			})
		}
	}
	game.items.PushDivisionPeerFrames = func(divisionID, exceptCharacterName string, frames []wire.Frame) {
		if exceptCharacterName != "" {
			// A player without a bound session is not in the world, so
			// nobody can observe it; a RuntimeOnly actor never has one and
			// is observed from its own object (wiring_serveractor_peers.go).
			sources := hub.CharacterSessions(divisionID, exceptCharacterName)
			if len(sources) == 0 {
				if gid, ok := serverActorPeerSource(game.deps, divisionID, exceptCharacterName); ok {
					action.BroadcastObservedFrames(hub, divisionID, 0, gid, frames)
				}
				return
			}
			if sourceGID, ok := sources[0].CharacterObjectID(); ok {
				action.BroadcastObservedFrames(hub, divisionID, sources[0].ID, sourceGID, frames)
			}
			return
		}
		for _, session := range hub.SessionsInDivision(divisionID) {
			if _, _, ok := session.CharacterBinding(); ok {
				action.SendFrames(session, frames)
			}
		}
	}

	game.items.PushShardPeerFrames = func(divisionID, exceptCharacterName string, frames []wire.Frame) {
		except := map[uint64]bool{}
		for _, session := range hub.CharacterSessions(divisionID, exceptCharacterName) {
			except[session.ID] = true
		}
		for _, session := range hub.SessionsInDivision(divisionID) {
			if _, _, ok := session.CharacterBinding(); ok && !except[session.ID] && session.WorldReady() {
				action.SendFrames(session, frames)
			}
		}
	}
	game.items.ChatRestricted = func(divisionID, characterName string) bool {
		for _, session := range hub.CharacterSessions(divisionID, characterName) {
			if restriction.Report(session, transport.CommandRestrictionChat) {
				return true
			}
		}
		return false
	}

	game.items.PushMonsterCast = func(division string, source uint32, result simulation.MonsterAttackResult) {
		action.BroadcastObservedFrames(hub, division, 0, source, action.MonsterCastFrames(result.Frames))
		for _, recipient := range result.Private {
			private := make([]wire.Frame, len(recipient.Frames))
			for i, f := range recipient.Frames {
				private[i] = wire.Frame{Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, Scope: f.Scope}
			}
			if len(private) > 0 {
				game.items.PushCharacterFrames(division, recipient.CharacterName, private)
			}
		}
	}

	enterworld.Register(hub, game.deps)
	game.items.Register(hub)
	// The busy dispatcher of a fighter running a Battle Arena flag action
	// (action/battlearena_busy.go) sees every request before its handler.
	hub.SetRequestGate(game.items.BattleArenaBusyGate)
	game.movement.Register(hub)
	game.movement.RegisterActions(hub)
	stats.Register(hub)
	quest.Register(hub, quests)

	community.Register(hub, game.deps)
	game.friends = community.RegisterFriend(hub, game.deps, game.presence)
	// The friend request's consent shares 0x3012 with game-ready
	// (enterworld.ConsentAnswerLength).
	game.deps.FriendConsent = game.friends.Consent
	game.mailroom = community.RegisterLetter(hub, game.deps, game.presence)
	game.chat = chat.Register(hub, game.deps, game.presence, game.parties.Registry())
	if stats.Growth.Enabled {
		game.chat.SkillProgress = game.skillProgress(stats.Growth)
	}
	game.chat.AdvertiseDuel = game.items.AdvertiseDuel
	game.chat.JobWarCommand = game.caravanCommand
	// The website's public chat feed (port-only): beta chat, the Global
	// Chatting item and notices; a GM ban purges the player's lines.
	game.chatFeed = chatfeed.New()
	game.chat.Feed = game.chatFeed
	game.items.PublicChat = game.chatFeed
	if chat.ClosedBetaGlobalChat {
		game.items.PublishGlobalItem = game.chat.PublishGlobalItem
	}
	// Port-only, not native: the staff's chat shadow-mute list, kept beside
	// the shard's other operator stores (shadowmute).
	shadowMutes := shadowmute.Open(store.DirForShardFromEnv(game.divisionID), store.WriteFileAtomic)
	game.chat.ShadowMuted = shadowMutes.Muted
	game.items.ChatShadowMuted = shadowMutes.Muted
	// The GM's moderation commands (gmcommand/moderation.go): the
	// shadow-mute pair always, the rest behind SRO_GM_MODERATION.
	game.gmModeration = &gmcommand.Moderation{Enabled: gmcommand.GMModerationFromEnv(), ShadowMutes: shadowMutes, Logout: game.items}
	if game.gmModeration.Enabled {
		log.Infof("gm: /MUTE, /UNMUTE, /TRADEBLOCK, /UNTRADEBLOCK, /BLOCKLOGOUT and /ALLOWLOGOUT ON (%s)", gmcommand.EnvGMModeration)
	}
	// Port-only, not native: the staff's moderation chat log (chatlog),
	// daily files beside the mute list in the shard's authority
	// directory - never the public site or API. Retention is
	// SRO_CHAT_LOG_RETAIN_DAYS (default 30).
	moderationLog := chatlog.Open(store.DirForShardFromEnv(game.divisionID), chatlog.RetainDaysFromEnv())
	game.chat.ModerationLog = moderationLog
	game.items.ModerationLog = moderationLog
	wireChatReports(game)
	game.installEventBotChat()
	if err := wireContributorTitles(game); err != nil {
		return err
	}
	game.wireCaravanChat()
	wirePlusFailNotice(game)
	game.chat.Unions = game.unions
	game.chat.Stalls = game.items.Stalls
	game.chat.Camps = chat.NewCampAudience(game.deps.TrainingCamps, game.deps)
	if game.deps.ChatItemLinks > 0 {
		links := &chat.ItemLinks{Source: game.items, Limit: int(game.deps.ChatItemLinks)}
		game.chat.ItemLinks = links
		game.items.ChatItemLinks = links
		log.Infof("chat: item links ON, %d per line (%s)", links.Limit, chat.EnvChatItemLinks)
	}
	// /FINDUSER reads the live region through the same owner (an
	// optional port: a missing method would silently fall back to the
	// saved row, so the build pins it).
	var _ gmcommand.LivePositions = game.items
	// Port-only, not native (SRO_JOB_WAR): /jobwar rides /LOADMONSTER of
	// the Behemoth (jobwar_gm.go), and the map sign's teleport.
	gmcommand.RegisterWithNotices(hub, game.deps, game.presence, game.chat, game.jobWarGMPort(gmLaneOwner{Runtime: game.items, desk: game.gmModeration, honor: gmHonor{engine: game.honorEngine, deps: game.deps}, missions: game.serverMissions}))
	game.registerJobWarTeleport(hub)
	game.matches.Register(hub)
	game.parties.Register(hub)
	guild.Register(hub, game.deps, game.presence, game.items, game.unions)
	game.unions.Register(hub)
	game.guildWars.Register(hub)
	game.guildInvites.Register(hub)
	game.mentorInvites.LevelData = game.deps.Levels
	game.mentorInvites.GrantGraduateExperience = func(divisionID string, charID int64, expDelta int64) {
		character := game.deps.CharacterByID(divisionID, charID)
		if character == nil {
			return
		}
		result := stats.GrantUnscaledExperience(character, expDelta)
		if len(result.Frames) > 0 {
			game.items.PushCharacterFrames(divisionID, character.Name, result.Frames)
		}
		if len(result.Broadcast) > 0 {
			game.items.PushDivisionPeerFrames(divisionID, character.Name, result.Broadcast)
		}
	}
	// The shop's honor, the ranking window and the honor buffs read the
	// one honor source this boot runs (wiring_honor.go).
	game.installHonorSource()
	game.installAcademyReward()
	game.mentorInvites.Register(hub)
	return nil
}
