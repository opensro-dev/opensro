/*
===========================================================================

runtime.go - the action runtime: player commands across every gameplay lane

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/calendar"
	"sync"
	"sync/atomic"
	"time"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/exchange"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/stall"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/linkedpulse"
	"opensro.online/server/internal/game/namefilter"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/pk"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/social/chatfeed"
	"opensro.online/server/internal/game/social/chatlog"
	"opensro.online/server/internal/game/social/crest"
	"opensro.online/server/internal/game/social/guildwar"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/staff"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/optionalteleport"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/skillobject"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/transport"
)

/*
==================
Runtime

Runtime coordinates authoritative player actions across inventory, combat,
loot, NPC, quest, progression, and shared division state.

CONCURRENCY: action operations serialize per division, which preserves
ground-item and character transition order without making unrelated shards
wait for one another. The rare all-division TTL sweep owns the maintenance
barrier.
==================
*/
type Runtime struct {
	fleets       sync.Map // division -> *boatFleet, guarded by lockDivision
	BoatSurface  func(simulation.Spawn) (float64, bool)
	boatLaunches map[uint32]simulation.Spawn
	// NonlethalActors is confined to the isolated GM load-test runtime.
	NonlethalActors bool
	// ServerActorHit reports a player strike on a RuntimeOnly actor; fatal is
	// the combat authority's own verdict (the actor's AI keeps a copy of HP).
	ServerActorHit          func(division, victim, attacker string, damage int, fatal bool, nowMs int64)
	berserkActors           sync.Map         // derived expiry index; character store owns state
	spiritActors            sync.Map         // attached Devil's Spirit lapse index (spiritability.go)
	balloonActors           sync.Map         // worn balloon buff watch (ballooneffect.go)
	battleActors            sync.Map         // battle-state expiry index (battlestate.go)
	cosRefusalLog           sync.Map         // cosground.go: cosRefusalKey -> *cosRefusalWindow (refusal log rollup)
	cosRefusalTotals        sync.Map         // cosground.go: cause string -> *atomic.Uint64 (refusal metric)
	fellowMissingRows       sync.Map         // fellow_combat.go: skill codename -> struct{} (a missing milestone row is logged once)
	diagnosticRefusalTotals sync.Map         // register.go: DiagnosticRefusal reason -> *atomic.Uint64 (#4222)
	aggressionActors        sync.Map         // scheduled counters; character owns aggression entries
	caravanThiefMarks       sync.Map         // tradetiers.go (#2958): thief character id -> caravanThiefMark, session only
	caravanStarDueMs        int64            // tradetiers.go (#2958): next 5-star caravan roster push
	hwanRosterDueMs         int64            // hwan.go: next Blue Berserk level roster push
	hwanRosterSent          map[uint32]uint8 // hwan.go: the levels the last roster push named
	berserkLookDueMs        int64            // berserklook.go: next Berserk look roster push
	berserkLookSent         map[uint32]uint8 // berserklook.go: the players the last roster push named
	// instanceWorlds tracks the instanced layers opened on demand
	// (instance_world.go): the owning lease and deadline per layer.
	instanceWorlds sync.Map // instanceWorldKey -> *trackedInstanceWorld
	// tombFloor6Layers pairs each open Floor 5 layer with the Floor 6
	// layer its exits lead to (tomb_instance.go): a Floor 5 instance's
	// three exits all stand in the one Floor 6 instance its setup
	// created. Keyed like instanceWorlds, by the Floor 5 lease's id.
	tombFloor6Layers sync.Map // instanceWorldKey -> instance.Lease
	// questGates holds the quest instances' standing exit gates
	// (questgate.go).
	questGates questGateBook
	// templeReputation is the Egypt temple area-point book (#5994); nil
	// with SRO_PHARAOH_TEMPLE off (temple_reputation.go).
	templeReputation *pharaohtemple.Book
	// templeTriggers is the Forgotten World in-world trigger state per
	// layer (temple_trigger.go); empty with SRO_FORGOTTEN_WORLD_ENTRY off.
	templeTriggers templeTriggerBook
	// jobWeeks holds, per division, the last week JobWeekTick handed to the
	// store (jobrank.go).
	jobWeeks sync.Map
	// marketProceedsAt is the last MarketProceedsTick pass (market.go).
	marketProceedsAt atomic.Int64
	// gmSpeeds holds each GM's /SETSPEED percent (gmspeed.go), session only.
	gmSpeeds sync.Map
	// logoutBlocks holds the characters a GM's /BLOCKLOGOUT keeps in the
	// world (departure.go), until /ALLOWLOGOUT or a GameWorld restart.
	logoutBlocks sync.Map
	// GMSetSpeed admits /SETSPEED (port-only, SRO_GM_SETSPEED; off is native).
	GMSetSpeed bool
	// GMWeather admits /WEATHER (port-only, SRO_GM_WEATHER; off is native).
	GMWeather bool
	// CitySnow keeps the towns snowing (port-only, SRO_CITY_SNOW; off is
	// native; seasonal_sky.go).
	CitySnow bool
	// GMItemForge admits /FORGE (port-only, SRO_GM_ITEM_FORGE, issue #1980;
	// off is native: a retired client command the server does not honor).
	GMItemForge bool
	// forgeStamps holds each GM's /FORGE rate-limit window (forge.go).
	forgeStamps sync.Map
	// FlagWar is the Capture the Flag schedule (native; flagwar.go):
	// SRO_FLAGWAR_START_UTC and SRO_FLAGWAR_MIN_PLAYERS, wired from env.
	FlagWar                  FlagWarSettings
	FlagWarActors            FlagWarActorRegistry
	RemoveFlagWarPartyMember func(string, string)
	// FlagWarMatchStart is the Capture the Flag match owner's entry
	// point, installed by NewRuntime (flagwar_match.go).
	FlagWarMatchStart func(registrants []FlagWarRegistrant) []simulation.DivisionFrames
	flagWar           flagWarEvent
	// flagWarLive is the live Capture the Flag match book, keyed by
	// division (flagwar_match.go).
	flagWarLive flagWarMatches
	// Styria is the Styria Clash schedule (port-only, #3648):
	// SRO_STYRIA_CLASH_START_UTC and SRO_STYRIA_CLASH_MIN_PER_SIDE,
	// wired from env. Read live by styriaSettings().
	Styria StyriaSettings
	// styria is the Styria Clash engine state (registration and
	// match books), built by ConfigureStyria while SRO_STYRIA_CLASH
	// is on; nil is the feature off (styria.go).
	styria *styriaEvent
	// BattleArenaSlots are the Battle Arena's daily windows (port-only,
	// #3910): SRO_BATTLE_ARENA_SCHEDULE, wired from env; empty reads
	// battlearena.DefaultSlots (battleArenaSlots).
	BattleArenaSlots []battlearena.Slot
	// battleArena is the Battle Arena registration lane, built by
	// ConfigureBattleArena while SRO_BATTLE_ARENA is on; nil is the
	// feature off (battlearena.go).
	battleArena *battleArenaEvent
	// pvpDuel is the ranked duel queue (pvpduel.go; port-only, custom),
	// built by InstallPvpDuel while SRO_PVP_QUEUE is on; nil is off.
	pvpDuel *pvpDuelEvent
	// battleArenaMatcher takes a closed window's applications by bucket
	// (the match slice installs it; nil clears them, battleArenaClosed).
	battleArenaMatcher func(battlearena.Slot, map[int][]battlearena.Entry) []simulation.DivisionFrames
	// battleArenaFlip pins the matcher's coin in tests; nil flips a
	// fair coin (battleArenaCoin).
	battleArenaFlip func() bool
	// battleArenaTicketRoll pins the arena ticket roll's 0-100 draw in
	// tests; nil draws at random (battlearena_ticket.go).
	battleArenaTicketRoll func() int
	// TeamDeathTownRule sends a team death to the town rule (port-only,
	// SRO_TEAM_DEATH_REVIVE off; the zero value is native, teamdeath.go).
	TeamDeathTownRule bool
	// CaravanBanditCap caps the bandits per ambush (port-only,
	// SRO_CARAVAN_BANDIT_CAP; 0 is native, uncapped).
	CaravanBanditCap int
	// CaravanStarAmbush replaces an ambush's count with the fixed per-star
	// table (port-only, SRO_CARAVAN_STAR_AMBUSH; false is native).
	CaravanStarAmbush bool
	// CaravanAmbushOff suppresses the native caravan ambush spawn
	// (port-only, custom, SRO_CARAVAN_AMBUSH_OFF; false is native,
	// ambushoff.go).
	CaravanAmbushOff bool
	// TransportFollow has a dismounted trade transport follow its trader
	// instead of tethering it (port-only, SRO_TRANSPORT_FOLLOW; false is
	// native, transportfollow.go).
	TransportFollow bool
	// CastFinishesWalk lets a cast at range finish the caster's last
	// moment of ground walk instead of stopping it a round trip short of
	// where the client already stands (port-only, SRO_CAST_FINISHES_WALK;
	// false is native, basicattack_pursuit.go).
	CastFinishesWalk bool
	// EventCalls posts the town-registration events' chat calls and
	// lets their link join from anywhere (port-only, SRO_EVENT_CALLS;
	// false is native, eventcall.go).
	EventCalls bool
	// JobChangeCooldownOff lifts the Job War's 30-minute rejoin wait
	// (SRO_JOB_CHANGE_COOLDOWN=off, test worlds; jobwar_jobchange.go).
	JobChangeCooldownOff bool
	// TransportFollowTether keeps the 100 m tether on a following
	// transport (port-only, SRO_TRANSPORT_FOLLOW_TETHER; acts only with
	// TransportFollow on, transportfollow.go).
	TransportFollowTether bool
	// Port-only, custom: a separated trader may detour after a town revival.
	TransportReviveRecovery bool
	// JobGoodsTeleport lets a trader with a transport out use town gates,
	// return scrolls and the reverse return (port-only,
	// SRO_JOB_GOODS_TELEPORT; false is native, goodsteleport.go).
	JobGoodsTeleport bool
	// ThiefCartTownAreas, when set, also stops a thief's transport at the
	// walls of towns that run into battlefield regions (port-only,
	// SRO_THIEF_CART_TOWN_AREAS; nil is native, jobdress.go).
	ThiefCartTownAreas *townarea.Areas
	BerserkRoll        combat.Roll32767
	// Port-only, custom. Avoid the native Crown overflow only for Unique kills.
	CrownUniqueGain bool
	ComboResume     bool
	// WearRoll is the equipment wear roll's rand(); nil is the secure roll.
	WearRoll combat.Roll32767
	// RevivalRoll is the native teleport lookup's rand() for a fortress revival gate; nil is the
	// secure roll.
	RevivalRoll         combat.Roll32767
	RewardParties       func(division string) []RewardParty
	PartyMemberSet      func(division, name string, gid uint32) map[uint32]bool
	NextPartyLootMember func(division, name string) uint32
	// PartyListingHeld reports a posted party-matching listing (match lane);
	// nil reads as none.
	PartyListingHeld   func(division, name string) bool
	RewardActorPresent func(division, name string) bool
	// PresentNames lists the names bound to world-ready sessions in a division
	// (presentCharacters); nil reads the whole stored roster instead.
	PresentNames func(division string) []string
	// PetPolicies are the port-only pet rules (companion.PoliciesFromEnv);
	// the zero value is native.
	PetPolicies      companion.Policies
	returnGeneration atomic.Uint64
	// surpriseFatalCount counts strikes that killed under a plan that
	// could not kill: the roster gate's invariant made audible (#2030).
	surpriseFatalCount atomic.Uint64
	returnCasts        sync.Map // simulation.WorldKey -> pendingReturn; division lock owns changes
	// recallWindows holds the open Guild Recall Scroll summons
	// (guildrecall.go); the division lock owns changes.
	recallWindows sync.Map // guildRecallKey -> *guildRecallWindow
	// arrivalLane holds the due return arrivals the tick handed off
	// for the return lane to complete (returnscroll.go).
	arrivalLane         returnArrivalLane
	teleportArrivals    sync.Map // simulation.WorldKey -> struct{}: arrivals awaiting game-ready (teleportprotection.go)
	playerDisplacements sync.Map // simulation.WorldKey -> playerDisplacement; a struck player's hold
	jobDresses          sync.Map // simulation.WorldKey -> jobDress (jobdress.go)
	jobActivations      sync.Map // simulation.WorldKey -> int64 end ms (jobdress.go)
	// caravans are the registered trade caravans (caravan.go); caravanMu
	// serializes the registry and caravanTickMs is its last advance.
	caravanMu     sync.Mutex
	caravans      *caravan.Registry
	caravanTickMs int64
	// guildStorageUsers is each guild warehouse's single user
	// (npcguildstorage.go): guildStorageKey -> character name.
	guildStorageUsers sync.Map
	// storageSessions is each character's open warehouse (storage.go):
	// world key -> the NPC, the character's own gid for a ticket, or the
	// guild manager. Memory only, as native's pc+0x1D88 record is.
	storageSessions sync.Map
	criticals       criticalHistory
	// freeSpells marks each character whose next spell costs no MP
	// (socketpassives.go), by world key.
	freeSpells sync.Map
	// groundDrops is the per-tick ground pass's placed-drop cache
	// (ground_scope.go).
	groundDrops groundDropCache
	// groundScopeMarks is the ground pass's per-session settled marks
	// (ground_scope.go, #3101).
	groundScopeMu    sync.Mutex
	groundScopeMarks map[string]groundScopeMark
	// skillObjectScopeMarks is the skill-object pass's per-session
	// settled marks (skillobjects.go, #3101).
	skillObjectScopeMu    sync.Mutex
	skillObjectScopeMarks map[string]skillObjectScopeMark
	// summonFlowerReady holds the Magic POP flowers' in-memory reuse
	// deadlines by character and item reference (summonflower.go,
	// port-only, not native). Runtime-only and never persisted: an ended
	// delay is pruned on the next read or insert, so the map holds one
	// window's rows, not a process lifetime's.
	summonFlowerMu    sync.Mutex
	summonFlowerReady map[summonFlowerCooldownKey]int64
	// staticRefs is the published static reference set
	// (ground_references.go).
	staticRefs staticRefCache
	deps       Dependencies
	Ground     *grounditem.Registry
	Pending    *grounditem.PendingTracker
	Worlds     *simulation.WorldStore
	// Steps names TickHook's slow sub-steps (wired to the transport metrics).
	Steps simulation.StepTimer
	// PublicationHold receives publication-gate holds at or above the
	// slow threshold, labelled by their holder (wired to the transport
	// metrics, transport.RecordPublicationHold).
	PublicationHold func(label string, elapsed time.Duration)
	// CaravanHire answers the port-only caravan hire window's request
	// (OpCaravanHireRequest); nil when AI caravans are off.
	CaravanHire func(division string, c *enterworld.Character, payload []byte) []wire.Frame
	// AgentHirer names the player who paid for an AI agent's goods: the
	// hirer whose hire ran when a bag dropped at droppedAtMs, else the
	// current hirer. Only ("", true) verifies an autonomous trader.
	// Nil when AI caravans are off.
	AgentHirer func(division, agentName string, droppedAtMs int64) (string, bool)
	// AttendanceRequest answers the port-only attendance request
	// (wire.OpAttendanceCheckIn); nil when SRO_ATTENDANCE is off.
	AttendanceRequest AttendanceRequestFunc
	// UniqueHistoryRequest answers the port-only Unique History
	// request (wire.OpUniqueHistoryRequest); nil when
	// SRO_UNIQUE_HISTORY is off.
	UniqueHistoryRequest UniqueHistoryRequestFunc
	// DynamicRankingRequest answers the port-only Dynamic Ranking
	// request (wire.OpDynamicRankingRequest); nil when
	// SRO_DYNAMIC_RANKING is off.
	DynamicRankingRequest DynamicRankingRequestFunc
	// CaravanHireLabel names the caravan hire row an NPC offers this
	// character ("" for none); select sends it as OpCaravanHireNpc so the
	// client lists it first in the NPC's menu.
	CaravanHireLabel  func(division string, c *enterworld.Character, npcCodename string) string
	SkillObjects      skillobject.Registry
	CanPlaceQuestTrap func(*enterworld.Character, string) ([]wire.Frame, bool)
	CaptureQuestTrap  func(*enterworld.Character, string, string, func() bool) ([]wire.Frame, bool)

	// effects is the server-owned active character-effect collection behind
	// 0x72CD cancel-active-effect. It stays private so packet handlers cannot
	// invent group identity or client-cancelability; ApplyCharacterEffect is
	// the checked producer boundary.
	effects         *statuseffect.Registry
	periodicEffects linkedpulse.Registry

	// entrySpawnCache is the tick's shared spawn projection per owner
	// (activeeffect.go SpawnEntrySkills): entrySpawnMu owns the map and
	// the cached rows' remaining-time refresh. The entry bootstrap does
	// not use it; EntrySkills still builds a fresh projection per call.
	entrySpawnMu    sync.Mutex
	entrySpawnCache map[entrySpawnOwner]*entrySpawnProjection

	// tickSnaps shares one epoch-checked record copy per character
	// and copy kind across a tick hook's steps (tick_snapshots.go).
	tickSnaps tickSnapshots
	// keptCasts keeps EntryActionSpeed's cast copies across ticks,
	// under the consumed-input key (tick_snapshots.go, #4587).
	keptCasts keptCastCopies

	// partyAuras are open efr-kind-2 contexts. The tick owns joins.
	partyAuras  []partyAura
	partyAuraMu sync.Mutex

	// healsOverTime are the installed timed heals (skillhealtime.go).
	healsOverTime  []healOverTime
	healOverTimeMu sync.Mutex

	// walls are the actors' Force-wall slots (+0xC0C), keyed by wallKey.
	walls  map[string]*standingWall
	wallMu sync.Mutex

	// hawks are the casters' attacking-hawk records (+0xC10), keyed by
	// hawkKey (skillhawk.go).
	hawks  map[string]*summonedHawk
	hawkMu sync.Mutex

	// playerAbnormals owns each character's abnormal-state block.
	playerAbnormals playerAbnormalStore

	// cosAbnormals owns each summoned COS block (the character object on the pet).
	cosAbnormals cosAbnormalStore

	// cosWords owns each summoned COS's installed effect words
	// (coswords.go): runtime state only, keyed as the blocks are.
	cosWords cosWordStore

	// Selected is the 0x745A object-selection plane and the authority the
	// matching 0x74B3 release consumes (select.go / targetrelease.go).
	Selected *SelectionStore

	// NpcDialogs owns the ephemeral 0x3773 choice session bound to the current
	// selected NPC. Quest hooks are injected by the composition root; action
	// retains selection/liveness and wire ownership.
	NpcDialogs *NpcDialogStore
	NpcQuests  NpcQuestHooks

	// npcDialogRefusals counts refused 0x3773 choices per reason class
	// (npcdialog.go, #2293); a class's first refusal also logs at info.
	npcDialogRefusals npcDialogRefusalCounts

	// GMQuests are the quest runtime's GM tools (gmquest.go), injected by the
	// composition root like NpcQuests.
	GMQuests GMQuestHooks

	// bodyRestores holds the timed body-mode restores (spawnprotection.go).
	bodyRestores *BodyRestoreQueue

	// Monsters is the shared division-keyed population authority. It is nil
	// only when the composition root's explicit monster kill switch is on.
	Monsters *simulation.MonsterState
	// Port-only, not native: nil preserves every native admission/reward path.
	sookArena *sookArenaRuntime
	// roc runs the Roc worlds (roc.go); nil with SRO_ROC off.
	roc *rocRuntime
	// sanctums runs the temple sanctums' scheduled gates
	// (temple_sanctum.go); nil with SRO_PHARAOH_TEMPLE off.
	sanctums *sanctumRuntime
	// tombGate is the Sarin gate's schedule (tombgate.go); nil with the
	// shipped tomb off.
	tombGate *tombGateRuntime
	// macro opens the SRO Macro settings lane (macro.go); false, the
	// default, is native: SRO_AUTO_MACRO off.
	macro bool
	// muhanChanges is the Muhan change pairing by change NPC codename
	// (muhan_change.go). Port-only, not native: empty unless SRO_MUHAN is on.
	muhanChanges map[string]muhanChange

	// monsterScrollReady is the monster summon scrolls' shared gate,
	// the next usable millisecond by character name (monstersummonscroll.go).
	// Runtime-only, like the native per-user counter: a relog starts it
	// over.
	monsterScrollReady map[string]int64

	// ammoReloadSmallest is the client's smallest-stack reload choice by
	// character name (ammunitionpreference.go; port-only, not native).
	// Runtime-only and never stored: a relog redeclares it at entry.
	ammoReloadSmallest map[string]bool

	// NpcSpawn scopes the 0x745A liveness gate's NPC-gid domain to the
	// same env gates that put the roster on the wire (select.go); tests
	// override it directly.
	NpcSpawn enterworld.NpcSpawnConfig

	// NpcRoster is runtime-owned world policy. Each runtime receives an
	// independent copy so tests and future shard configuration cannot mutate
	// another runtime or bootstrap's object list.
	NpcRoster []simulation.NpcDef

	// worldNpcs are the static NPCs that stand only in one world
	// definition's layers (worldnpc.go), the runtime's own copy as for
	// NpcRoster: the Muhan pairing gives its change NPCs Talk in place.
	worldNpcs []simulation.WorldNpc
	portals   *portalCatalog
	// ReverseReturnParty enables the later-native v1.696 party destination.
	ReverseReturnParty bool
	// ReverseReturnLimits is the port-only battle check and reuse waits
	// of the reverse return (SRO_REVERSE_RETURN_LIMITS, reverselimits.go).
	ReverseReturnLimits bool
	reverseCounts       reverseCounts
	// reverseMapPoints is the reverse return scroll's map table, empty
	// unless SRO_REVERSE_RETURN_MAP is on (ConfigureReverseReturnMap).
	reverseMapPoints []enterworld.ReverseMapPoint
	// reverseMapLevels holds an imported table's points by public id, for their
	// level bands; nil for the inferred table.
	reverseMapLevels map[uint32]optionalteleport.Point
	// gatePulleys maps a gate pulley's RefObjID to its gate's event zone
	// (ConfigurePortals, fortress_gates.go).
	gatePulleys map[uint32]uint32
	// gateZones holds every event zone's id and type (eventzonedata
	// Param1), the doorway rule's data (gate_blocking.go).
	gateZones map[string]gateZone
	// structureUpgrades is the siege structure upgrade table by codename
	// (ConfigurePortals, fortress_upgrade.go).
	structureUpgrades structureUpgradeTable
	// siegeSummons is what each fortress's siege items may summon
	// (ConfigurePortals, siege_tablet.go).
	siegeSummons siegeSummonTable
	// Fortresses is the fortress occupation and war-mode authority
	// (ConfigurePortals installs it from siegefortress.txt).
	Fortresses *fortress.Authority
	// FortressRewardRows is the operator's war-end reward table by
	// fortress (ConfigureFortressRewards, fortress_reward.go), installed
	// only while SRO_FORTRESS_WAR_REWARD is on. Nil pays nothing.
	FortressRewardRows map[uint32][]FortressRewardRow
	// FortressWarHonor tallies each war's entrants and pays their
	// Activity Honor at its end (fortress_honor.go; port-only, custom,
	// wave 1), set with the reward table while SRO_FORTRESS_WAR_REWARD
	// is on. False tallies nothing.
	FortressWarHonor bool
	fortressHonor    fortressHonorTally
	// achievementQueue holds the achievement events noted off the tick
	// (achievement_queue.go).
	achievementQueue achievementQueue
	// fortressForges are the forge rows by fortress and item
	// (loadFortressForges, set by ConfigurePortals; fortress_production.go
	// prices orders).
	fortressForges fortressForgeTable
	// Unions is the guild union authority the fortress war asks for the
	// holder's allies (fortress_allies.go).
	Unions       *union.Authority
	GuildWars    *guildwar.Authority
	GuildWarKill func(division string, combat domain.GuildWarCombat, nowMs int64)
	// Guilds is the persisted guild topology the fortress official reads
	// (level, members, master).
	Guilds enterworld.GuildStore
	// FortressWindows reports the start of the war running now or next,
	// which the fortress official shows; the fortress-war lane owns the
	// schedule.
	FortressWindows func(nowMs int64) time.Time
	// FortressWarDates reads the previous and current/next war from that lane.
	FortressWarDates func(nowMs int64) (previous, next time.Time)
	// FortressDungeonAllowed reports the manager's dungeon flag from
	// that lane: whether the Cave of Discipline may be created or
	// entered outside the war's shadow (#5726 slice 2).
	FortressDungeonAllowed func(nowMs int64) bool
	// FortressList is the lane's subtype-0 fortress list for a guild,
	// re-sent to the owning guild when its war begins.
	FortressList func(guildID int64) []byte
	// WarGuilds is the lane's subtype-0x10 registry of a fortress's
	// defending side (siege.Lane.WarGuilds), sent with the list when a
	// war begins and at every capture: the set changes at both moments,
	// and a client holding the login set rates attackers as defenders.
	WarGuilds func(record fortress.Record) []byte
	// FortressIntroduces is the lane's subtype-0x13 holder About rows
	// (#3917), sent with the list at every world entry: the world-map
	// tooltip names a holder's text while it holds one (nil stays silent).
	FortressIntroduces func() []byte
	// fortressPhases are the fortress worlds' scheduled war phases.
	fortressPhasesMu sync.Mutex
	fortressPhases   []fortressPhase
	// structureDeaths are the fortress structures killed since the last
	// tick (fortress_capture.go).
	structureDeathsMu sync.Mutex
	structureDeaths   []structureDeath
	// questKillTurns are the party kill shares' rotations, per
	// (party, quest): the native DivideType-0 share (reward.go).
	questKillTurnsMu sync.Mutex
	questKillTurns   map[questKillTurnKey]questKillTurnEntry
	// FortressStore keeps the fortress structures' rows (fortress_persist.go).
	FortressStore     enterworld.FortressStore
	fortressPersistMu sync.Mutex
	fortressPersist   fortressPersistence
	// fortressRoster times the structure rosters (fortress_roster.go).
	fortressRosterMu sync.Mutex
	fortressRoster   fortressRosterClock
	// fortressCamps owns which guild placed each standing camp
	// (siege_manual.go).
	fortressCamps fortressCampLedger
	// fortressBarricades owns which guild built each standing barricade
	// (fortress_construction.go, siege_manual.go): the owner a
	// demolition compares (fortress_dismantle.go).
	fortressBarricades fortressCampLedger
	// fortressStoneDamage owns each fort stone's damage per guild, credited
	// at hit time (fortress_stone_damage.go).
	fortressStoneDamage fortressStoneDamage
	// FortressQuests pays the v1.188 siege quests (fortress_quests.go;
	// port-only, SRO_FORTRESS_QUESTS). False counts nothing.
	FortressQuests bool
	siegeQuests    siegeQuestLedger
	// siegeObjects is the stored-row registry of the summoned siege
	// objects standing in the world (fortress_siege_objects.go): which
	// stored row each live gid answers to. Guarded by fortressPersistMu,
	// with the structures' saved rows it is written beside.
	siegeObjects map[siegeObjectKey]domain.FortressSiegeObjectRecord

	// GachaCatalog is the strict gachaitemset/gachanpcmap authority: the
	// v1.150 tables, or the v1.696 ones under EnvMagicPopV1696. The
	// composition root installs it before Register admits 0x7338/0x7053.
	GachaCatalog *gacha.Catalog
	// SkinChangeRules runs the skin change scroll's wave 1 rules
	// (SRO_SKIN_CHANGE_RULES, port-only, custom; skinchange_rules.go).
	SkinChangeRules bool
	// GachaPoolV2 says the catalog carries the port-only prize pool
	// (EnvGachaPoolV2); rolls are logged so the pool's supply is visible.
	GachaPoolV2 bool
	// earnRules holds the wave 1 "Earn, Don't Buy" switches and their
	// state (runtime_earn.go); its fields are promoted.
	earnRules
	// GachaLevelCap is the server level cap the v1.696 rows' column 16 is
	// gated by (gacha.go).
	GachaLevelCap int64
	Alchemy       *alchemy.Catalog
	AlchemyRoll   alchemy.Roll
	compoundMu    sync.Mutex
	compoundJobs  map[compoundKey]compoundJob
	// compoundKeys is the advance pass's key scratch
	// (alchemybatch.go): refilled under compoundMu on every tick step
	// and consumed in line by the same pass, so a steady tick grows
	// nothing. The tick step list is the only caller and nothing
	// retains it (#2033).
	compoundKeys  []compoundKey
	Commerce      *commerce.Catalog
	mallCatalog   *commerce.MallCatalog
	mallAuthority domain.MallAuthority
	// storageAuthority owns the account warehouse (storage.go).
	storageAuthority domain.StorageAuthority
	petMu            sync.Mutex
	// caravanStacks caches serverActorDesiredStacks per AI Trader (by
	// lowercase name): the probe walks up to 140 rows through caravanTier.
	caravanStacksMu sync.Mutex
	caravanStacks   map[string]caravanStacksMemo
	// caravanHadTransport: the AI Trader had a transport this life (a
	// missing one then means it was killed, not never summoned).
	caravanHadTransport map[string]bool
	// petDiag throttles the attack pet fight log (petdiagnostics.go).
	petDiag petDiagnostics
	// petRecovery counts the pets resolved for want of a way (petrecovery.go).
	petRecovery petRecoveryCounters
	// placements counts non-walk placements inside a closed object
	// (placementguard.go).
	placements  placementGuard
	petSessions map[petOwnerKey]*petSession
	// petSessionKeys is advancePets' sorted gid-bearing session
	// list, cached under petMu and rebuilt only when a membership
	// writer drops it (orderedPetSessionKeys, petai.go) (#2033).
	petSessionKeys []petOwnerKey
	// petSessionEntries is the same walk with the session pointer
	// each key held at build time, so the sweep reads no map per
	// pet (orderedPetSessions, petai.go) (#3126). It is rebuilt
	// and dropped together with petSessionKeys, never on its own.
	petSessionEntries []petSessionEntry
	// mercenaryKeys is the cooldown pass's owner-key scratch
	// (mercenary_clock.go): refilled under petMu on every pass and
	// consumed in line by the same pass, so a steady tick grows
	// nothing. The tick step list is serial and nothing retains it.
	mercenaryKeys []petOwnerKey
	// cosOwners is the pet gid to owner index (cosownerindex.go):
	// whose pet a gid is, without walking the division's characters.
	cosOwners  cosOwnerIndex
	petShields petShieldStore
	wolfHowls  wolfHowlStore
	tailwinds  tailwindStore

	// Admission precedes game-ready/pet binding; teardown follows this owner.
	characterAdmissions sync.Map // simulation.WorldKey -> populationAdmission
	// walkInZones is the walk-in zone each admitted player stood in at the
	// last tick (walkin.go): only entering one teleports.
	walkInZones      sync.Map // simulation.WorldKey -> zone codename
	recoveryMu       sync.Mutex
	recoverySessions map[recoveryKey]*recoverySession
	// recoveryKeys is the natural-recovery pass's due-key scratch
	// (naturalrecovery.go): refilled under recoveryMu on every tick
	// step and consumed in line by the same pass, so a steady tick
	// grows nothing. Tick goroutine only (#2033).
	recoveryKeys []recoveryKey
	// recoveryWrites is the recovery pulse's modifier-write scratch
	// (naturalrecovery.go): refilled and consumed inside one deferred
	// character update, and the stats memo clones what it keeps, so a
	// steady pulse grows nothing. Tick goroutine only (#2033).
	recoveryWrites  []paramkeeper.Write
	petSkillWindows petSkillWindowIndex
	paramJobOwners  petSkillWindowIndex
	// premiumSpend is the online premium clocks' uncommitted spend
	// (premiumclock.go).
	premiumSpend premiumSpendLedger
	// pkOwners are the players whose PK record runs a clock (pkrecord.go).
	pkOwners petSkillWindowIndex
	// pulseAreas are the owners of live pulse areas (skillpulsearea.go).
	pulseAreas            pulseAreaClock
	commerceReferenceSeed []wire.Frame
	// structurePulses are the next pulse times of the standing fortress
	// towers and stones, by division and structure
	// (fortress_structure_pulse.go). Tick-owned.
	structurePulses map[string]map[uint32]int64
	// enragedDebuffs are the next area casts of the Enraged uniques in
	// combat (enraged_debuff.go). Tick-owned.
	enragedDebuffs map[enragedDebuffKey]int64
	// structureAuras are the standing holds of the fortress structures'
	// holder-side auras, by division and structure
	// (fortress_structure_aura.go). Tick-owned.
	structureAuras map[string]map[uint32]*structureAuraHold
	// auraRows is the list auraStructures fills. Tick-owned.
	auraRows []monster.Instance

	// UnlimitedItems names the item codenames whose use is never spent (the
	// operator's beta starter kit, SRO_BETA_STARTER_KIT). Set once at wiring.
	UnlimitedItems map[string]bool

	// combatCopy, when set, replaces the combat roots' narrow copy
	// (characterSnapshotCombat); only the combat-copy differential test
	// sets it, to the full copy. Nil is the narrow copy.
	combatCopy func(divisionID string, character *enterworld.Character) *enterworld.Character
	// companionCopy, when set, replaces the pet pass's narrow copy
	// (characterSnapshotCompanionAdmitted); only the pet-copy
	// differential test sets it, to the full copy. Nil is the narrow
	// copy.
	companionCopy func(divisionID string, character *enterworld.Character) *enterworld.Character
	// elementalFacts holds each pet owner's armed elemental-walk facts
	// (petwolf.go, #2030), keyed by division and lower-cased owner name.
	// advancePetInDivision arms one entry per owner tick and clears it
	// after the wolf lane; elementalFactsMu owns the map and the
	// recycle list - an entry itself is read and written under its
	// division's lane. elementalFactsFree holds cleared captures for
	// the next arm to reset and reuse (takeElementalFacts).
	elementalFactsMu   sync.Mutex
	elementalFacts     map[petOwnerKey]*elementalWalkFacts
	elementalFactsFree []*elementalWalkFacts
	// castCopy, when set, replaces the press/release cast copy
	// (characterSnapshotCast); only the cast-copy differential tests
	// set it, to the full or the combat copy. Nil is the cast copy.
	castCopy func(divisionID string, character *enterworld.Character) *enterworld.Character
	// MoveCOS delegates mounted movement to the sole movement/collision owner.
	MoveCOS func(string, *enterworld.Character, uint32, []byte) []wire.Frame
	// PostMove hands the movement owner a 0x7738 body as the session's
	// own request, after the request that posted it is answered: the
	// server walking a character the way their client would (the Battle
	// Arena flag's approach, battlearena_flag.go). Nil posts nothing.
	PostMove func(*transport.Session, []byte)
	// MoveCOSPublished orders native mounted movement acknowledgement with
	// its terminal collision event under the movement owner's operation lock.
	MoveCOSPublished func(string, *enterworld.Character, wire.CosCommand, func([]wire.Frame))
	// SteerCOS and StopCOS delegate the vehicle's 0x769E steer (tag 0x04)
	// and direction stop (tag 0x03) to the same owner. They return the
	// acting session's frames and the observers' frames.
	SteerCOS func(string, *enterworld.Character, uint32, uint16) ([]wire.Frame, []wire.Frame)
	StopCOS  func(string, *enterworld.Character, uint32, uint16) ([]wire.Frame, []wire.Frame)

	// GachaRoll returns a uniform value in [0,10000). Tests replace it;
	// production uses crypto/rand so concurrent rolls share no mutable PRNG.
	GachaRoll func() (uint32, error)
	// NoteGachaInDoor attaches card history to the current inventory commit.
	ReserveGachaDropInDoor func() uint64
	NoteGachaInDoor        func(*domain.Character, domain.GachaEvent) uint64
	// NoteAlchemyInDoor records an attempt in the current inventory commit.
	NoteAlchemyInDoor func(*domain.Character, domain.AlchemyAttempt)

	// CombatRoll is the rand() domain of the reference server's damage
	// formulas. Formula tests inject exact sequences; production uses an
	// independent cryptographic draw.
	CombatRoll combat.Roll32767

	// CompanionRoll supplies the shared native spawn-position sampler without
	// consuming a combat or loot test sequence during actor admission.
	CompanionRoll           combat.Roll32767
	SpawnRegionAvailable    func(uint16) bool
	ConstrainCompanionSpawn func(simulation.Spawn, simulation.Spawn) simulation.Spawn
	CompanionSurfaceHeight  func(uint16, float64, float64, float64) (float64, bool)

	// DropRoll is independent from combat formula randomness. Reference-drop
	// generation and the post-generation player/level admission gate consume
	// this native rand() domain in order.
	DropRoll combat.Roll32767

	// CaravanRoll is the caravan owner's rand() domain: spawn timers and
	// every bandit draw, in native order.
	CaravanRoll combat.Roll32767

	// DropPassRate multiplies every drop a kill makes: its unique prepass,
	// its assigned rewards, its ordinary passes (gold, equipment and
	// consumable rolls) and the capacity bounding them. 0 or 1 is native;
	// the closed-beta growth switch raises it (port-only, not native).
	DropPassRate int

	// DropCap bounds the ordinary items one kill leaves once DropPassRate has
	// grown its capacity: a uniform random subset survives. Gold heaps and a
	// unique's own first round (prepass plus its native assigned round) are
	// never cut. 0 leaves every planned item (port-only, not native; the
	// closed-beta growth switch sets it).
	DropCap int

	// DropMix gives named item families their own beta drop rate in place
	// of DropPassRate; nil runs every family at DropPassRate (port-only,
	// not native; progression/dropmix.go).
	DropMix progression.DropMix

	// GoldRate multiplies every monster gold heap after the native rarity
	// multipliers. 0 or 1 is native; the closed-beta growth switch raises it.
	GoldRate int

	// RareRate multiplies the chance that an equipment drop is rare (SoX).
	// 0 or 1 is native; the closed-beta growth switch raises it.
	RareRate int

	// SealRates multiplies each rare seal's chance by degree and seal on top
	// of RareRate (port-only, not native, beta balance; owner 2026-10-13).
	// The zero value is off.
	SealRates progression.SealRates

	// SunRate widens the degree-9 Sun class of the rare table (port-only,
	// not native, beta balance; owner 2026-10-20). The zero value is off.
	SunRate progression.SunRate

	// SealPity is the seal luck-debt rule (sealpity.go; port-only, not
	// native; owner 2026-10-27, #1690). The zero value is off: no
	// counters, no forced drops, native loot.
	SealPity progression.SealPity

	// SunCurveFix widens the degree-8 Sun class of the rare table to the
	// degree-9 class's effective width (port-only, not native; owner
	// 2026-12-01). The zero value is off.
	SunCurveFix bool
	// FieldSunKills is the kills one degree-10 Sun of an ordinary monster
	// takes (fieldsun.go); 0, the native rule, drops none.
	FieldSunKills uint32

	// ElixirDrops keeps every elixir out of monster drops (port-only, not
	// native, beta balance; owner 2026-10-13). The zero value is native.
	ElixirDrops progression.ElixirDrops

	// MaterialDrops keeps every alchemy material out of monster drops
	// (port-only, not native, beta balance; owner 2026-10-14). The zero
	// value is native.
	MaterialDrops progression.MaterialDrops

	// AboveDegree9Drops keeps every item above degree 9 out of monster
	// drops while the area polls run (port-only, not native; owner
	// 2026-11-16). The zero value drops every degree.
	AboveDegree9Drops progression.AboveDegree9Drops

	// FastDenReturn halves the Bandit Den scroll's countdown (denreturn.go;
	// port-only, not native; owner 2026-10-14). False is native.
	FastDenReturn bool

	// DenNoTransportSummon refuses a transport during the Bandit Den
	// countdown (denreturn.go; port-only, not native). False is native.
	DenNoTransportSummon bool

	// UniqueDamageRank shows a unique's damage ranking to everyone who
	// damaged it (uniquedamagerank.go; port-only, not native). False, the
	// default, is native.
	UniqueDamageRank bool

	// Announce selects the port-only shard notices (announce.go); the zero
	// value is native: none.
	Announce  Announcements
	announcer announcer
	// eventCalls holds the event calls' registration cooldowns
	// (eventcall.go), guarded by announcer.mu.
	eventCalls eventCallState

	// NameChangeScroll enables the port-only name-change scroll (#1689,
	// SRO_NAME_CHANGE_SCROLL; namechange.go). The zero value is native:
	// the donor item keeps its unsupported-use answer and the mall lists
	// nothing extra.
	NameChangeScroll bool

	// BerserkLooks lets the v1.696 Berserk look scrolls be used (port-only,
	// SRO_BERSERK_LOOKS; berserklook.go). Off, they keep their unsupported-use
	// answer.
	BerserkLooks bool

	// MallEarnedTradable is the mall purchase rule (#4133,
	// SRO_EARNED_SILK_TRADABLE; itemmall.go): a purchase paid wholly
	// from earned silk delivers a tradable item. The zero value is
	// native: every mall purchase is account-bound, whatever paid.
	// Composition assigns EarnedSilkTradableFromEnv, whose shipped
	// default is on.
	MallEarnedTradable bool

	// MallP2WScrollsOff keeps the pay-to-win scrolls out of the mall
	// (SRO_MALL_P2W_SCROLLS_OFF, port-only, not native, owner
	// 2026-11-28; commerce/mallp2wscrolls.go). The zero value is the
	// shipped mall. Composition sets it before ConfigureMall.
	MallP2WScrollsOff bool
	// MallPowerItemsOff keeps the audit's power and growth goods out of
	// the mall (SRO_MALL_POWER_ITEMS_OFF, port-only, custom, wave 1;
	// commerce/mallpoweritems.go). The zero value is the shipped mall.
	MallPowerItemsOff bool
	// BalloonBuffOff wears the mall balloons bare (SRO_BALLOON_BUFF_OFF,
	// port-only, custom, wave 1; ballooneffect.go).
	BalloonBuffOff bool

	// EquipSwitch enables each port-only equipment switch scroll by kind
	// (SRO_WEAPON_SWITCH_SCROLL, SRO_ARMOR_SWITCH_SCROLL,
	// SRO_ACCESSORY_SWITCH_SCROLL; commerce/equipswitch.go). A missing
	// kind, and the nil zero value, is native: the donor item keeps its
	// unsupported-use answer.
	EquipSwitch map[commerce.EquipSwitchKind]bool

	// SealDrops counts sealed drops for the weekly board (sealboard.go;
	// port-only, not native). Nil, the default, counts nothing; the
	// composition root installs the counter only when EnvSealBoard is on.
	SealDrops SealDropSink

	// JobHonor scores job honor (jobhonor.go; port-only, not native,
	// #3530). Nil, the default, scores nothing; the composition root
	// installs platform/jobhonor only when EnvJobHonor is on.
	JobHonor     JobHonorSink
	jobHonorRuns honorRuns
	// JobHonorRoll is the honor ambush's own roll domain (jobhonor.go).
	// Nil is the secure roll; never the caravan's domain, whose draws
	// are the native bandits' and fall where they fall natively.
	JobHonorRoll combat.Roll32767

	// JobWar is the Job War event's hooks (jobwar.go; port-only, not
	// native, SRO_JOB_WAR). Nil, the default, is the event off: every
	// seam is a no-op and native behaviour is byte-identical. The
	// composition root installs the event's hooks only when it is on.
	JobWar JobWarHooks

	// SunDrops counts Sun drops for the #2538 measurement cycle
	// (sundrops.go; port-only, not native, count-only). Nil, the
	// default, counts nothing; the composition root installs the
	// counter only when EnvSunDropCount is on.
	SunDrops SunDropSink

	// ThiefPartyBonus raises a party's monster EXP and gold for each thief
	// in it (thiefparty.go; port-only, not native). False is native.
	ThiefPartyBonus bool

	// TradeJobBonus pays a trader and its party's hunters more gold for
	// travelling together (tradejobbonus.go; port-only, not native).
	TradeJobBonus bool

	// ShopOnly keeps degree-9 alchemy goods out of every drop (port-only,
	// not native, beta balance; owner 2026-10-13). The zero value is off.
	// MostWanted turns on the job-kill streak, its bonuses and bounty
	// (mostwanted.go; port-only, not native). False is native.
	MostWanted bool
	// MostWantedTest is the rule's temporary test pacing (port-only,
	// SRO_MOST_WANTED_TEST; false is the ordinary rule, mostwantedtest.go).
	MostWantedTest bool
	// MostWantedTestStreakStep is what a counted kill adds under the test
	// pacing (MostWantedTestStreakStepFromEnv); set with MostWantedTest.
	MostWantedTestStreakStep int64
	mostWantedPairs          mostWantedPairs
	// mostWantedHolders tracks the live streak holders the tick sweep
	// owes an entry state frame or a lapse (mostwantedstate.go).
	mostWantedHolders mostWantedHolderIndex
	// MostWantedBountyTransfer pays the bounty from the victim's gold, not
	// new gold (mostwanted.go; port-only, not native). False mints it.
	MostWantedBountyTransfer bool
	// MostWantedStreakNotice tells the killer its progress after every
	// counted kill (mostwantednotice.go; port-only, not native). False is
	// the current rule: nothing until a level.
	MostWantedStreakNotice bool
	// MostWantedCOSKills counts a job kill delivered on a companion for
	// Most Wanted like a player kill (mostwanted.go; port-only, not
	// native). False is native.
	MostWantedCOSKills bool
	// JobSuitTiers grants a worn job suit a bonus tiered by the wearer's
	// job level (jobsuitbuff.go; port-only, not native). False is native.
	JobSuitTiers bool
	// JobDressTownSpawn reloads a finished dress at the nearest town's
	// spawn instead of in place (jobdresstown.go; port-only, not native).
	// False is native.
	JobDressTownSpawn bool

	// TraderCargoDrop keeps a loaded transport's goods in the world when
	// its trader dies riding or disconnects in the field
	// (tradercargodrop.go; port-only, not native). False is native.
	TraderCargoDrop bool
	// TradeTiers rates caravans by cargo gold and raises Jangan route profit
	// (tradetiers.go; port-only, not native). False is native.
	TradeTiers bool
	// TradeTaxProfitOnly takes the fortress tax on trade goods from the
	// profit (tradetax.go; port-only, not native). False is native.
	TradeTaxProfitOnly bool
	// TradeDelivery pays the optional account delivery bonus.
	TradeDelivery bool
	// CaravanTransportStepDown stops a moving trade transport on dismount (port-only, not native).
	CaravanTransportStepDown bool
	// FellowRiding admits Fellow kinds (COS_PET2_*) to the shared ride
	// transition (fellowriding.go; later-native v1.696, #4796). False is
	// the v1.150 baseline: a Fellow is a growth pet nobody rides.
	FellowRiding bool
	// FellowEvolution (SRO_FELLOW_EVOLUTION; port-only, later-native
	// v1.696, #4797) lets the evolution potion turn a dismissed growth
	// pet's scroll into a Fellow's (fellow_evolution.go).
	FellowEvolution bool
	// FellowLoadout (SRO_FELLOW_LOADOUT; port-only, later-native v1.696,
	// #4797) runs a Fellow's equipment, readied skills, level milestones
	// and stored skill EXP (fellow_loadout.go, fellow_gear.go,
	// fellow_combat.go). Off, a Fellow fights as v1.150's attack pet.
	FellowLoadout bool
	// AlexandriaHideD11Goods keeps degree-11 goods out of Alexandria's
	// own shops (commerce/alexandriashops.go; port-only, not native).
	// False is native: the original game sold them there (#2842).
	AlexandriaHideD11Goods bool
	// RaisedGoldCaps admits a 10,000,000,000 stall price and a 1,000,000,000
	// warehouse gold deposit (goldcaps.go; port-only, not native). False is
	// native: 1,000,000,000 and 100,000,000, with the native u32 offer wire.
	RaisedGoldCaps bool
	// StorageGoldDepositLimit is the shard's chosen warehouse deposit cap
	// (goldcaps.go; port-only, not native). Zero keeps the switch's two
	// values: 1,000,000,000 with RaisedGoldCaps, else the native 100,000,000.
	StorageGoldDepositLimit uint64
	// WideTradeGold admits exchange-window gold above 4,294,967,295 in the
	// port's wide gold move (goldcaps.go; port-only, not native, #4264).
	// False is native: one trade table holds at most the u32 range.
	WideTradeGold bool
	// TeleportGrace makes a teleport arrival untouchable for the revival's
	// grace (teleportprotection.go; port-only, not native). False is native.
	TeleportGrace bool
	// PremiumUpgrade lets a premium ticket replace the running one unless
	// it is the weaker grade (premiumGradeBelow; port-only, not native).
	// False is native: 0x1894 while one runs.
	PremiumUpgrade bool
	// KillStats counts kills and EXP per online hour by level band
	// (killstats.go; port-only, not native). False counts nothing.
	KillStats bool
	// KillStatsFlush receives the drained rollup (the economy history
	// in the cmd wiring); nil keeps the rows in memory.
	KillStatsFlush func(rows []KillStatRow) error
	// OnlineSessions reads the session views of the characters entered
	// in the world at the accrual instant (killstats.go, #2479): online
	// time counts them, never the division roster of everyone who
	// exists. Installed by the cmd wiring; nil accrues nobody.
	OnlineSessions func() []simulation.SessionView
	killStats      killStatTracker
	// SealPityStatsFlush receives the drained pity rollup (the economy
	// history in the cmd wiring); nil keeps the rows in memory.
	SealPityStatsFlush func(rows []SealPityStatRow) error
	sealPityStats      sealPityStatTracker
	// tradeOrigins is each trade good's home town, from the shops.
	tradeOrigins map[uint32]tradeTown

	ShopOnly progression.ShopOnlyDegree9
	// SunEventOnly keeps degree-9 Seal of Sun gear out of drops and NPC
	// shops (port-only, not native; action/sunevent.go).
	SunEventOnly progression.SunEventOnly
	// Halloween is the rebuilt Halloween Day event (port-only, not
	// native in this client build; progression/halloween.go). The zero
	// value is off: no box drops, no So-ok exchange, no cleanup.
	Halloween progression.HalloweenEvent
	// halloweenWavesAsked is the last instant advanceHalloweenWaves asked
	// the timetable about; the tick goroutine alone touches it.
	halloweenWavesAsked time.Time
	// halloweenGroups and christmasGroups are the window states
	// advanceEventGroups last saw (event_groups.go); tick goroutine only.
	halloweenGroups, christmasGroups eventGroupWatch
	// christmasSnow is the snowfall state of the Christmas native group
	// (event group 1) advanceEventGroups last saw; tick goroutine only.
	christmasSnow eventGroupWatch
	// winterMissions is the winter event's Server Missions
	// (winter_missions.go).
	winterMissions winterMissionsState
	// WinterMissionStore keeps the missions' rows across a restart; nil
	// keeps them for the process's life.
	WinterMissionStore WinterMissionStore
	// WinterMissionGoals are the port-only fixed test goals
	// (SRO_WINTER_MISSION_GOALS); nil is native.
	WinterMissionGoals progression.WinterMissionGoals
	// WinterBalance is the winter summons' small-shard balance
	// (SRO_WINTER_SUMMON_BALANCE, port-only; progression/winter_balance.go).
	// The zero value is off: the v1.188 rows as the port runs them.
	WinterBalance progression.WinterSummonBalance
	// weather is the climate cycle and its pending deliveries
	// (weather.go); a nil cycle is SRO_WEATHER off.
	weather weatherState
	// Christmas is the Christmas event (port-only, not native in this
	// client build; progression/christmas.go): its event snow and the
	// towns' decoration. The zero value is off.
	Christmas progression.ChristmasEvent
	// SoOkChristmas is So-Ok's Christmas Gift, the December 2006 event
	// (port-only, not native; progression/sook_christmas.go). It shares
	// the Christmas switch and window, in its own mode, so it never runs
	// beside Christmas. The zero value is off.
	SoOkChristmas progression.SoOkChristmas
	// sookChristmasGroups and sookChristmasSnow are its window and
	// snowfall states advanceEventGroups last saw; tick goroutine only.
	sookChristmasGroups, sookChristmasSnow eventGroupWatch
	// ChristmasDecoration is the towns' Christmas decoration and carols
	// alone (port-only, not native; progression/christmas_decoration.go),
	// on the Christmas switch in its own mode. The zero value is off.
	ChristmasDecoration progression.ChristmasDecoration
	// christmasDecorationGroups is its window state advanceEventGroups
	// last saw; tick goroutine only.
	christmasDecorationGroups eventGroupWatch
	// pandora is the open Pandora's Boxes (pandorabox.go; port-only).
	pandora pandoraBoxes
	// HalloweenHelmetSeal seals the event helmets at the transfer doors
	// (port-only, not native; progression/halloween.go). The zero value
	// is off: the helmets move like any item.
	HalloweenHelmetSeal progression.HalloweenHelmetSeal
	// UniqueRules: the unique reward switches (progression/uniquerules.go; port-only, not native). Zero is native.
	UniqueRules progression.UniqueRules
	// LevelCap is the shard's SRO_LEVEL_CAP (90, 100 or 110) as read by
	// progression.LevelCapFromEnv. With SRO_UNIQUE_MAX_LEVEL_LOOT on, it
	// decides the degree a unique's equipment rolls at (monsterloot.go,
	// uniqueDropTableLevel). The zero value is the native 90.
	LevelCap int64
	// UniqueCapDropLevel resolves the installed catalogue's level-cap drop
	// level (loot.UniqueCapDropLevel). nil means that function. Production
	// never sets it; a test injects a stub when the process carries no
	// cap-110 class row, so no package state is swapped.
	UniqueCapDropLevel func(levelCap uint8) uint8

	// PetExpPace is the closed-beta growth multiplier for an attack pet's
	// EXP gain, read at min(owner, pet) level (progression GrowthRates.ExpPace,
	// petgrowth.go). Nil is native; the growth switch sets it (port-only).
	PetExpPace func(ownerLevel int64) float64
	// Port-only Hunter wolf pilot; off preserves native companion behavior.
	AttackPetExpansion bool
	JobPetExpansion    bool
	// NasrunSocket opens the Devil's Spirit's fifth avatar socket
	// (SRO_NASRUN; game/nasrun; port-only, not native). False is native.
	NasrunSocket bool
	// JobGear lets hunters and thieves wear their gear and counts its
	// stats (SRO_JOB_EQUIPMENT, jobgeartransfer.go, combat/jobgear.go; port-only, later-native). False is native.
	JobGear bool
	// jobStones are the Shining Stones their job honor owes them (jobstones.go).
	jobStones jobStones
	// NasrunUniqueRewards enables the unique-kill rewards: the Activity
	// Honor source (SRO_ACTIVITY_HONOR too since the #5860 fold), the
	// lucky drops and mall withholding (SRO_NASRUN &&
	// SRO_NASRUN_UNIQUE_DROPS; port-only, not native). False pays no
	// rewards and leaves the system's mall goods available.
	NasrunUniqueRewards bool
	// MagicCube admits deposit/withdraw and the non-empty sell /
	// consignment refusals (SRO_MAGIC_CUBE; game/magiccube; port-only,
	// not native, #3906). False is native: no Magic Cube ops.
	MagicCube bool
	// TombBoxes is SRO_TOMB_TREASURE_BOXES (tombbox.go, #4810): the
	// Ch'in Tomb boxes open and tomb monsters drop their keys.
	TombBoxes bool
	// GearExchange is SRO_GEAR_EXCHANGE (gearexchange.go; port-only,
	// custom): protector traders swap clothing and jewelry for gold at
	// GearExchangePricing. GearExchangeHoldings reads the newest gold
	// snapshot, false until one is taken: the traders offer nothing till
	// then. Nil (snapshots off) prices at the base. False is native.
	GearExchange         bool
	GearExchangePricing  gearexchange.Pricing
	GearExchangeHoldings func() (gearexchange.Holdings, bool)
	// PetInventoryPages raises grab pet and transport bags to their
	// configured pages, each kind on its own (companion inventorypages.go;
	// port-only, not native; owner 2026-11-07). Zero is native.
	PetInventoryPages companion.PetInventoryPages
	// Port-only: DB chance per ordinary equipment drop or eligible Unique bonus seal.
	PetGearDropFactor float64
	PetGearAffixes    []companion.AffixDef

	// PartyShareFloor raises every party member's EXP share to at least an
	// even split (partyRewardFactors). Off is native; the closed-beta growth
	// switch turns it on.
	PartyShareFloor bool

	// Now abstracts the clock for deterministic tests.
	Now func() time.Time
	// SetWorldHour moves the process world clock (/SETTIME); tests inject
	// it so the shared calendar stays put.
	SetWorldHour func(hour uint8) calendar.Value
	departureMu  sync.Mutex
	departures   map[uint64]pendingDeparture

	// UpdateQuestInventory is the quest lane's collect-objective updater. It
	// runs inside the item authority transaction so inventory and derived
	// quest progress cannot tear across a crash.
	UpdateQuestInventory func(character *enterworld.Character) ([]wire.Frame, bool)
	// ReinforceObserver sees each successful reinforcement inside its
	// door (alchemy_observer.go). Port-only, custom: set only while
	// SRO_SERVER_MISSIONS is on; nil is native.
	ReinforceObserver ReinforceObserver
	// ReinforceEvent is the division's reward-event reinforcement bonus
	// (alchemy_event.go; Blacksmith's Blessing). Port-only, custom: set
	// only while SRO_SERVER_MISSIONS is on; nil is native.
	ReinforceEvent ReinforceEvent
	// KillExpEvent is the division's reward-event EXP and SP bonus on
	// monster kills (alchemy_event.go; Blacksmith's Blessing). Port-only,
	// custom: set only while SRO_SERVER_MISSIONS is on; nil is native.
	KillExpEvent KillExpEvent
	// TradeDeliveryObserver sees each goods load and intercity trader
	// sale inside its settlement door (tradedelivery_observer.go).
	// Port-only, custom: set only while SRO_SERVER_MISSIONS is on; nil is
	// native.
	TradeDeliveryObserver TradeDeliveryObserver
	// UpdateQuestJobWar completes the Job War daily (quest JobWarUpdater)
	// inside PayJobWar's door once a payout is credited; nil is no quest
	// runtime. Port-only, custom.
	UpdateQuestJobWar func(character *enterworld.Character) ([]wire.Frame, bool)
	// UpdateQuestPvpMatch counts one completed PvP Queue match for the
	// character's pvp daily quests (quest PvpMatchUpdater) inside the
	// duel's door; nil is no quest runtime. Port-only, custom.
	UpdateQuestPvpMatch func(character *enterworld.Character) ([]wire.Frame, bool)
	// UpdateQuestPlayerKill counts one fatal player kill for the killer's
	// temple player-kill quests (quest PlayerKillUpdater) inside the fatal
	// hit's door, with the victim's pre-death job suit and level and its
	// region; nil is no quest runtime. Port-only, later-native (#5994).
	UpdateQuestPlayerKill func(killer *enterworld.Character, victimJob uint8, victimLevel int64, regionID uint16) ([]wire.Frame, bool)
	AdvanceQuestMinute    func(character *enterworld.Character) []wire.Frame
	// AdvanceQuestSecond is the quest lane's per-second timed-quest
	// pulse (#5740); nil until the quest owner is wired.
	AdvanceQuestSecond func(character *enterworld.Character) []wire.Frame
	AdvanceQuestItem   func(*enterworld.Character, int64) []wire.Frame
	ForgetQuestItem    func(*enterworld.Character)
	UseQuestItem       func(*enterworld.Character, string, simulation.Spawn, int64) ([]wire.Frame, bool)
	// HwanLevel answers a character's Blue Berserk level (the quest owner's
	// derived value, quest/hwan_level.go); nil is level 0 (hwan.go).
	HwanLevel func(*enterworld.Character) uint8
	// SetHwanLevel is the quest owner's /SETBERSERK seat (hwan.go); nil refuses.
	SetHwanLevel func(*enterworld.Character, uint8) bool
	// WalkAllowed is the quest arena's leash for position skills (the same hook movement holds a walk with,
	// quest/hwan_arena.go): false for a pose the character may not move to; nil allows every pose.
	WalkAllowed func(*enterworld.Character, simulation.Spawn) bool
	// CapturedFollowerDied tells a capture-escort quest its captured monster
	// died (a captured COS); called inside the owner's character door.
	CapturedFollowerDied        func(*enterworld.Character) []wire.Frame
	AdvanceQuestCalendar        func(nowMs int64)
	ReleaseQuestCapturesOnDeath func(*enterworld.Character) ([]wire.Frame, bool)
	QuestMonsterDrops           func(*enterworld.Character, string, uint8, func() (uint32, error)) []inventory.ItemAmount
	QuestTravelBlocks           func(*enterworld.Character) uint32
	// WalkInZoneAt names the walk-in event zone a live point stands in, or
	// "" (movement.WaterValidator.WalkInZoneAt; walkin.go). Nil disables
	// walk-in gates.
	WalkInZoneAt func(simulation.Spawn) string
	// StructureFootingDistance is the planar distance from a point to a
	// structure zone's footing nav cells, given the structure's pose
	// (movement.WaterValidator.StructureFootingDistance). Nil gives no
	// structure a footing: melee reach stays centre to centre.
	StructureFootingDistance func(structure, at simulation.Spawn, zone string) (float64, bool)
	// MovementQuery is the region manager's movement query
	// (movement.WaterValidator.SpawnMoveTest): the native result
	// bits of a walk from -> to and where it came to rest. The Battle
	// Arena's ground-flag take asks it (battlearena_flag.go). Nil walks
	// every line clear.
	MovementQuery   func(from, to simulation.Spawn) simulation.MonsterSpawnMove
	UpdateQuestKill func(
		character *enterworld.Character,
		monsterCodename string,
		rarity uint8,
	) ([]wire.Frame, bool)
	// UpdateQuestKillFor credits one kill to the named quests of a
	// character only (the party kill share, reward.go). Nil disables
	// sharing; the solo kill always runs through UpdateQuestKill.
	UpdateQuestKillFor func(
		character *enterworld.Character,
		monsterCodename string,
		rarity uint8,
		only map[uint32]bool,
	) []wire.Frame
	// NoteQuestKillChains runs the authored chains' kill watchers for
	// the killer alone (they never follow a shared credit).
	NoteQuestKillChains func(character *enterworld.Character, monsterCodename string) []wire.Frame
	// QuestKillTakers lists the quests of a character that take one kill
	// of (codename, rarity): RefID, the quest's DivideType and whether it
	// gathers from the kill. Nil disables sharing.
	QuestKillTakers func(
		character *enterworld.Character,
		monsterCodename string,
		rarity uint8,
	) []QuestKillTaker
	// QuestMonsterDropsFor is QuestMonsterDrops restricted to the named
	// quests: a shared kill's gather drops roll for the credited member.
	QuestMonsterDropsFor func(*enterworld.Character, string, uint8, func() (uint32, error), map[uint32]bool) []inventory.ItemAmount
	// QuestGatheringPickupRefused reports whether the character
	// already holds the count of every gathering goal asking for the
	// picked item, so the grant refuses the achieve-condition error
	// instead of scooping past the count. Nil never refuses.
	QuestGatheringPickupRefused func(character *enterworld.Character, itemCodename string) bool
	// UpdateQuestTeleport reports a successful 0x7495 teleport use to
	// the quest lane (the used-a-teleport event: the use kind and the
	// gate's gid), raised once the move has landed, before the success
	// answer; its frames join the traveller's answer. Nil raises
	// nothing.
	UpdateQuestTeleport func(
		character *enterworld.Character,
		kind uint8,
		npcGID uint32,
	) []wire.Frame
	// NoteQuestKillSite reports where a monster a quest may care about
	// fell, in the killer's world, before UpdateQuestKill runs: a quest
	// instance raises its exit gate beside its boss (questgate.go). Nil
	// reports nothing.
	NoteQuestKillSite func(character *enterworld.Character, monsterCodename string, fell simulation.Spawn)
	// PetKillCounts reports whether a pet's killing blow on the monster
	// credits its owner's quests. Port-only: the original never does, and
	// nil answers as it does.
	PetKillCounts func(monsterCodename string) bool

	// InsideClosedObject reports a pose inside an object no walk can enter
	// (movement.WaterValidator.InsideClosedObject); nil disables the
	// placement guard (placementguard.go).
	InsideClosedObject func(pose simulation.Spawn) (int, bool)
	// TransportStand repairs a following cart inside solid scenery.
	TransportStand func(simulation.Spawn) (simulation.Spawn, bool)

	// ConstrainMovement applies the shared server-authoritative geometry
	// policy to system-generated movement. A nil seam is supported only by
	// isolated unit tests; the composition root always wires it.
	ConstrainMovement func(
		characterName string,
		from, to simulation.Spawn,
	) (simulation.Spawn, *simulation.MoveError)

	// PlanCompanionRoute routes a pet around what its straight path cannot
	// cross: the monster AI's detour (movement.PlanMonsterRoute). Nil keeps
	// pets on their straight, clipped segment.
	PlanCompanionRoute simulation.PetRoutePlanner

	// ConstrainWalk is ConstrainMovement for a character walking from its
	// retained surface owner (movement.Runtime.ConstrainMovementFrom). Every
	// server-driven character move must use it and commit the returned walk,
	// or the next move re-guesses the surface from a quantized height.
	ConstrainWalk func(
		characterName string,
		from simulation.Spawn,
		fromOwner simulation.NavOwner,
		to simulation.Spawn,
	) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError)
	// AdmitGroundWalk retains an ordinary movement goal for runtime collision
	// stepping. Authored displacements keep the complete ConstrainWalk query.
	AdmitGroundWalk func(
		characterName string,
		from simulation.Spawn,
		fromOwner simulation.NavOwner,
		to simulation.Spawn,
	) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError)

	// ResolveNavOwner re-seats a point on a surface: the hinted owner (or an
	// edge neighbour) when it still contains the point, else the native
	// teleport rule. It returns that surface's height at the point.
	ResolveNavOwner func(p simulation.Spawn, hint simulation.NavOwner) (simulation.NavOwner, float64, bool)

	// LineOfSight is the region manager's clear-line test that skill
	// admission phase 0x40 asks for each target (movement.Runtime.
	// LineOfSight). Nil admits every line; the composition root wires it.
	LineOfSight func(from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) bool

	// TalkSight is the NPC talk test (port-only, #4125; owner ruling
	// 2026-11-23: a native bug is not copied, and natively neither the
	// client pick nor the server gate tests sight at all). Like
	// LineOfSight, except a walk that arrives within talk distance also
	// admits, so a merchant behind her stall counter stays usable while
	// an NPC behind a wall does not (movement.Runtime.TalkSight). Nil
	// admits every NPC; the composition root wires it.
	TalkSight func(from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) bool

	// ProposalPending reports an unanswered 0x3393 prompt of any lane for
	// a character. The native transaction manager holds one per player
	// (it inserts uniquely), so a second proposal is dropped.
	ProposalPending func(divisionID, characterName string) bool

	// UpdateExperience is the stat authority's door-free updater. The fatal-hit
	// path invokes it synchronously in its own character progression door; the
	// monster registry is ephemeral and owns no durable transaction. Nil keeps
	// detached unit runtimes fail-closed on rewards.
	UpdateHuntExperience func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool)
	UpdateExperience     func(
		character *enterworld.Character,
		expDelta, skillExpDelta int64,
		sourceGid uint32,
	) ([]wire.Frame, bool)

	// TrainingCampKill is the Academy cumulated-buff kill hook (#2270). The
	// group reward loop calls it for each member's share before the grant:
	// it accumulates the member's saved buff (or drains a received row for
	// the bonus it returns, folded into the grant) and returns the private
	// academy frames for that member's own session. Nil leaves
	// cumulated-buff earning off (a unit runtime carries no camp door).
	TrainingCampKill func(
		divisionID string,
		character *enterworld.Character,
		exp, skillExp, monsterBaseExp int64,
		nowMs int64,
	) (bonusExp, bonusSkillExp int64, frames []wire.Frame)

	// GrantFixedSkillExperience is the stat authority's door-free grant of a
	// fixed skill-EXP reward paid as the server names it (the Battle Arena
	// result): the growth rates never scale it. Nil pays no such reward.
	GrantFixedSkillExperience func(character *enterworld.Character, skillExp int64) ([]wire.Frame, bool)

	// GrantFixedExperience is the stat authority's door-free grant of a
	// fixed EXP reward paid as the server names it (the fortress war-end
	// reward): the growth rates never scale it. Call it from inside
	// Dependencies.Update. Nil pays no such reward.
	GrantFixedExperience func(character *enterworld.Character, exp int64) ([]wire.Frame, bool)

	// RefundExperience is the stat authority's door-free refund of EXP lost
	// at death (a resurrection's share). Unlike UpdateExperience it is not a
	// gain, so the growth rates never scale it. Nil grants no refund.
	RefundExperience func(character *enterworld.Character, exp int64) ([]wire.Frame, bool)

	// RecallStatPoints is the stat authority's door-free stat point recall
	// (progression/statrecall.go): STR and INT back to their automatic values
	// and the spent points back to the pool. False changes nothing. Nil
	// refuses the recall scroll.
	RecallStatPoints func(character *enterworld.Character) ([]wire.Frame, bool)

	// StatRecallWindows holds each recall scroll to its tier's level window
	// (statRecallWindow), set while the mall sells the scrolls
	// (commerce.StatRecallListed). Port-only, not native; false is today's
	// use, gated by the minimum level alone.
	StatRecallWindows bool

	// ResetScrolls holds which reset scrolls are on (commerce/resetscrolls.go,
	// one switch each; port-only, not native). A scroll whose kind is
	// missing or false is refused and kept.
	ResetScrolls map[commerce.ResetScrollKind]bool

	// RecallSkills is progression's door-free skill reset
	// (progression/skillrecall.go): every paid skill forgotten, every
	// mastery at 0, the SP back. False changes nothing. Nil refuses the
	// skill reset scroll.
	RecallSkills func(character *enterworld.Character) (progression.SkillRecall, bool)

	// ApplyDeathPenalty is progression's door-free death updater: the EXP
	// and SP a death costs (pkdeath.go resolves which). Combat invokes it
	// from inside the fatal-HP character transaction.
	ApplyDeathPenalty func(character *enterworld.Character, penalty pk.DeathPenalty) ([]wire.Frame, bool)

	// UpdateJobExperience is progression's door-free job EXP updater
	// (the native job EXP grant): a job kill's share (pkreward.go). Nil pays
	// no job EXP.
	UpdateJobExperience func(character *enterworld.Character, delta int64) ([]wire.Frame, bool)

	// PushCharacterFrames delivers the actor's complete ordered progression
	// burst after the authority door closes. Pending pickups use captured
	// delivery when configured; detached runtimes retain this actor fallback.
	PushCharacterFrames func(divisionID, characterName string, frames []wire.Frame)
	// CharacterScene is a character's scene revision and whether that
	// scene is live (loaded) on their session; ok false without one. The
	// ranked duel waits on it for both sides' arrival. Nil reads every
	// scene as live.
	CharacterScene func(divisionID, characterName string) (revision uint64, live, ok bool)
	// StaffRoster is the division's staff tags and colours (the staff
	// book plus the host allowlist; staff.go, port-only). Nil sends no
	// roster, the native behaviour.
	StaffRoster func(divisionID string) []staff.RosterEntry
	// StaffSetNameplate keeps a staff member's /NAMEPLATE switch (the
	// staff book's SetNameplate; port-only). Nil refuses the command.
	StaffSetNameplate func(divisionID, character string, on bool) (bool, error)
	// PushGuildFrames delivers one member's guild frames: its 0x3B29 deltas
	// only to a session holding guildID's block, every other frame as
	// PushCharacterFrames would (guild/baseline.go). Nil falls back to
	// PushCharacterFrames.
	PushGuildFrames func(divisionID, characterName string, guildID int64, frames []wire.Frame)
	// SilkWallet credits operator and GM silk grants (operator_silk.go);
	// RecordSilkGrant journals each committed grant.
	SilkWallet      SilkWallet
	RecordSilkGrant func(SilkGrant)
	// Crests is the uploaded-crest store (crestregister.go,
	// internal/game/social/crest): the register lane's image sink and
	// the /marks/ resolver's index. Nil refuses every crest upload
	// and every staff crest removal - register items have no source.
	Crests *crest.Store
	// Market is the consignment market's desk for the in-game window
	// (market.go, game/market.Service; port-only, not native). Nil is
	// SRO_CONSIGNMENT off: every market request answers "unavailable".
	Market MarketDesk
	// RecordCrestChange journals each committed crest change or
	// staff removal (crestregister.go), beside RecordSilkGrant.
	RecordCrestChange func(CrestChange)

	// RecordEventRun journals each start and end of a Styria, Capture
	// the Flag, Battle Arena or Forgotten World run (event_runs.go),
	// beside RecordSilkGrant. Nil records nothing.
	RecordEventRun func(EventRun)
	// templeRuns are the Forgotten World layers with a run under way.
	templeRuns templeRunBook
	// RecordCharacterDeath journals each settled player death: the
	// victim, its settled death kind and the killer's name (a player's
	// name, a monster's codename, "" when nothing dealt the blow). It
	// runs inside the character door (playerdeath.go), so it must only
	// enqueue, like RecordUniqueKill.
	RecordCharacterDeath func(division string, victim *enterworld.Character, deathKind uint8, killerName string)
	// RecordUniqueKill queues each announced unique kill for the community
	// site's record (port-only). It runs inside the character door, so it
	// must only enqueue: the store write happens on its own goroutine.
	// ownerName is private to the lottery. Only the history label is stored.
	RecordUniqueKill func(division, ownerName string, kill domain.UniqueKill, eligible bool)

	// CaptureCharacterFrames snapshots recipient sessions and their scene
	// revisions under the division lock, after the character door closes.
	// Capture must not send. Invoke the returned handle only after releasing
	// the division lock; a nil handle means no recipient was captured.
	CaptureCharacterFrames func(divisionID, characterName string) func([]wire.Frame)

	// CaptureObjectFrames is CaptureCharacterFrames keyed by the player's
	// object id, for tick batches that carry only a character id
	// (sealTickPrivate). The same capture rules apply.
	CaptureObjectFrames func(divisionID string, gid uint32) func([]wire.Frame)

	// PushDivisionPeerFrames delivers public presentation frames to every
	// same-division session except the acting character: pickup animation/world
	// changes and the gid-only level-up effect. The actor receives its full
	// ordered burst through PushCharacterFrames, so exclusion prevents dupes.
	PushDivisionPeerFrames func(divisionID, exceptCharacterName string, frames []wire.Frame)

	// PushShardPeerFrames delivers frames to every character session in the
	// division except the named character's, whether or not they observe it:
	// the Global Chatting line (globalchat.go). Nil drops the broadcast.
	PushShardPeerFrames func(divisionID, exceptCharacterName string, frames []wire.Frame)

	// ChatRestricted reports whether the character's session holds the GM
	// chat restriction, sending its notice when it does. Nil means
	// no session can be restricted.
	ChatRestricted func(divisionID, characterName string) bool

	// PublicChat is the website's public chat transcript (chatfeed,
	// port-only): the Global Chatting line enters it, a GM ban purges the
	// banned character's lines. Nil keeps both in-game only.
	PublicChat *chatfeed.Feed
	// PublishGlobalItem delivers a committed item use via public chat history.
	PublishGlobalItem func(division, author, text string, payload []byte, prelude []wire.Frame)
	// ChatShadowMuted reports a staff shadow-muted line, by account or by word (shadowmute,
	// port-only, not native): its Global Chatting line reaches only
	// itself. Nil mutes no one.
	ChatShadowMuted func(accountID, text string) bool
	// ChatItemLinks is the port-only SRO_CHAT_ITEM_LINKS switch for the
	// Global Chatting line (globalchat.go); nil keeps the native tail.
	ChatItemLinks *chat.ItemLinks
	// ModerationLog keeps the Global Chatting line for the staff
	// (chatlog, port-only, not native), muted lines included and
	// marked. Record only queues the line; nil keeps no log.
	ModerationLog *chatlog.Log

	// HonorPoints returns the character's usable Training Camp honor points
	// (the reference server's Training Camp member record, [member+0x34]+0x54). Nil reports 0.
	HonorPoints func(divisionID string, c *enterworld.Character) uint32

	// SpendHonorPointsInDoor debits cost Training Camp honor points from
	// inside the purchase's own door and reports the new balance and the
	// camp's members; the door's commit lands the debit with the goods.
	// Nil refuses honor deductions.
	SpendHonorPointsInDoor func(divisionID string, c *enterworld.Character, cost uint32) (uint32, []domain.TrainingCampMemberRecord, bool)

	// NotifyHonorPointsSpent broadcasts a committed honor debit
	// (0x3AC5 status 5 flag 3, as the reference server's shop payment does) to the
	// buyer's camp members. Nil skips the notice.
	NotifyHonorPointsSpent func(divisionID string, c *enterworld.Character, remaining uint32, members []domain.TrainingCampMemberRecord)

	// HonorWallet is the Activity Honor currency (port-only, not native:
	// SRO_ACTIVITY_HONOR, game/honor): set, an honor purchase checks and debits
	// it inside the purchase's own door, so the payment and the goods
	// commit together, and SpendHonorPointsInDoor is not called. Nil (the
	// native default) debits the Academy member row inside the same door.
	HonorWallet    honor.Wallet
	disposalQuotes sync.Map // port-only, last merchant challenge by world key

	// HonorBuffRank is the Activity Honor buff entitlement (port-only,
	// SRO_ACTIVITY_HONOR): set, every scene that goes live (a login, each
	// teleport) reconciles the character's honor buffs against it, so a
	// grant revoked by an evaluation cannot outlive the next arrival. Nil
	// (the native default) adds no reconcile.
	HonorBuffRank func(division string, charID int64) uint8

	// HonorAwards is the Activity Honor engine's award door (port-only,
	// SRO_ACTIVITY_HONOR; game/honor): an activity's honor reward is
	// credited through it, once per (source, reference, character). Nil
	// (the switch off, the native default) credits no activity honor.
	HonorAwards  HonorAwarder
	ObserveHonor func(source, outcome string, n int64)

	// PvpMatchObserver sees each contested ranked match at its verdict
	// (pvpduel_observer.go). Port-only, custom: set only while
	// SRO_SERVER_MISSIONS is on; nil is native.
	PvpMatchObserver PvpMatchObserver

	// fgwHeals is when each Forgotten World healer last healed a party
	// member (fgw_honor.go): the boss kill's healer test reads it.
	fgwHeals fgwHealTally

	// jobWarGoodsLifetime is the ground life of the Job War caravan's
	// goods, in nanoseconds (sweep.go SetJobWarGoodsLifetime; 0: native).
	jobWarGoodsLifetime atomic.Int64

	// honorMu serializes shop purchases against HonorPoints + SettleTrade +
	// the in-door honor debit so concurrent 0x7034 requests cannot double-spend a
	// mentor's honor balance across the store door boundary. Always acquired
	// outside store.mu.
	honorMu sync.Mutex

	// PushMonsterCast publishes prepared-cast results before the division
	// transaction ends. It must only enqueue (never perform network I/O).
	// Detached runtimes leave it nil and inspect returned frames instead.
	// Each result.Private entry names the character its frames go to.
	PushMonsterCast func(
		divisionID string,
		sourceGID uint32,
		result simulation.MonsterAttackResult,
	)

	// CanPickupOwnedDrop owns party item-sharing policy. Self-ownership is
	// checked locally; this seam answers only whether ownerJID is a member of
	// the actor's item-sharing party.
	CanPickupOwnedDrop func(divisionID, characterName string, ownerJID uint32) bool

	// TreasureChestDestroyed answers a Treasure Rush chest's destruction
	// (treasure_chest.go; port-only, custom, SRO_SERVER_MISSIONS) with its
	// contents. Nil: a chest pays nothing.
	TreasureChestDestroyed func(TreasureChestKill) TreasureChestReward

	// EnragedUniqueKilled answers an Enraged unique's death with its
	// ranked rewards (enraged_rewards.go; port-only, custom,
	// SRO_SERVER_MISSIONS). Nil, or an answer not Known: the native
	// single winner.
	EnragedUniqueKilled func(EnragedKill) EnragedRewards
	// EnragedUniqueRanked hears every answered Enraged death's ranking
	// (enraged_notices.go), once, inside the fatal door: the event
	// announces it in the chat. Nil hears nothing.
	EnragedUniqueRanked func(EnragedRanking)

	maintenance sync.RWMutex
	operations  divisionOperationLocks

	// castTokenCounter mints the per-cast 0xB245 instance token before the
	// item-operation lane. First token is 1: a live bracket never carries 0.
	castTokenCounter uint32
	// huntingReports is the last position each hunt link reported (huntingpoint.go).
	huntingReports huntingReports

	// pendingSkillFinalizes is the server-owned close side of accepted
	// 0xB245 brackets. The simulation tick drains due B505 frames by division;
	// this keeps timing on the one authoritative push clock and avoids a
	// goroutine/timer per cast.
	pendingSkillFinalizesMu sync.Mutex
	pendingSkillFinalizes   []pendingSkillFinalize
	pendingMonsterCasts     []pendingMonsterCast           // protected by pendingSkillFinalizesMu
	pendingProjectileCasts  []pendingProjectileCast        // protected by pendingSkillFinalizesMu
	currentSkillCommands    map[string]currentSkillCommand // same mutex; survives dequeue until release processing ends

	// pendingMonsterDefeats holds zero-HP reward sources through the authored
	// death clip. Their movers are inert, but their client animation state must
	// remain registry-live until event 0x64 launches the staged absorption VFX.
	pendingMonsterDefeatsMu sync.Mutex
	pendingMonsterDefeats   []pendingMonsterDefeat

	// monsterLegRecipients holds the private reward frames of kills made
	// inside a monster's attack (a Temptation fight, a returned hit) until
	// the action tick delivers them; the monster leg that commits the kill
	// publishes only to viewers and its target (creditedhit.go).
	monsterLegRecipientsMu sync.Mutex
	monsterLegRecipients   []simulation.DivisionFrames

	// basicAttackIntents is the server-owned continuation behind native
	// 0x72CD [01 01 01 gid]/[01 03 01 gid]. One intent per character replaces
	// timer arithmetic with explicit approach/strike/cancel states advanced by
	// the simulation tick.
	basicAttackIntentsMu sync.Mutex
	basicAttackIntents   map[string]basicAttackIntent
	// basicAttackSnapshot is the intent snapshot scratch
	// (basicattack.go): refilled under basicAttackIntentsMu on every
	// advance pass and consumed in line by the same pass, so a steady
	// tick grows nothing. The tick step list is serial and nothing
	// retains it (#2033).
	basicAttackSnapshot []basicAttackIntent
	// liveChainScratch is the live-chain owner set scratch
	// (basicattack.go): cleared and refilled by every finalize drain
	// and read only inside that drain. Tick goroutine only (#2033).
	liveChainScratch map[string]struct{}
	// openActionScratch is the tick-start action-owner snapshot
	// scratch (skillfinalize.go): cleared and refilled by the
	// openSkillCastOwnerSnapshot step and read by the same tick's
	// basic-attack pass. Nothing retains it past the tick (#2033).
	openActionScratch map[string]bool
	// monsterVitals, vitalsHolders and vitalsTargets are the monster
	// vitals step's scratch (monstervitals.go): refilled and consumed by
	// that one step, and nothing retains them past it. The payloads are
	// fresh per tick; the frames own them. Tick goroutine only.
	monsterVitals []simulation.MonsterVitals
	vitalsHolders []selectionHolder
	vitalsTargets map[vitalsTarget]int
	// tickGateCuts counts the TickHooks cut running by a held publication
	// gate (acquireTickGate). Tick goroutine only.
	tickGateCuts int
	// These hooks run once per tick, independent of the action steps.
	// A cut in one must not spend a wait allowance from the other.
	monsterGateCuts int
	skillGateCuts   int
	// tickGate is the hold on every publication gate, taken once per
	// TickHook step. The step's buffers live here because it runs dozens
	// of times a tick (#2143). Tick goroutine only.
	tickGate struct {
		ids  []string
		held []tickGateHold
	}
	// basicAttackCursor is the world key of the intent the last
	// advanceBasicAttackIntents call served last; the next call resumes
	// past it, so a burst spread over ticks cannot starve the tail of
	// the intent snapshot (#2143).
	basicAttackCursor string
	// actionSessions owns the pending back command and private B2CD count.
	// Existing continuation and cast owners execute and commit gameplay.
	groundApproachStops sync.Map      // motion revision terminal events; action tick owns retirement
	heldApproaches      atomic.Uint64 // pickups held for a knocked-down player (holdApproach)
	actionSessions      sync.Map

	// Exchanges holds the open player-to-player exchanges and their
	// requests (exchange.go).
	Exchanges *exchange.Registry
	// Stalls holds the street stalls and their visitors (stall.go), and
	// StallCategories the stall network's TypeID -> category table
	// (stall_network.go, ConfigureStallNetwork).
	Stalls          *stall.Registry
	StallCategories map[[4]int64]uint32
	// NameFilter is the native name filter (AbuseFilter.txt) player-chosen
	// names pass (namefilter.go), shared with character creation at startup.
	NameFilter *namefilter.Filter
	// resurrections holds the unanswered resurrection proposals, one per
	// dead player (resurrection.go).
	resurrections resurrectionOffers
	// instanceInvites holds the unanswered instance invitations, one
	// per invited party member (instance_invite.go).
	instanceInvites instanceInviteBook
	// partySummons holds the unanswered party summon invitations, one
	// per summoned party member (party_summon.go).
	partySummons partySummonBook
	// templeRecalls holds the unanswered Forgotten World recall prompts,
	// one per invited party member (temple_attendant.go).
	templeRecalls templeRecallBook
	// InstanceEventSink receives instanced-world lifecycle events for
	// the quest handler registry (instance_events.go); the composition
	// root points it at the quest runtime's dispatch.
	InstanceEventSink func(InstanceEvent)
	// instanceEvents queues lifecycle occurrences for delivery at the
	// next division-lock release: handlers never run under the lock
	// (instance_events.go).
	instanceEvents instanceEventQueue

	// nextSweepAtMs rate-limits the TTL sweep to grounditem.SweepInterval:
	// the simulation tick calls the hook every 100ms, but the peek+sweep only
	// run on the declared 5s cadence.
	nextSweepAtMs atomic.Int64
}

