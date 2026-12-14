/*
===========================================================================
devdeps.go - bootstrap composition of verified gameplay reference owners.

Loads the roster and tables before network admission. Durable characters
are injected by the authority composition root, never seeded from a file.
===========================================================================
*/
package enterworld

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/game/world/worldarea"
)

// Environment overrides for development reference data. Durable character
// state is intentionally absent: the authority store is the only character
// source in every runtime mode.
const (
	// EnvMissionChatPath overrides the mission chat config file.
	EnvMissionChatPath = "SRO_MISSION_CHAT_PATH"
	// EnvMissionEquipItems controls mission equipment emission (default on).
	EnvMissionEquipItems = "MISSION_EQUIP_ITEMS"
)

// Module-relative development defaults.
var (
	// mission-chat.json is owned by this server.
	devDefaultMissionChatPath = filepath.Join("config", "mission-chat.json")
)

/*
================
DevPaths

DevPaths names every data source the dev Deps read. RosterPath is the
verified server-owned playable-character identity catalogue; browser
presentation metadata is deliberately absent from this composition. The remaining
zero-value fields take their module-relative defaults. Characters are deliberately NOT a path: the
authority store owns them (server.go injects Deps.Characters after Open).
================
*/
type DevPaths struct {
	RosterPath        string
	TextdataDir       string
	MissionChatPath   string
	EquipItemsEnabled bool
	StarterKitEnabled bool
	NpcSpawns         NpcSpawnConfig
	MonsterSpawns     MonsterSpawnConfig
	AuthoredAreas     *worldarea.Catalog
	// StructureZones is world-authority/structure-zones.json: the event
	// zones the fortress worlds' structures stand on.
	StructureZones string
}

/*
================
DevPathsFromEnv

DevPathsFromEnv resolves bootstrap-owned optional environment settings
around the two required roots supplied by the composition layer.
================
*/
func DevPathsFromEnv(characterAuthorityDir, textdataDir string) DevPaths {
	return DevPaths{
		RosterPath:        filepath.Join(characterAuthorityDir, "catalog.json"),
		TextdataDir:       textdataDir,
		MissionChatPath:   os.Getenv(EnvMissionChatPath),
		EquipItemsEnabled: os.Getenv(EnvMissionEquipItems) != "0",
		StarterKitEnabled: BetaStarterKitEnabled(),
		NpcSpawns:         NpcSpawnConfigFromEnv(),
		MonsterSpawns:     MonsterSpawnConfigFromEnv(),
	}
}

/*
================
NewDevDeps

NewDevDeps assembles the server-authoritative Deps from an eagerly loaded
semantic textdata view, the character roster, mission chat config and
division policy. Browser-owned model/audio/minimap catalogues are not loaded
here.

Characters and persistence are NOT assembled here: the authority store
owns both (ADR-1 D2/D3), and the server wiring injects
Deps.Characters / Deps.MutateCharacter / Deps.ResolveDivisionID after
store.Open. The server wiring also APPENDS the division ground rows to
ObjectListRows after construction (the item lane owns the registry).
================
*/
func NewDevDeps(paths DevPaths, textdata *TextdataCatalogs) (*Deps, error) {
	if err := validateLoadedTextdata(textdata); err != nil {
		return nil, err
	}
	rosterPath := paths.RosterPath
	if rosterPath == "" {
		return nil, fmt.Errorf("bootstrap: server character-authority catalogue path is required")
	}
	roster, err := LoadRoster(rosterPath)
	if err != nil {
		return nil, fmt.Errorf("bootstrap: load server character-authority catalogue: %w", err)
	}
	return NewDevDepsWithRoster(paths, textdata, roster)
}

