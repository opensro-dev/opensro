/*
===========================================================================

wiring_authority.go - wiring authority

===========================================================================
*/
package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/cluster/shard"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/social/crest"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/title"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/readiness"
	"opensro.online/server/internal/releaseprotocol"
	"opensro.online/server/internal/security/auth"
	"opensro.online/server/internal/transport"
)

const storeReadyFailedWritesFloor = 3

/*
================================================================================
Authority composition

The store is the sole durable gameplay authority. The agent HTTP surface and
every game lane receive that same authority before network traffic starts.
================================================================================
*/

/*
================
questDefinitionLoader
================
*/
type questDefinitionLoader func() (*quest.Definitions, error)

/*
================
authorityPlane
================
*/
type authorityPlane struct {
	rebuilds   map[int64]store.RebuildReceipt
	store      *store.Store
	agentAPI   *agentapi.API
	loadQuests questDefinitionLoader
	textdata   *enterworld.TextdataCatalogs
	// crests is the uploaded-crest store over the marks directory
	// (#2282): shared by the action runtime (the register lane) and
	// the Agent API (the /marks/ resolver). Nil when no marks
	// directory is configured - uploads have nowhere to live.
	crests *crest.Store
	// staff is the console's staff book and the host allowlist, already
	// projected onto the stored characters (wiring_staff.go).
	staff staffSources
}

/*
================
characterPresentationProjector
================
*/
func characterPresentationProjector(
	roster *enterworld.Roster,
	levels enterworld.LevelDataSource,
) agentapi.CharacterPresentationProjector {
	return func(character *domain.Character) agentapi.CharacterPresentation {
		entry := enterworld.ResolveLocalPlayerEntry(character, roster)
		loadout := entry.VisualLoadout
		raceIndex := domain.RaceEurope
		if entry.RaceKey == enterworld.RaceKeyChina {
			raceIndex = domain.RaceChina
		}
		gender := domain.GenderFemale
		if entry.SexSelector1AC != 0 {
			gender = domain.GenderMale
		}
		return agentapi.CharacterPresentation{
			ExperiencePercent: enterworld.CharacterExperiencePercent(character, levels),
			RaceIndex:         raceIndex,
			Gender:            gender,
			VisualLoadout: agentapi.CharacterVisualLoadout{
				ModelCodename:    loadout.ModelCodename,
				Items:            characterItems(loadout.Items),
				Avatars:          characterItems(loadout.Avatars),
				AnimationSetName: loadout.AnimationSetName,
				HeightScale:      loadout.HeightScale,
				VolumeScale:      loadout.VolumeScale,
			},
		}
	}
}

/*
================
characterItems
================
*/
func characterItems(items []enterworld.VisualItem) []agentapi.CharacterItem {
	out := make([]agentapi.CharacterItem, 0, len(items))
	for _, item := range items {
		out = append(out, agentapi.CharacterItem{RefObjID: item.RefObjID, Plus: item.Plus})
	}
	return out
}

/*
================
authorityTextdata

What opening the authority needs of the game data, loaded without the
save: the textdata catalogues (every env-gated transform applied) and
the quest definitions loader. The standby handover loads this before
it holds the shard guard (opensro-ops#281); any other boot loads it on
its way to the store, in the same order.
================
*/
type authorityTextdata struct {
	catalogs   *enterworld.TextdataCatalogs
	loadQuests questDefinitionLoader
}