/*
==================
NewRuntime

NewRuntime assembles a Runtime over the authoritative character and item
sources. The character source must be the same authority enter-world uses,
so both lanes resolve the same *Character pointers.
==================
*/
func NewRuntime(deps Dependencies, monsters *simulation.MonsterState) *Runtime {
	npcSpawns := enterworld.NpcSpawnConfig{}
	if source, ok := deps.(interface {
		NpcSpawnPolicy() enterworld.NpcSpawnConfig
	}); ok {
		npcSpawns = source.NpcSpawnPolicy()
	}

	rt := &Runtime{
		deps:               deps,
		Ground:             grounditem.NewRegistry(),
		Pending:            grounditem.NewPendingTracker(),
		Worlds:             simulation.NewWorldStore(),
		effects:            statuseffect.NewRegistry(),
		Selected:           NewSelectionStore(),
		NpcDialogs:         NewNpcDialogStore(),
		bodyRestores:       NewBodyRestoreQueue(),
		Monsters:           monsters,
		NpcSpawn:           npcSpawns,
		NpcRoster:          append([]simulation.NpcDef(nil), npcSpawns.Roster...),
		worldNpcs:          append([]simulation.WorldNpc(nil), npcSpawns.WorldNpcs...),
		GachaRoll:          secureGachaRoll,
		AlchemyRoll:        secureAlchemyRoll,
		CombatRoll:         combat.SecureRoll32767,
		DropRoll:           combat.SecureRoll32767,
		CaravanRoll:        combat.SecureRoll32767,
		caravans:           caravan.NewRegistry(),
		Now:                time.Now,
		SetWorldHour:       calendar.SetHour,
		basicAttackIntents: make(map[string]basicAttackIntent),
		resurrections:      resurrectionOffers{byTarget: make(map[string]resurrectionOffer)},
		Exchanges:          exchange.New(),
		Stalls:             stall.New(),
	}

	if monsters != nil {
		monsters.SetAbnormalContext(monsterAbnormalContext{rt})
	}

	// Instance lifecycle occurrences are delivered when a division
	// lane is released, with no lock held (instance_events.go).
	rt.operations.onRelease = rt.flushInstanceEvents

	// The Capture the Flag match owner (flagwar_match.go) consumes
	// the registration queue at the daily start instant.
	rt.FlagWarMatchStart = rt.startFlagWarMatch

	return rt
}

/*
================
HonorAwarder

What an activity needs of the Activity Honor engine (honor.Engine): one
award, refused as a duplicate when its (source, reference, character)
was already credited.
================
*/
type HonorAwarder interface {
	SettleWinterExchange(*enterworld.Character, int64, honor.WinterTrade) (honor.WinterReceipt, error)
	Award(a honor.Award) (honor.AwardResult, error)
	// Earn credits an activity reward at its SRO_ACTIVITY_HONOR_REWARDS
	// price, under the daily caps (wave 1, slice 2; honor/earncaps.go).
	Earn(earning honor.Earning) (honor.AwardResult, error)
	// AwardedBetween reads one source's credited points for one
	// character in a window: a source's daily cap counts itself
	// (the unique-kill cap, #5860).
	AwardedBetween(source string, charID, fromMs, toMs int64) (int64, error)
}