/*
================
NewDevDepsWithRoster

NewDevDepsWithRoster assembles gameplay with the already validated roster
owned by the process composition root. Character-select projection and
enter-world bootstrap must read the same catalogue instance.
================
*/
func NewDevDepsWithRoster(paths DevPaths, textdata *TextdataCatalogs, roster *Roster) (*Deps, error) {
	if err := validateLoadedTextdata(textdata); err != nil {
		return nil, err
	}
	if roster == nil {
		return nil, fmt.Errorf("bootstrap: loaded character roster is required")
	}

	// Characters come from the authority store, injected by the server
	// wiring AFTER this constructor (Deps.Characters, Deps.MutateCharacter,
	// Deps.ResolveDivisionID). Bare NewDevDeps serves an empty source:
	// every enter-world answers characterNotFound, which is the correct
	// posture for a Deps that nobody attached a store to (tests build
	// their own sources; production always injects).
	source := StaticCharacterSource{}

	// The composition root materializes these tables before opening network
	// admission. Reuse that one view here; never hide filesystem work in the
	// first EnterWorld request.
	textdataDir := paths.TextdataDir
	items := textdata.Items
	levels := textdata.Levels
	skills := textdata.Skills
	magicOptions := textdata.MagicOptions

	// Mission chat config (bootstrap systemMessages).
	chatPath := paths.MissionChatPath
	if chatPath == "" {
		chatPath = devDefaultMissionChatPath
	}
	chatConfig := LoadMissionChatConfig(chatPath)

	npcSpawns := paths.NpcSpawns
	var nestWorldNpcs []simulation.WorldNpc
	if len(npcSpawns.Roster) == 0 {
		roster, gateErr := simulation.AppendTeleportGates(textdataDir, simulation.LoadNpcWorldRoster(textdataDir))
		if gateErr != nil {
			return nil, gateErr
		}
		// The fortress staff, pulleys and inner gates stand in their
		// fortress world, not the field (simulation/npcnestworld.go).
		var nestErr error
		npcSpawns.Roster, nestWorldNpcs, nestErr = simulation.SplitNestWorldNpcs(roster)
		if nestErr != nil {
			return nil, fmt.Errorf("bootstrap: %w", nestErr)
		}
		gateKinds, kindsErr := simulation.LoadRuntimeGateKinds(textdataDir)
		if kindsErr != nil {
			return nil, kindsErr
		}
		npcSpawns.GateKinds = gateKinds
		if len(npcSpawns.Roster) == 0 && npcSpawns.Enabled {
			return nil, fmt.Errorf(
				"bootstrap: NPC spawning is enabled but the shipped npcpos/characterdata roster is empty under %s",
				textdataDir,
			)
		}
	}
	// Port-only (#3648, #3910): the arena kinds the switches in force
	// stand, resolved by codename from the tables; a switch whose kind
	// the tables lack refuses here, naming the build layer that stages
	// it, rather than spawn an object no client can draw.
	arenaKinds, kindsErr := simulation.LoadArenaKinds(textdataDir)
	if kindsErr != nil {
		return nil, fmt.Errorf("bootstrap: %w", kindsErr)
	}
	npcSpawns.ArenaKinds = arenaKinds
	if len(npcSpawns.WorldNpcs) == 0 {
		// Port-only (#3314): the Muhan arenas' managers and change NPCs
		// stand in their arena worlds while SRO_MUHAN is on.
		var err error
		npcSpawns.WorldNpcs, err = simulation.LoadMuhanArenaNpcs(textdataDir, monster.MuhanEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only (#3648): the Styria Clash treasure boxes stand in
		// the arena world while SRO_STYRIA_CLASH is on.
		npcSpawns.WorldNpcs = append(npcSpawns.WorldNpcs, simulation.StyriaArenaBoxes(arenaKinds)...)
		// Port-only (#4891): the v1.188 Forgotten World attendants stand in
		// every layer of their own world (63-84) while
		// SRO_FORGOTTEN_WORLD_ENTRY is on.
		attendants, err := simulation.LoadTempleAttendants(textdataDir, monster.ForgottenWorldEntryEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		npcSpawns.WorldNpcs = append(npcSpawns.WorldNpcs, attendants...)
	}
	npcSpawns.WorldNpcs = append(npcSpawns.WorldNpcs, nestWorldNpcs...)
	if npcSpawns.Enabled {
		if err := simulation.ValidateNpcRoster(npcSpawns.Roster); err != nil {
			return nil, fmt.Errorf("bootstrap: invalid NPC roster: %w", err)
		}
	}
	// Port-only, not native: a seasonal look (So-Ok's Christmas Gift's
	// Santa So-Ok) dresses its NPC for its window. A reference the data
	// does not ship dresses nothing and the boot log says so.
	if look := npcSpawns.Look; look != nil {
		ref, ok := simulation.LoadNpcLookRef(textdataDir, look.LookCodename)
		if !ok {
			log.Warnf("bootstrap: seasonal look %s is not an enabled NPC reference under %s; %s keeps its own look", look.LookCodename, textdataDir, look.Codename)
		} else {
			npcSpawns.Looks = simulation.NewNpcLookRosters(npcSpawns.Roster, simulation.NpcLook{Codename: look.Codename, Look: ref, StartsAt: look.StartsAt, EndsAt: look.EndsAt})
		}
	}

	// Monster population (monster-live wave), ON BY DEFAULT (human
	// ruling seq388; MISSION_SPAWN_MONSTERS=0 is the kill switch). The
	// registry only exists while enabled - the killed path pays nothing.
	// Emission is per-viewer interest-scoped (worldgeom.InterestVisible); the
	// Resource-authored areas contribute ordinary template nests before the
	// registry is constructed; there is no per-session synthetic population.
	monsterSpawns := paths.MonsterSpawns
	var monsters *simulation.MonsterState
	if monsterSpawns.Enabled {
		template := monster.LoadTemplate(textdataDir)
		template, err := monster.AppendTrainingDummies(template, monster.TrainingDummyEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template, err = monster.AppendJobWarActor(template, monster.JobWarEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template, err = monster.AppendCap110(template, textdataDir, monster.Cap110Enabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only, not native: a denser Alexandria field
		// (monster/alexandria_nests.go).
		template, err = template.WithAlexandriaExtraNests(monster.AlexandriaExtraNestsEnabled(), monster.Cap110Enabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.PharaohTombEnabled() {
			// Port-only (#1750): the tomb worlds join the catalogue only
			// while their switch is on, before any division opens.
			if err := instance.RegisterPortOnly(instance.PharaohTombDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		template, err = monster.AppendPharaohTomb(template, textdataDir, monster.PharaohTombEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.TempleEnabled() {
			// Port-only (#1800 step 3): the temple band worlds join the
			// catalogue only while their switch is on, before any
			// division opens.
			if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		template, err = monster.AppendTemple(template, textdataDir, monster.TempleEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template, err = monster.AppendQinshi(template, textdataDir, monster.QinshiEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template, err = monster.AppendSkytemple(template, textdataDir, monster.SkytempleEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template, err = monster.AppendRoc(template, textdataDir, monster.RocEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.BaghdadDungeonEnabled() {
			// Port-only (#4134): the Baghdad dungeon worlds join the
			// catalogue only while their own switch is on, apart from
			// the continent's, before any division opens.
			if err := instance.RegisterPortOnly(instance.ArabiaDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		template, err = monster.AppendArabia(template, textdataDir, monster.ArabiaEnabled(), monster.BaghdadDungeonEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.JupiterEnabled() {
			// Port-only (#3267): the Jupiter field world joins the
			// catalogue only while its switch is on, before any
			// division opens.
			if err := instance.RegisterPortOnly(instance.JupiterFieldDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		template, err = monster.AppendJupiter(template, textdataDir, monster.JupiterEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.JupiterTempleEnabled() {
			// Port-only (#3267): the temple worlds join beside the
			// field while their switch is on.
			if err := instance.RegisterPortOnly(instance.JupiterTempleDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		template, err = monster.AppendJupiterTemple(template, textdataDir, monster.JupiterTempleEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.MuhanEnabled() {
			// Port-only (#3273): the Muhan wave worlds join the
			// catalogue only while their switch is on, before any
			// division opens.
			if err := instance.RegisterPortOnly(instance.MuhanDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		if styria.Enabled() {
			// Port-only (#3648): the Styria Clash arena world joins
			// the catalogue only while its switch is on, before any
			// division opens.
			if err := instance.RegisterPortOnly(instance.StyriaDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		if battlearena.Enabled() {
			// Port-only (#3910): the Battle Arena worlds join the
			// catalogue only while their switch is on, before any
			// division opens.
			if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		if siegedungeon.Enabled() {
			// Port-only (#5726): the Cave of Discipline world joins
			// the catalogue only while its switch is on, before any
			// division opens.
			if err := instance.RegisterPortOnly(instance.SiegeDungeonDefinitions()); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		muhanWaves, err := monster.LoadMuhanWaves(textdataDir, monster.MuhanEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap muhan waves: %w", err)
		}
		// Before the second hunting grounds: five of their kinds are the
		// tomb overlay's MOB_TQ_* rows while the tomb is on (the build
		// places them there, hunting2_import.standing_characters), so the
		// refs must stand when their nests resolve (sro-catalogue's order).
		if monster.QinShiTombFromEnv() {
			// Port-only, not native: Qin-Shi Emperor Tomb Floor 1-4
			// monster refs and spawn nests (monster/qinshi_tomb.go).
			template, err = template.WithQinShiTomb(textdataDir)
			if err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
			// Port-only, not native: copies of tomb nests in the
			// floors' walkable gaps (monster/jangan_cave_nests.go).
			template, err = template.WithJanganCaveExtraNests(monster.JanganCaveExtraNestsEnabled())
			if err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		} else if sookarena.Enabled(os.Getenv(sookarena.Env)) {
			// Port-only: arena encounters need cave actors, not cave nests or doors.
			template, err = template.WithQinShiArenaRefs(textdataDir)
			if err != nil {
				return nil, fmt.Errorf("arena cave references: %w", err)
			}
		}
		// Port-only (#3270): the second hunting grounds' population
		// joins the default world while its switch is on.
		template, err = monster.AppendHunting2(template, textdataDir, monster.Hunting2Enabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only (#3329): the export-world areas' population joins
		// only while its switch is on, gated by the packed areas'
		// admission index; no file yet is the native population.
		template, err = monster.AppendExportWorld(template, textdataDir, monster.ExportWorldEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only: the Pharaoh Temple's kinds and nests join its seven
		// dungeons while the temple's switch is on.
		template, err = monster.AppendPharaohTemple(template, textdataDir, monster.PharaohTempleEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only, not native: the build-locked STR and INT copies of the
		// field uniques (SRO_STR_INT_UNIQUES). Before the summon references,
		// so a copy keeps its base's unique summon behaviour.
		template, err = monster.AppendStrIntUniques(template, monster.StrIntUniquesEnabled())
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only, custom (SRO_SERVER_MISSIONS): the Enraged variants of
		// the announced uniques, scaled to the cap (monster/enraged.go).
		// Also before the summon references, so a variant summons as its
		// base does.
		template, err = appendEnragedUniques(template, skills, monsterSpawns.LevelCap)
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		// Port-only, custom (SRO_SERVER_MISSIONS): the Treasure Rush's
		// chest references (monster/treasure_chest.go).
		template = appendTreasureChests(template)
		if rate, _ := monster.PharaohGearRateFromEnv(); rate > 1 && monster.PharaohTombEnabled() {
			log.Infof("bootstrap: Pharaoh Tomb elites and uniques roll equipment x%d (%s, port-only)", rate, monster.EnvPharaohGearRate)
		}
		resolvedTemplate, err := appendAuthoredAreaPopulation(template, paths.AuthoredAreas)
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template = resolvedTemplate
		template, err = appendFortressStructures(template, textdataDir, paths.StructureZones)
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		template, err = WithMonsterSummonReferences(template, skills)
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		if monster.JobMonsterSpeedFromEnv() {
			// Port-only, not native: thief and hunter monsters move 30%
			// faster (monster/jobmonsterspeed.go).
			var scaled int
			template, scaled = template.WithJobMonsterSpeed()
			log.Infof("bootstrap: %d job monster types move 30%% faster (%s)", scaled, monster.EnvJobMonsterSpeed)
		}
		// Port-only, not native: with SRO_MOB_LEVEL_CLAMP on, ordinary monsters
		// above the level cap stand one below it (monster/levelclamp.go).
		// Last, so its curve sees every family the switches above appended.
		template, err = WithMobLevelClamp(template, skills, monsterSpawns.LevelCap)
		if err != nil {
			return nil, fmt.Errorf("bootstrap: %w", err)
		}
		monsters = simulation.NewMonsterState(template)
		if monster.QinShiTombFromEnv() {
			// Port-only, not native: the tomb trigger chain owns the
			// Floor 5 unique spawns (simulation/tomb_chain.go, #2372).
			if err := monsters.InstallTombChain(); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		if monster.MuhanEnabled() {
			// Port-only, not native: the wave director owns the Muhan
			// arenas' twenty-wave runs (simulation/muhan_chain.go).
			if err := monsters.InstallMuhanChain(muhanWaves); err != nil {
				return nil, fmt.Errorf("bootstrap: %w", err)
			}
		}
		log.Infof("bootstrap: monster population ON (kill switch MISSION_SPAWN_MONSTERS=0): template %d nest rows / %d spawnable types; per-viewer native 320-unit block interest",
			len(template.Nests), len(template.SpawnableRefs()))
		// The camp a cave grinder stands in refills on this rule or on
		// the authored delays; #5162 shipped blind because the state
		// was on no surface. Announce it like every other port-only
		// feature so a dropped job row shows in the first boot line.
		if minSec, maxSec, on := simulation.CaveRespawnWindow(); on {
			log.Infof("bootstrap: fast cave respawn ON (%s): respawning non-unique nests in the Ch'in Tomb regions 32770-32775 draw %d-%d s instead of their authored delays (port-only, not native)",
				simulation.EnvJanganCaveRespawn, minSec, maxSec)
		} else {
			log.Infof("bootstrap: fast cave respawn OFF (%s): the Ch'in Tomb regions keep their authored respawn delays",
				simulation.EnvJanganCaveRespawn)
		}
	} else {
		log.Infof("bootstrap: monster population KILLED via MISSION_SPAWN_MONSTERS=0 (retail default is ON)")
	}

	deps := &Deps{
		Roster:              roster,
		Characters:          source,
		Items:               items,
		SiegeStructUpgrades: siegeStructureUpgradeRows(textdataDir, items),
		Levels:              levels,
		Skills:              skills,
		MagicOptions:        magicOptions,
		SetGroups:           textdata.SetGroups,
		EquipItemsEnabled:   paths.EquipItemsEnabled,
		NpcSpawns:           npcSpawns,
		ResolveDivisionID:   DevResolveDivisionIDFromCatalog(source),
		SystemMessages: func(character *Character) interface{} {
			return BuildSystemMessages(chatConfig, character)
		},
		// RefObj mirror rows: the FULL playable-character catalogue, NPC
		// roster, every itemdata-reachable COS, and FULL spawnable monster
		// roster (WIP seq140 C1 - the client seeds ONCE per session; a
		// refObjId first seen on a later 0x30D7 is silently dropped, so
		// the snapshot must carry every type that can ever stream).
		RefObjSnapshot: func() []RefObjRow {
			rows := CharacterModelRefObjSnapshot(roster)
			rows = append(rows, npcSpawns.NpcRefObjSnapshot()...)
			for _, ref := range items.SummonableCharacterRefs() {
				rows = append(rows, RefObjRow{
					RefObjID:                   ref.RefObjID,
					TidWord:                    ref.TidWord,
					Codename:                   ref.Codename,
					NameStrID:                  ref.NameStrID,
					Name:                       ref.Name,
					Level:                      ref.Level,
					MaxHP:                      ref.MaxHP,
					MountedAttackCapability210: ref.MountedAttackCapability210,
					Kind:                       "cos",
				})
			}
			return append(rows, monsterSpawns.MonsterRefObjSnapshot(monsters)...)
		},
	}
	// Every fortress's forge group, keyed by fortress id (siegeforge.go).
	forgeGroups, err := ReadSiegeItemForgeGroups(textdataDir, items)
	if err != nil {
		return nil, fmt.Errorf("bootstrap: %w", err)
	}
	deps.SiegeItemForgeGroups = forgeGroups
	// The RefObj snapshot's inputs are all loaded above and never
	// mutated afterwards, so Build may memoize the filtered snapshot
	// instead of rebuilding the catalogues per entry (#1820).
	deps.refObjCache = &refObjSnapshotCache{}
	if paths.StarterKitEnabled {
		deps.StarterKit = ResolveStarterKit(items)
		deps.StarterRefills = ResolveStarterRefills(items)
		log.Infof("bootstrap: beta starter kit ON (%s): %d items, backfilled on entry and never spent; %d potion families refilled to a full stack on entry", EnvBetaStarterKit, len(deps.StarterKit), len(deps.StarterRefills))
	}
	// Object-list rows: the NPC and monster legs are env-gated here; the
	// server wiring APPENDS the division ground drops from the item
	// lane's registry (the Node order is NPC rows first, then ground
	// rows). Monster rows ride between the two - POLICY: no native pin on
	// the intra-list ordering of monster vs NPC vs ground rows exists yet.
	deps.ObjectListRows = func(divisionID string, character *Character, entry *LocalPlayerEntry) []Packet {
		// The field roster stands in the field world only; another world's
		// own NPCs reach the session through the tick's scope pass.
		var rows []Packet
		if simulation.RosterStandsIn(domain.CharacterWorldInstance(character)) {
			rows = npcSpawns.NpcObjectListRows(entry)
		}
		instances := monsterSpawns.MonsterObjectListInstances(monsters, divisionID, entry)
		RecordMonsterObjectList(monsters, divisionID, character, instances)
		// The bootstrap rows still sample the bare terrain here: the
		// tick's live poses read the plane surface (#1695), but this
		// seam sits behind the movement-agnostic deps contract, so
		// plane-wiring it is a separate, named decision (#1695
		// follow-up) - the adapter keeps today's reading byte-identical.
		ground := monster.GroundResolver(func(pose monster.Pose) (float64, bool) {
			return deps.SpawnTerrainHeight(pose.RegionID, pose.X, pose.Z)
		})
		return append(rows, MonsterObjectListRows(
			monsters,
			divisionID,
			instances,
			time.Now().UnixMilli(),
			ground,
		)...)
	}
	// The server wiring hands the SAME registry to the tick's mover leg
	// (simulation.MonsterMoverOps); nil when the gate is off.
	deps.MonsterState = monsters
	return deps, nil
}

/*
================
validateLoadedTextdata
================
*/
func validateLoadedTextdata(textdata *TextdataCatalogs) error {
	if textdata == nil || textdata.Items == nil || textdata.Levels == nil ||
		textdata.Skills == nil || textdata.MagicOptions == nil {
		return fmt.Errorf("bootstrap: loaded authoritative textdata catalogues are required")
	}
	return nil
}