/*
================
loadAuthorityTextdata
================
*/
func loadAuthorityTextdata(devPaths enterworld.DevPaths) (authorityTextdata, error) {
	textdataDir := devPaths.TextdataDir
	textdata, err := enterworld.LoadTextdataCatalogs(textdataDir)
	if err != nil {
		return authorityTextdata{}, err
	}
	if err := loot.InitCap110(textdataDir, monster.Cap110Enabled()); err != nil {
		return authorityTextdata{}, err
	}
	// Port-only, not native (#4393): after InitCap110, so the level 95-110
	// seal rows follow whichever ordinary table is installed.
	loot.InitHighLevelSeals(loot.HighLevelSealsEnabled())
	if err := loot.InitRoc(textdataDir, monster.RocEnabled()); err != nil {
		return authorityTextdata{}, err
	}
	// Port-only, not native (#4892): the Forgotten World bosses' and
	// treasure boxes' authored rewards, after the Roc overlay so neither
	// changes a rule the other owns.
	if err := loot.InitGod(textdataDir, monster.TempleEnabled()); err != nil {
		return authorityTextdata{}, err
	}
	if err := loot.InitTempleEntry(textdataDir, monster.ForgottenWorldEntryEnabled()); err != nil {
		return authorityTextdata{}, err
	}
	// Later-native (#3502): the title table every name line resolves
	// through; no switch, and a missing generated file leaves ids
	// unresolved (game/title).
	if err := title.InitTitles(textdataDir); err != nil {
		return authorityTextdata{}, err
	}
	// Later-native (#3502 slice D): the worn titles' magic options,
	// audited against this build's magicoption table so the options
	// it cannot apply are named at boot, not discovered missing.
	if err := title.InitTitleOptions(textdataDir); err != nil {
		return authorityTextdata{}, err
	}
	auditTitleOptions(textdata.MagicOptions)
	// Later-native (#3502 slice C): the achievement tables the kill
	// tracker advances; a missing generated file leaves every
	// achievement unknown and nothing advances (game/achievement).
	if err := achievement.InitAchievements(textdataDir); err != nil {
		return authorityTextdata{}, err
	}
	textdata.Items.ApplyAttackPetExpansion()
	// Port-only, not native: raise configured stack caps before any owner
	// reads a reference row. Unset keeps every itemdata cap.
	stackSizes, err := enterworld.StackSizesFromEnv()
	if err != nil {
		return authorityTextdata{}, err
	}
	raised, err := textdata.Items.ApplyStackSizes(stackSizes)
	if err != nil {
		return authorityTextdata{}, err
	}
	if len(stackSizes) > 0 {
		log.Infof("items: %s=%s raised %d item cap(s) (port-only, not native)", enterworld.EnvStackSizes, stackSizes, raised)
	}
	// Port-only, not native: trade goods are worth TradeGoodsPriceFactor times
	// their v1.150 price (SRO_TRADE_TIERS, enterworld/tradegoodsprice.go).
	if action.TradeTiersFromEnv() {
		scaled, err := textdata.Items.ApplyTradeGoodsPriceFactor(enterworld.TradeGoodsPriceFactor)
		if err != nil {
			return authorityTextdata{}, err
		}
		log.Infof("trade: %s priced %d trade goods x%d (port-only, not native)", action.EnvTradeTiers, scaled, enterworld.TradeGoodsPriceFactor)
	}
	// Port-only, tuning: the Unicorn summon trades, sells, stores and
	// stacks like the Rudolph (SRO_UNICORN_LIKE_RUDOLPH, enterworld/unicornmount.go).
	if enterworld.UnicornLikeRudolphFromEnv() {
		changed, err := textdata.Items.ApplyUnicornLikeRudolph()
		if err != nil {
			return authorityTextdata{}, err
		}
		log.Infof("items: %s copied the Rudolph's trade and stack columns onto the Unicorn: %v (port-only, not native)", enterworld.EnvUnicornLikeRudolph, changed)
	}
	// Port-only, tuning: the winter event's stackable rewards stack 50
	// (SRO_CHRISTMAS_REWARD_STACKS, enterworld/rewardstacks.go).
	if enterworld.ChristmasRewardStacksFromEnv() {
		raised, err := textdata.Items.ApplyRewardStacks(progression.ChristmasRewardCodenames())
		if err != nil {
			return authorityTextdata{}, err
		}
		log.Infof("items: %s raised %d seasonal stack cap(s) (port-only, not native)", enterworld.EnvChristmasRewardStacks, raised)
	}
	// Port-only (SRO_BETA_STYLE_SHOP): the shop's fireworks stack alike.
	if err := commerce.ApplyStyleStacks(textdata.Items); err != nil {
		return authorityTextdata{}, err
	}
	speed, err := enterworld.TransportSpeedFromEnv()
	if err != nil {
		return authorityTextdata{}, err
	}
	scaledTransports, err := textdata.Items.ApplyTransportSpeed(speed)
	if err != nil {
		return authorityTextdata{}, err
	}
	log.Infof("cos: scaled %d trade transports (job x%g, mall x%g)", scaledTransports, speed.Job, speed.Mall)
	// Port-only, not native: the Item Mall vehicles and pets move faster
	// (1.3 times by default, game/tunables).
	rideFactor, rideOn, err := enterworld.MallRideSpeedFromEnv()
	if err != nil {
		return authorityTextdata{}, err
	}
	if rideOn {
		scaled, err := textdata.Items.ApplyMallRideSpeed(rideFactor)
		if err != nil {
			return authorityTextdata{}, err
		}
		log.Infof("cos: %s=%v scaled %d mall vehicle and pet row(s) (port-only, not native)",
			enterworld.EnvMallRideSpeed, rideFactor, scaled)
	}
	questCatalog := quest.NewCatalog(textdataDir)
	loadQuests := sync.OnceValues(func() (*quest.Definitions, error) {
		return quest.LoadDefinitions(questCatalog, enterworld.NewTextdataItems(questCatalog.Dir()))
	})
	return authorityTextdata{catalogs: textdata, loadQuests: loadQuests}, nil
}

/*
================
auditTitleOptions

Names the title options this build cannot apply: a title option
whose codename the v1.150 magicoption table carries no row for
(the move-speed, critical and party-damage titles among them)
grants nothing while worn, and that is owed at boot as one line,
not discovered title by title. The deferred families are recorded
on #3502.
================
*/
func auditTitleOptions(source *enterworld.TextdataMagicOptions) {
	codenames := title.OptionCodenames()
	if len(codenames) == 0 || source == nil {
		return
	}
	var unapplied []string
	for _, codename := range codenames {
		if !combat.TitleOptionApplies(codename, source) {
			unapplied = append(unapplied, codename)
		}
	}
	if len(unapplied) > 0 {
		log.Infof("titles: %d of %d title option codenames apply in this build; unapplied: %s",
			len(codenames)-len(unapplied), len(codenames), strings.Join(unapplied, ", "))
	}
}

// crestMarksSubdir is the marks directory's name inside a shard's
// authority directory when no operator names one (crestMarksDir).
const crestMarksSubdir = "marks"

/*
================
crestMarksDir

The directory the crest store and GET /marks/ share: SRO_AGENT_MARKS_DIR
when an operator names one, otherwise crestMarksSubdir inside the shard's
authority directory (#3454). Guild crests are native (the client uploads
a crest and fetches it back from the MarkFTP host), so a shard without the
operator setting must still accept them: with no directory every upload
was refused. The authority directory is the one per-shard directory every
deployment keeps across releases; the release proof already redirects it
into its own state, and the store's permission walk skips subdirectories.
================
*/
func crestMarksDir(configured, authorityDir string) string {
	if dir := strings.TrimSpace(configured); dir != "" {
		return dir
	}
	if authorityDir == "" {
		return ""
	}
	return filepath.Join(authorityDir, crestMarksSubdir)
}

/*
================
openAuthorityPlane
================
*/
func openAuthorityPlane(
	startupContext context.Context,
	ts *transport.Server,
	ownedShard shard.Definition,
	accountIDs []string,
	ready *readiness.Gate,
	devPaths enterworld.DevPaths,
	characterRoster *enterworld.Roster,
	sessionVerifier *auth.AgentSessionVerifier,
	enterWorldSecret []byte,
	loaded authorityTextdata,
) (authorityPlane, error) {
	if err := startupContext.Err(); err != nil {
		return authorityPlane{}, err
	}
	textdata := loaded.catalogs
	options := store.OptionsFromEnv()
	// The startup context reaches the store's open (#3186): a stop
	// during the long load leaves within a second, and a cancelled
	// open never quarantines or recovers on its way out.
	options.Context = startupContext
	// Port-only, not native (owner, 2026-11-07, #2769): new characters are
	// created at the 2.5-page inventory base; the world entry raises the
	// rest (wiring_gameplay.go publishes the same reading to the entry).
	options.InventoryPages = enterworld.InventoryPagesFromEnv()
	// Port-only, not native (owner, 2026-11-21): raised account and guild
	// warehouses (storage_pages.go); unset is native.
	storagePages, err := storagePagesFromEnv()
	if err != nil {
		return authorityPlane{}, err
	}
	options.StoragePages = storagePages
	if storagePages.Personal > 0 || storagePages.Guild > 0 {
		log.Infof("storage: account warehouse %d pages, level-5 guild warehouse %d pages (%s, %s; 0 is native)",
			storagePages.Personal, storagePages.Guild, EnvStoragePages, EnvGuildStoragePages)
	}
	options.DefaultSkills = enterworld.DefaultSkillSeeder(textdata.Skills)
	options.DefaultInventory = enterworld.StarterInventorySeeder(
		characterRoster,
		textdata.Items,
		devPaths.EquipItemsEnabled,
	)

	options.DefaultQuests = func(raceKey string) ([]enterworld.ActiveQuestRecord, error) {
		definitions, err := loaded.loadQuests()
		if err != nil {
			return nil, err
		}
		return quest.DefaultQuestSeeder(definitions)(raceKey)
	}

	ts.SetBootPhase(transport.BootPhaseOpeningStore)
	authorityStore, err := store.Open(store.DirForShardFromEnv(ownedShard.ID), options)
	if err != nil {
		return authorityPlane{}, fmt.Errorf("store: %w", err)
	}
	// Before any session: a build that numbered an object afresh (#3994)
	// leaves stored rows under the old id, so every row, and the companion
	// it carries (#4019), takes its codename's current one.
	rebound, err := authorityStore.RebindItemIdentities(ownedShard.ID, store.ObjectIdentities{
		Item: func(codename string) (uint32, bool) {
			ref, ok := textdata.Items.ItemRefByCodename(codename)
			if !ok || ref == nil {
				return 0, false
			}
			return ref.RefObjID, true
		},
		Companion: func(codename string) (uint32, bool) {
			ref, ok := textdata.Items.CharacterRefByCodename(codename)
			if !ok || ref == nil {
				return 0, false
			}
			return ref.RefObjID, true
		},
	})
	if err != nil {
		authorityStore.Close()
		return authorityPlane{}, fmt.Errorf("shard %q item identities: %w", ownedShard.ID, err)
	}
	if rebound > 0 {
		log.Infof("store: %d stored item rows moved to their codename's current id", rebound)
	}
	authorityStore.ReapMaturedDeletions()
	if err := authorityStore.ValidateShardState([]string{ownedShard.ID}); err != nil {
		authorityStore.Close()
		return authorityPlane{}, fmt.Errorf("shard %q authority: %w", ownedShard.ID, err)
	}
	if err := authorityStore.ValidateCharacterOwners(accountIDs); err != nil {
		authorityStore.Close()
		return authorityPlane{}, fmt.Errorf(
			"shard %q character ownership: %w",
			ownedShard.ID,
			err,
		)
	}
	rebuilds, err := rebuildEarlyCharacters(authorityStore, ownedShard.ID, textdata)
	if err != nil {
		authorityStore.Close()
		return authorityPlane{}, err
	}
	if err := grantBetaPremium(authorityStore, accountIDs, textdata); err != nil {
		authorityStore.Close()
		return authorityPlane{}, fmt.Errorf("shard %q premium bridge: %w", ownedShard.ID, err)
	}
	staffSources, err := openStaffSources(authorityStore, ownedShard.ID)
	if err != nil {
		authorityStore.Close()
		return authorityPlane{}, err
	}

	levelCap, err := progression.LevelCapFromEnv()
	if err != nil {
		authorityStore.Close()
		return authorityPlane{}, err
	}
	// The published skill tier and the level cap are separate switches
	// (the build's skill import and database snapshot publish the rows;
	// SRO_LEVEL_CAP admits the levels). A table whose top tier outruns
	// the cap leaves those ranks board-visible but unlearnable, answered
	// only by the generic mastery refusal, so say so once at startup.
	if highest := textdata.Skills.MaxMasteryRequirement(); highest > 100 && highest > levelCap {
		log.Warnf("skills: loaded table requires mastery %d but %s caps progression at %d; "+
			"the top ranks will show on the board and refuse learning (raise the cap or rebuild without the database tier)",
			highest, progression.EnvLevelCap, levelCap)
	}
	// The crest store lives in the marks directory (#2282): uploaded
	// crests are stored there content-addressed beside any host art,
	// and the same instance serves the register lane, so an upload
	// resolves by name the moment it commits. Every shard has one
	// (crestMarksDir, #3454).
	marksDir := crestMarksDir(os.Getenv(agentapi.EnvMarksDir), authorityStore.Dir())
	var crests *crest.Store
	if marksDir != "" {
		var err error
		crests, err = crest.NewStore(marksDir)
		if err != nil {
			authorityStore.Close()
			return authorityPlane{}, fmt.Errorf("crest store: %w", err)
		}
	}
	config := agentapi.Config{
		Store:                 authorityStore,
		CharacterPresentation: characterPresentationProjector(characterRoster, textdata.Levels),
		CharacterCreationValid: func(character *domain.Character) bool {
			return enterworld.CharacterCreationValid(character, characterRoster)
		},
		CharacterNameAllowed: textdata.NameFilter.Allowed,
		ShardID:              ownedShard.ID,
		AgentSessionVerifier: sessionVerifier,
		PrivateNetwork:       os.Getenv("SRO_GAMEWORLD_PRIVATE_NETWORK") == "1",
		Readiness:            ready,
		EnterWorldAuthSecret: enterWorldSecret,
		MarksDir:             marksDir,
		Crests:               crests,
		MaintenanceGatePath:  strings.TrimSpace(os.Getenv(agentapi.EnvMaintenanceGate)),
		MaintenanceMessage:   agentapi.MaintenanceMessageFromEnv(),
		// The roster publishes the same port-only suit-look rules the
		// world entry publishes, from the same shard env flags (#4128).
		JobSuitHidesArmor:       action.JobSuitHidesArmorFromEnv(),
		FellowRiding:            action.FellowRidingFromEnv(),
		AlchemyBox:              alchemy.BoxEnabled(os.Getenv(alchemy.EnvAlchemyBox)),
		MoonlitThiefSuit:        action.MoonlitThiefSuitFromEnv(),
		AuthoredAreas:           devPaths.AuthoredAreas,
		BenchmarkFixtureControl: os.Getenv(agentapi.EnvBenchmarkFixtureControl) == "1",
		LevelCap:                levelCap,
		Skill:                   benchmarkSkills(textdata.Skills),
		WeaponEquipper:          benchmarkWeapons(textdata.Items),
		OldestProtocol:          shardOldestProtocol(),
	}
	config.ReportProof = ts.Hub.AcceptReport
	config.CharacterInPlay = func(divisionID, characterName string) bool {
		key := divisionID + ":" + strings.ToLower(characterName)
		_, bound := ts.Hub.BoundSession(key)
		return bound
	}
	config.AcquireCharacterControl = func(
		divisionID string,
		characterName string,
	) (func(), bool) {
		key := divisionID + ":" + strings.ToLower(characterName)
		lease, acquired := ts.Hub.AcquireBindingControl(key)
		if !acquired {
			return nil, false
		}
		return lease.Release, true
	}
	api, err := agentapi.New(config)
	if err != nil {
		authorityStore.Close()
		return authorityPlane{}, fmt.Errorf("agentapi: %w", err)
	}

	return authorityPlane{
		store:      authorityStore,
		rebuilds:   rebuilds,
		agentAPI:   api,
		loadQuests: loaded.loadQuests,
		textdata:   textdata,
		crests:     crests,
		staff:      staffSources,
	}, nil
}

/*
================
newBootstrapDependencies
================
*/
func newBootstrapDependencies(
	authorityStore *store.Store,
	paths enterworld.DevPaths,
	characterRoster *enterworld.Roster,
	ownedShard shard.Definition,
	textdata *enterworld.TextdataCatalogs,
) (*enterworld.Deps, error) {
	deps, err := enterworld.NewDevDepsWithRoster(paths, textdata, characterRoster)
	if err != nil {
		return nil, err
	}
	deps.Characters = authorityStore.Characters()
	deps.ResolveDivisionID = func(requested string) string {
		if requested == ownedShard.ID {
			return ownedShard.ID
		}
		return ""
	}
	deps.MutateCharacter = func(character *enterworld.Character, label string, mutate func()) {
		if character != nil {
			label += " " + character.Name
		}
		authorityStore.MutateCharacter(character, label, mutate)
	}
	deps.MutateCharacters = func(characters []*enterworld.Character, label string, mutate func()) {
		authorityStore.MutateCharacters(characters, label, mutate)
	}
	deps.UpdateCharacter = func(character *enterworld.Character, label string, update func() bool) bool {
		if character != nil {
			label += " " + character.Name
		}
		return authorityStore.UpdateCharacter(character, label, update)
	}
	deps.UpdateCharacters = authorityStore.UpdateCharacters
	deps.ItemSaleNote = authorityStore.NoteItemSale
	// The trade history rows (trade_history.go, port-only) are noted inside
	// each trade's commit door, so they ride its transaction.
	deps.TradeNote = authorityStore.NoteTrade
	deps.MutateCharacterDeferred = func(character *enterworld.Character, label string, mutate func()) {
		if character != nil {
			label += " " + character.Name
		}
		authorityStore.MutateCharacterDeferred(character, label, mutate)
	}
	deps.MutateCharactersDeferred = authorityStore.MutateCharactersDeferred
	deps.UpdateCharacterDeferred = func(character *enterworld.Character, label string, update func() bool) bool {
		if character != nil {
			label += " " + character.Name
		}
		return authorityStore.UpdateCharacterDeferred(character, label, update)
	}
	deps.UpdateCharactersDeferred = authorityStore.UpdateCharactersDeferred
	deps.UpdateTrade = authorityStore.UpdateTrade
	deps.HalloweenAccountRecord = authorityStore.HalloweenAccount
	deps.SookArenaAccountRecord = authorityStore.SookArenaAccount
	deps.CloseJobWeek = authorityStore.CloseJobWeek
	deps.JobRankings = authorityStore.JobRankings
	deps.ReadCharacter = func(divisionID string, read func()) {
		authorityStore.ReadState(read)
	}
	deps.ReadLock = func(string) { authorityStore.ReadLock() }
	deps.ReadUnlock = func(string) { authorityStore.ReadUnlock() }
	deps.CharacterWriteEpoch = authorityStore.CharacterWriteEpoch
	deps.CanEnterWorldRegion = func(character *enterworld.Character, regionID uint16) bool {
		return paths.AuthoredAreas.CanEnterRegion(regionID, character != nil && character.GMPrivilege)
	}
	deps.Letters = authorityStore.Letters()
	deps.Guilds = authorityStore.Guilds()
	deps.GuildWars = authorityStore.GuildWars()
	deps.TrainingCamps = authorityStore.TrainingCamps()
	deps.Fortresses = authorityStore.Fortresses()
	deps.Alliances = authorityStore.Alliances()
	return deps, nil
}

/*
================
readinessProgress

What readiness asks of the simulation: nil while ticks keep finishing
(simulation.Ticker.Progress).
================
*/
type readinessProgress interface {
	Progress(now time.Time) error
}

/*
================
configureReadiness

Installs readyCheck as the transport's readiness probe. Liveness
(/transport/healthz) stays independent of it.
================
*/
func configureReadiness(
	ts *transport.Server,
	authorityStore *store.Store,
	ready *readiness.Gate,
	progress readinessProgress,
) {
	ts.SetReadyCheck(readyCheck(authorityStore, ready, progress))
}

/*
================
tickCommit

The store's batch as the ticker drives it: one transaction per tick for the
tick-only doors (store tickbatch.go). A failed flush is already loud: the
store logs PERSIST FAILING and readiness fails on its health.
================
*/
func tickCommit(authorityStore *store.Store) simulation.TickCommit {
	return simulation.TickCommit{
		Begin: authorityStore.BeginTickBatch,
		Flush: func() simulation.TickCommitStats {
			stats := authorityStore.FlushTickBatch()
			return simulation.TickCommitStats{Deferred: stats.Deferred, Rows: stats.Rows, Elapsed: stats.Duration,
				Flushed: stats.Flushed, Failed: stats.Err != nil}
		},
	}
}

/*
================
readyCheck

The probe answers from atomics only: the process gate, the tick progress
and the store's published health. It never takes the store or gameplay
locks, so a stalled tick or a writer queued behind a reader yields a prompt
not-ready instead of a probe that waits with them (#570).
================
*/
func readyCheck(authorityStore *store.Store, ready *readiness.Gate, progress readinessProgress) func() error {
	return func() error {
		if !ready.Ready() {
			return fmt.Errorf("process is not accepting traffic")
		}
		if err := progress.Progress(time.Now()); err != nil {
			return err
		}
		health := authorityStore.Health()
		if health.FailedWrites < storeReadyFailedWritesFloor {
			return nil
		}
		return fmt.Errorf(
			"authority store persist failing: %d consecutive failed write(s) since %s: %s",
			health.FailedWrites,
			health.FailingSince.Format(time.RFC3339),
			health.LastError,
		)
	}
}

/*
================
logAuthorityReady
================
*/
func logAuthorityReady(authorityStore *store.Store, deps *enterworld.Deps) {
	characterCount := 0
	divisionIDs := authorityStore.DivisionIDs()
	for _, divisionID := range divisionIDs {
		characterCount += len(deps.CharactersForDivision(divisionID))
	}

	ground := authorityStore.GroundSnapshotForRestore()
	meta := authorityStore.MetaView()
	log.Infof(
		"store: authority ready: %d character(s) across %d division(s), %d ground item(s), gidCounter=%d",
		characterCount,
		len(divisionIDs),
		ground.ItemCount(),
		meta.GidCounter,
	)
}

/*
================
benchmarkSkills

The fixture's view of a skill row (agentapi.BenchmarkSkill): group, rank,
and the masteries and prerequisite groups it requires, empty slots (id 0)
left out.
================
*/
func benchmarkSkills(skills *enterworld.TextdataSkills) agentapi.SkillResolver {
	return func(id uint32) (agentapi.BenchmarkSkill, bool) {
		return benchmarkSkill(skills, id)
	}
}

/*
================
benchmarkSkill
================
*/
func benchmarkSkill(skills *enterworld.TextdataSkills, id uint32) (agentapi.BenchmarkSkill, bool) {
	row, ok := skills.SkillByID(id)
	if !ok {
		return agentapi.BenchmarkSkill{}, false
	}
	_, rank, _ := skills.SkillGroupRank(id)
	skill := agentapi.BenchmarkSkill{Group: row.Group, Rank: rank}
	for _, mastery := range row.Masteries {
		if mastery.ID != 0 {
			skill.Masteries = append(skill.Masteries, domain.CharacterMastery{ID: mastery.ID, Level: mastery.Level})
		}
	}
	for _, prerequisite := range row.Prerequisites {
		if prerequisite.ID != 0 {
			skill.Prerequisites = append(skill.Prerequisites,
				agentapi.BenchmarkSkillPrerequisite{Group: prerequisite.ID, Rank: prerequisite.Level})
		}
	}
	return skill, true
}

/*
================
shardOldestProtocol

The oldest release protocol this shard's browser routes serve. With
SRO_BATTLE_ARENA on (port-only, #3910) the arena manager stands in town
and its select grant carries the state word only a protocol-26 tab
reads, so the shard serves only from 26 and an older tab reloads at its
next token. With SRO_ATTENDANCE on (port-only, #3255) every entered
session gets the attendance snapshot whose tier rows only a protocol-29
tab reads, so the shard serves only from 29. With SRO_SIEGE_DUNGEON on
(port-only, #4981) the cave's entry takes the entrant's own gold, which
only a protocol-35 tab says, so the shard serves only from 35. Off, it
serves what every shard serves. The latest of the switches' protocols wins.
================
*/
func shardOldestProtocol() int {
	oldest := releaseprotocol.Oldest
	if sookarena.Enabled(os.Getenv(sookarena.Env)) {
		// Bosses can scale before normal waves do. Startup validates the cap.
		if levelCap, _ := progression.LevelCapFromEnv(); levelCap >= sookarena.FirstScaledLevel {
			oldest = max(oldest, releaseprotocol.SurvivalSpawnProtocol)
		}
	}
	if action.PvpDuelFromEnv() {
		oldest = max(oldest, releaseprotocol.PvpMeterProtocol)
	}
	if battlearena.Enabled() {
		oldest = max(oldest, releaseprotocol.ArenaProtocol)
	}
	if action.AttendanceFromEnv() {
		oldest = max(oldest, releaseprotocol.AttendanceProtocol)
	}
	if siegedungeon.Enabled() {
		oldest = max(oldest, releaseprotocol.SiegeDungeonProtocol)
	}
	return oldest
}

/*
================
benchmarkWeapons

The fixture's loadout weapon (agentapi.WeaponEquipper): the item must be
a weapon in itemdata and pass the game's own equip gate for the character
(action.EquipRefusal: race, level, gender, mastery). Its row is a fresh
item, as the creation roster grants one.
================
*/
func benchmarkWeapons(items *enterworld.TextdataItems) agentapi.WeaponEquipper {
	return func(character *domain.Character, codename string) (domain.InventoryRow, string) {
		return benchmarkWeapon(items, character, codename)
	}
}

/*
================
benchmarkWeapon
================
*/
func benchmarkWeapon(items *enterworld.TextdataItems, character *domain.Character, codename string) (domain.InventoryRow, string) {
	ref, ok := items.ItemRefByCodename(codename)
	if !ok || ref == nil {
		return domain.InventoryRow{}, "unknownItem"
	}
	typeFlags := ref.TypeFlags()
	if socket, ok := inventory.EquipSocketForTypeFlags(typeFlags); !ok || socket != inventory.SocketWeapon {
		return domain.InventoryRow{}, "notWeapon"
	}
	durability := enterworld.FreshItemDurability(ref)
	item := inventory.Item{
		Slot:       inventory.SocketWeapon,
		RefObjID:   ref.RefObjID,
		Codename:   ref.Codename,
		TypeFlags:  typeFlags,
		Durability: uint32(durability),
		Quantity:   1,
	}
	if fault := action.EquipRefusal(items, character, item); fault != nil {
		return domain.InventoryRow{}, fault.Reason
	}
	return domain.InventoryRow{
		Slot:         int64(inventory.SocketWeapon),
		RefObjID:     ref.RefObjID,
		Codename:     ref.Codename,
		TypeFlags:    typeFlags,
		VarianceBits: "0",
		Durability:   durability,
		StackCount:   1,
	}, ""
}
