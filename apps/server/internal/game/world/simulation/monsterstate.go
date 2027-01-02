/*
===========================================================================

monsterstate.go - the monster population owner

===========================================================================
*/

package simulation

import (
	"math/rand"
	"sort"
	"sync"
	"time"

	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
divisionMonsterState
================
*/
type divisionMonsterState struct {
	archiveQueue   []uint32
	archiveQueued  map[uint32]struct{}
	dormant        map[uint32]sleepCell
	dormantCells   map[sleepCell]map[uint32]struct{}
	keepAwakeUntil map[sleepCell]int64
	// sightQuiet is when each quiet aggressive monster's scans may next
	// run, and sightQuietSeen / sightQuietSpare the target watch's
	// last poses and its reused spare (monster_sightquiet.go).
	sightQuiet      map[uint32]int64
	sightQuietSeen  map[uint32]sightQuietWatch
	sightQuietSpare map[uint32]sightQuietWatch
	approachActors  map[uint32]uint32
	approachTargets map[uint32]*monsterApproachSquad
	behavior        behaviorQueue
	bootAI          bootAdmission
	lease           instance.Lease
	// worldCode is the codename of the world this population joins
	// (INS_DEFAULT for the field); bare fixtures leave it empty.
	worldCode     string
	lastDensityMs int64
	// structureZones indexes each standing structure's event zone to its
	// gid, so the doorway rule's per-crossing lookup is O(1) rather than a
	// scan of every hot and cold actor (StructureByZone). nil until the
	// first query builds it; spawn and removal keep it current.
	structureZones map[uint32]uint32
	// A one-shot Forgotten World switch belongs to the layer, even while
	// its door is outside the materialized population.
	openTempleZones map[uint32]bool
	// Boot fill bookkeeping (PopulationSettled). spawns counts placed nest
	// spawns; fillPending holds every materialized nest outside a hive and
	// every hive until its first callback visit that places nothing.
	populationTicked bool
	spawns           uint64
	fillPending      map[populationFillKey]struct{}
	contributions    map[uint32]map[uint32]uint32 // victim -> credited actor -> damage argument
	enragedLive      map[uint32]struct{}          // living Enraged uniques (enraged_live.go)
	abnormalActive   map[uint32]struct{}          // active-only abnormal tick index; blocks live on instances
	aiEvents         map[uint32][]monsterAIEvent  // fear/confusion tactics events awaiting the behavior step
	pendingSummons   map[uint32]pendingMonsterSummon
	// linkedSummons holds both sides of each linked god/body pair
	// (monstersummon.go): population state, never instance state, so
	// the tick's per-actor instance copies never pay for the bond.
	linkedSummons map[uint32]linkedSummon
	// followLeaderMemo is one leg's resolved leader reading per
	// summoner gid (monsterfollow_transaction.go): the followers of
	// one leader share the first follower's reading within the leg,
	// stamped by followLeaderStamp. The follow commit re-reads the
	// leader, so a leader that moved mid-leg rejects the late
	// followers' commits rather than being followed from a stale
	// row; the next leg's stamp re-reads fresh.
	followLeaderMemo  map[uint32]followLeaderFacts
	followLeaderStamp int64
	instances         monsterStorage
	// interestMemo holds populationInterestGIDs results per viewer
	// interest block (interestMemoEntry). Reconciled block membership
	// has already absorbed the instant, so an entry lives until a
	// mover crosses one of its own block's edges or the actors or
	// static lists change.
	interestMemo map[worldgeom.InterestBlock]*interestMemoEntry
	// interestStatics holds, per region, the byRegion entries that have
	// no mover; a region's row is built on its first read and dropped
	// when its region changes (monster_statics.go). staticsGeneration
	// moves on every drop; staticsMovers is the storage whose roster
	// journal the rows have absorbed; listedRegion and listedTwice say
	// which region lists a gid.
	interestStatics   map[uint16][]uint32
	staticsGeneration uint64
	staticsMovers     *moverStorage
	listedRegion      map[uint32]uint16
	listedTwice       map[uint32]struct{}
	uniqueNotices     []Frame
	uniqueDeaths      map[uint32]bool
	// uniqueKillers retains the owner and public label for
	// owners that judge a kill after the fact (the EventBot's
	// Random Unique, #3537); cleared with the death record.
	uniqueKillers map[uint32]UniqueKillerNames
	// uniqueTimes is the public tracker's spawn and death record
	// (unique_states.go, port-only).
	uniqueTimes map[uint32]*uniqueTimeline
	// uniqueAnchors maps a shared spawn point to the gid of the live unique
	// holding it (uniqueshare.go, port-only).
	uniqueAnchors map[uniqueAnchor]uint32
	// uniquePairs holds the living copies that spawned as a pair, by gid
	// (unique_pairs.go, port-only).
	uniquePairs map[uint32]uniquePairMember
	// sleepCensus counts dormancy verdicts since the leg last drained
	// them (monster_dormancy_census.go).
	sleepCensus [dormancyRefusalCount]uint64
	// lifetimes holds the native monster tick timers (monsterlifetime.go).
	lifetimes map[uint32]monsterLifetime
	// vitals holds the natural-recovery records of hurt or latched
	// monsters (monsterstate_vitals.go); nextVitalScanMs throttles the
	// hurt scan that creates them.
	vitals          map[uint32]*monsterVitalRecord
	nextVitalScanMs int64
	// byRegion indexes generated spawn regions for nest/lifecycle queries
	// and non-mover interest fallback. Movers own their live spatial index.
	byRegion map[uint16][]uint32
	// materialized indexes all regions whose nest timers belong to this world.
	materialized map[uint16]bool
	// movers holds per-instance movement state and is seeded at activation.
	movers         *moverStorage
	aiTimers       map[uint32]*monster.AITimeManager
	storedAITimers map[uint32]monster.StoredAITimers
	sparseMapPeaks [3]int
	// nests is the per-world hive nest timer table (+1C, 0x20-byte
	// entries) plus nest +30, keyed by catalog nest index. Every template
	// nest has an entry; lifecycle is independent of transient entity gids.
	nests    map[int]*nestRuntime
	gidNests map[uint32]int
	// sanctumKeeperRoots holds the roots each keeper nest hatched for
	// its current open window, so CloseSanctumKeeper can take their
	// summons out even after a keeper died (sanctum_keeper.go, #3787).
	sanctumKeeperRoots map[int][]uint32
	// structureOwners is the guild each camp nest's spawns carry, by
	// catalog nest index (monster_structures.go SetStructureOwner).
	structureOwners map[int]*monster.StructureOwner
	// hives owns shared callback phases; overwrite live counts are maintained
	// incrementally rather than recomputed by scanning monsters.
	hives map[string]*hiveRuntime
	// due schedules the next hive callback of every group with work pending.
	due spawnQueue
}

/*
==================
MonsterState

MonsterState is the sole mutable authority for division-keyed monster
populations. The monster package supplies immutable catalogs and pure
behavior policy; bootstrap, action, and tick lanes receive value snapshots
and commit changes only through this state boundary.
==================
*/
type MonsterState struct {
	// jobWar is the job war's runtime switches (jobwar_actor.go).
	jobWar jobWarSwitches
	// abnormalContext resolves casters, rolls and parameters for the
	// abnormal-state engine; see MonsterAbnormalContext.
	abnormalContext MonsterAbnormalContext
	archive         *monsterArchive
	regionDormancy  bool
	bootFilling     bool
	// tacticsReplaced is set by a leg whose ops resolves tactics
	// through a replacement (MonsterMoverOps.TacticsFor, fixtures
	// only): the idle due then keeps its conservative cadence wake
	// (idleBehaviorDue). Guarded by mu.
	tacticsReplaced bool
	// Installed before listeners. Called outside the population mutex so
	// character snapshots cannot invert the character -> population lock order.
	players   func(string, int64) []PopulationPlayer
	mu        sync.Mutex
	template  monster.Template
	refByCode map[string]uint32
	counter   uint32
	divs      map[string]*divisionMonsterState
	// enraged holds the Enraged uniques' records by gid (enraged.go).
	enraged map[uint32]*enragedRecord
	// enragedEntryOf resolves a credited player's party key for the
	// Enraged ledger (enraged_ledger.go). Guarded by mu.
	enragedEntryOf func(division string, gid uint32) uint64
	// treasures records the Treasure Rush chests by gid (treasure.go).
	treasures map[uint32]*treasureRecord
	// enragedAnchors is the open-world nests the Enraged search draws
	// around, computed once (enraged_search.go).
	enragedAnchors     []monster.NestRow
	enragedAnchorsOnce sync.Once
	worldAllocators    map[string]*instance.Registry
	worldPopulations   map[populationKey]*divisionMonsterState
	// uniqueNoticeWorlds are the instance worlds whose layers tell the
	// division of their uniques (AnnounceUniqueWorld). Guarded by mu.
	uniqueNoticeWorlds map[instance.DefinitionID]bool
	// popHint is the population key and population the last
	// populationForObject scan answered with. populationForObject
	// verifies it against the registry and the population's own rows
	// before believing it; see there (#2029).
	popHintKey   populationKey
	popHintState *divisionMonsterState
	// divHint is the division name and population the last
	// divisionState read answered with; division registers a
	// division's population once and never replaces or removes
	// it, so the remembered pair can only ever repeat the map's
	// own answer. See divisionState (#3027).
	divHintName  string
	divHintState *divisionMonsterState
	// popKeysMemo is populationKeys' sorted key list, rebuilt only
	// when a membership writer (division, AllocatePopulation,
	// OpenInstanceLayer, ReleasePopulation) drops it; see
	// populationKeys (#2033).
	popKeysMemo        []populationKey
	retirementRequests map[populationKey]struct{}
	ground             MonsterSpawnGroundResolver
	collide            MonsterSpawnCollisionTest
	// replacements is the special-target replace table a world event
	// installs (SetSpawnReplacements); nil, the native default, replaces
	// nothing.
	replacements         func(nowMs int64) []monster.SpawnReplacement
	closedObject         func(Spawn) bool // SetSpawnClosedObjectCheck
	spawnRegionAvailable func(uint16) bool
	random               func() float64
	clock                func() time.Time
	// objectLists holds bootstrap object-list gids until the first scope tick.
	objectLists map[monsterObjectListKey][]uint32
	// bandits is built once from the immutable template (BanditTables).
	banditsOnce sync.Once
	bandits     *monster.BanditTables
	// announced is every announced unique of the immutable template,
	// by reference id, its fields the template's alone; announcedAt
	// indexes it by reference. Built once (announcedUniquesLocked).
	announced   []UniqueState
	announcedAt map[uint32]int
	// pairCopies is each field unique's STR and INT copy, by the base's
	// reference id (SetUniquePairs); empty is native.
	pairCopies map[uint32][2]uint32
	// copyBases is pairCopies the other way: each copy's normal unique.
	copyBases map[uint32]uint32
	// tombChain owns the Qin-Shi tomb trigger chain (#2362); installed
	// by bootstrap only while SRO_QINSHI_TOMB is on, nil otherwise.
	tombChain *TombChain
	// siegeExits holds the siege objects Defeat removed since the last
	// TakeSiegeObjectExits (monsterlifetime.go); the stored row's owner
	// drains it. Guarded by mu.
	siegeExits []SiegeObjectExit
	// muhanChain owns the Muhan wave runs (#3273); installed by
	// bootstrap only while SRO_MUHAN is on, nil otherwise.
	muhanChain *MuhanChain
	// legViews holds dispatched leg-start snapshot views for the next
	// batch (monsterlegsnapshot.go); legViewMu guards the stack alone.
	legViewMu sync.Mutex
	legViews  []*legSnapshot
	// scopePhase and scopeFolded are fillScopeStamps' per-phase
	// caches, kept between phases and cleared at each fill's entry
	// under s.mu (#3027): they live exactly one phase, and remaking
	// them every leg was the scope phase's allocation bill. The
	// clear is load-bearing — a population released between phases
	// must never answer through a dead state pointer.
	scopePhase  scopePopulations
	scopeFolded map[scopeStampKey]interestMemoStamp
	// vitals holds the cause word of every monster whose HP or status
	// changed since the last DrainChangedVitals (monster_vitals.go).
	// Guarded by mu.
	vitals map[monsterVitalsKey]VitalsSourceFlags
}

/*
==================
MonsterSpawnGroundResolver

MonsterSpawnGroundResolver resolves one candidate population point against
the world surface nearest the authored Y. The authored Y is required because
Silkroad can stack terrain and object-nav decks at the same XZ.
==================
*/
type MonsterSpawnGroundResolver func(regionID uint16, x, authoredY, z float64) (float64, bool)

/*
==================
MonsterSpawnCollisionTest

MonsterSpawnCollisionTest is the navmesh move test the retail server's
monster factory runs from the nest centre to a generated candidate
(region manager vtable +0x30).
Result carries the native bits (monster.NavResultClipped / NavResultBlocked;
zero admits the candidate). Rest is where the walk came to rest, on the
surface it walked: the factory creates the monster at that written position.
==================
*/
type MonsterSpawnCollisionTest func(from, to Spawn) MonsterSpawnMove

/*
==================
MonsterSpawnMove
==================
*/
type MonsterSpawnMove struct {
	Result uint32
	Rest   Spawn
}

// NewMonsterState builds empty authoritative state over an immutable catalog.
/*
================
NewMonsterState
================
*/
func NewMonsterState(template monster.Template) *MonsterState {
	return &MonsterState{
		template:  template,
		refByCode: indexMonsterCodes(template.Refs),
		divs:      make(map[string]*divisionMonsterState),
		random:    rand.Float64,
		clock:     time.Now,
	}
}

/*
==================
SetSpawnGroundResolver

SetSpawnGroundResolver installs the authoritative world-surface sampler
used for every population candidate. Wiring calls this before listeners
start.
==================
*/
func (s *MonsterState) SetSpawnGroundResolver(resolver MonsterSpawnGroundResolver) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ground = resolver
}

/*
==================
SetSpawnClosedObjectCheck

SetSpawnClosedObjectCheck installs the test every randomly placed quest,
event, scroll and summoned monster uses: true when a pose is inside a tree, rock
or pillar nothing can walk out of or hit into. Wiring calls this before
listeners start; without it the first draw stands.
==================
*/
func (s *MonsterState) SetSpawnClosedObjectCheck(check func(Spawn) bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closedObject = check
}

/*
==================
SetSpawnCollisionTest

SetSpawnCollisionTest installs the navmesh move test every generated
population candidate must pass. Wiring calls this before listeners start;
without one, candidates are admitted untested.
==================
*/
func (s *MonsterState) SetSpawnCollisionTest(test MonsterSpawnCollisionTest) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.collide = test
}

/*
================
SetSpawnRegionAvailability

Installed before listeners start, alongside collision and height admission.
================
*/
func (s *MonsterState) SetSpawnRegionAvailability(available func(uint16) bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.spawnRegionAvailable = available
}

/*
================
SetSpawnReplacements

Installs the special-target replace table, asked at every open-world nest
spawn (monster.ApplySpawnReplacement). The table may change with time (a
world event's window), so it is a function of the spawn's instant; it runs
under the population lock and must not call back into this state.
================
*/
func (s *MonsterState) SetSpawnReplacements(table func(nowMs int64) []monster.SpawnReplacement) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.replacements = table
}

// TemplateSize reports how many monster nest rows the catalog carries.
/*
================
int
================
*/
func (s *MonsterState) TemplateSize() int { return len(s.template.Nests) }

// SpawnableRefs exposes the catalog's spawnable reference roster.
/*
================
SpawnableRefs
================
*/
func (s *MonsterState) SpawnableRefs() []monster.MonsterRef {
	return s.template.SpawnableRefs()
}

/*
================
CreatableRefs
================
*/
func (s *MonsterState) CreatableRefs() []monster.MonsterRef {
	return s.template.CreatableRefs()
}

/*
================
StructureRefs

Every static fortress reference, including upgrade ranks with no starting
nest. The browser must know these before a replacement roster arrives.
This reads immutable catalog data, not live population state.
================
*/
func (s *MonsterState) StructureRefs() []monster.MonsterRef {
	var refs []monster.MonsterRef
	for _, ref := range s.template.Refs {
		if ref.Structure {
			refs = append(refs, ref)
		}
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i].RefObjID < refs[j].RefObjID })
	return refs
}

// Reference reads the immutable catalog, including rows without a nest.
/*
================
Reference
================
*/
func (s *MonsterState) Reference(id uint32) (monster.MonsterRef, bool) {
	ref, ok := s.template.Refs[id]
	return ref, ok
}

/*
================
indexMonsterCodes

Build once from the immutable template, including actors without nests.
Keep ambiguous codes marked with the invalid reference ID so a third
occurrence cannot make them unique again.
================
*/
func indexMonsterCodes(refs map[uint32]monster.MonsterRef) map[string]uint32 {
	ids := make(map[string]uint32, len(refs))
	for id, ref := range refs {
		if _, seen := ids[ref.Codename]; seen {
			id = 0
		}
		ids[ref.Codename] = id
	}
	return ids
}

/*
================
ReferenceByCodename

Qualifying kills check for a temple pillar before rolling for a spawn.
Resolve one reference without scanning the population template.
================
*/
func (s *MonsterState) ReferenceByCodename(code string) (monster.MonsterRef, bool) {
	id := s.refByCode[code]
	if id == 0 {
		return monster.MonsterRef{}, false
	}
	ref := s.template.Refs[id]
	return ref, ref.RefObjID != 0
}

/*
================
LevelReference

The row of a level group for one level: the siege object whose original
codename (characterdata column 4, the group every MOB_FW_* and
COS_GUARD_* level row names) is group and whose level is level, as the
v1.188 server's character group lookup picks a siege summon's row for its
user. That server's groups hold siege objects alone
(monster.SiegeObjectCandidate). Other rows name a guard as their original
too: the Blue Berserk quests' soldiers (MOB_QT_CH_SOLDIER_*) copy the
second spear and bow guards at levels 80, 95 and 100.
================
*/
func (s *MonsterState) LevelReference(group string, level uint8) (monster.MonsterRef, bool) {
	for _, ref := range s.template.Refs {
		if ref.OriginalCodename == group && ref.Level == level && monster.SiegeObjectCandidate(ref) {
			return ref, true
		}
	}
	return monster.MonsterRef{}, false
}

/*
================
SpawnGrounds

Whether a monster can stand at the point: the spawn ground sampler finds
a surface there.
================
*/
func (s *MonsterState) SpawnGrounds(at Spawn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.resolveSpawnGround(monster.SpawnPoint{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}, at.Y)
	return ok
}

/*
================
division

Opens a division the way the shard boots. The retail shard manager runs
_GameWorldInitialize, then walks every RefGameWorld and opens the first
layer (world vtable +0x18) of each record whose type byte (+0x20) is zero;
the retail game server builds that layer when the job arrives. INS_DEFAULT
and the INS_FORT_* siege worlds are the shipped type-0 rows. One process
plays both roles here, so the division owner opens them directly, in
authored row order. The catalogue is the shipped rows plus any port-only
worlds registered behind their switches (instance.Definitions); with none
registered this opens exactly the shipped type-0 rows.
================
*/
func (s *MonsterState) division(divisionID string) *divisionMonsterState {
	if state, ok := s.divs[divisionID]; ok {
		return state
	}
	if s.worldAllocators == nil {
		s.worldAllocators = make(map[string]*instance.Registry)
	}
	if s.worldPopulations == nil {
		s.worldPopulations = make(map[populationKey]*divisionMonsterState)
	}
	definitions := instance.Definitions()
	allocator := instance.NewRegistry(definitions)
	s.worldAllocators[divisionID] = allocator
	var state *divisionMonsterState
	for _, definition := range definitions {
		if definition.NativeType != permanentWorldType {
			continue
		}
		lease, status := allocator.Allocate(instance.Pack(definition.ID, firstResidentLayer))
		if status != instance.Success {
			panic("permanent world allocation failed: " + definition.CodeName)
		}
		population := s.createPopulation(lease, definition.CodeName)
		if definition.ID == defaultWorldDefinition {
			state = population
			continue
		}
		s.worldPopulations[populationKey{divisionID, lease}] = population
	}
	if state == nil {
		panic("catalog has no default world")
	}
	s.divs[divisionID] = state
	s.popKeysMemo = nil
	return state
}

/*
================
divisionState

s.divs[division] through the last answer's memo. The population
doors (populationForObjectAt and the reads it feeds) resolve the
same division back to back - a leg steps one division's actors
through door after door - and every resolve paid the string map's
hash to re-find the population it had just found (three quarters
of populationForObjectAt in the seeded profile, #3027). division
registers a division's population once and never replaces or
removes it, so the remembered pair is the map's answer for that
name for the life of the process: the memo repeats the map, it
never guesses (popHint's discipline, without its scan to verify
against, because there is no retirement to outlive). Callers hold
s.mu, as the map already requires.
================
*/
func (s *MonsterState) divisionState(division string) *divisionMonsterState {
	if state := s.divHintState; state != nil && s.divHintName == division {
		return state
	}
	state := s.divs[division]
	if state != nil {
		s.divHintName, s.divHintState = division, state
	}
	return state
}

/*
================
createPopulation
================
*/
func (s *MonsterState) createPopulation(lease instance.Lease, worldCode string) *divisionMonsterState {
	state := &divisionMonsterState{
		lease:         lease,
		worldCode:     worldCode,
		lastDensityMs: s.nowMillis(),
		instances:     newMonsterStorage(nil),
		byRegion:      make(map[uint16][]uint32),
		materialized:  make(map[uint16]bool),
		nests:         make(map[int]*nestRuntime),
		gidNests:      make(map[uint32]int),
		hives:         make(map[string]*hiveRuntime),
	}
	state.instances.archive = s.archive
	// The world owns all timers, including regions without viewers.
	for index, nest := range s.template.Nests {
		// Empty codes are explicit in-memory fixtures. Published rows carry
		// the joined world name; a foreign definition never enters this owner.
		code := nest.WorldCode
		if code == "" {
			code = "INS_DEFAULT"
		}
		if code != worldCode {
			continue
		}
		state.materialized[nest.RegionID] = true
		if nest.HiveKey != "" {
			s.materializeHive(state, nest.HiveKey, s.nowMillis())
		} else {
			s.materializeNest(state, index, s.nowMillis())
		}
	}
	return state
}

// StartDivision creates the population owner before world admission. It does
// not manufacture a pre-filled world or advance elapsed callbacks.
/*
================
StartDivision
================
*/
func (s *MonsterState) StartDivision(division string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.division(division)
}

// AdvancePopulation also runs when a world has no connected viewers.
/*
================
AdvancePopulation
================
*/
func (s *MonsterState) AdvancePopulation(nowMs int64) {
	s.mu.Lock()
	keys := s.populationKeys()
	players := s.players
	s.mu.Unlock()
	// The snapshot covers every world of a division and the sampler filters
	// by world, so each division is queried once however many layers it has.
	snapshots := make(map[string][]PopulationPlayer)
	for _, key := range keys {
		due, ok := s.populationDensityDue(key, nowMs)
		if !ok {
			continue
		}
		var snapshot []PopulationPlayer
		if due && players != nil {
			cached, queried := snapshots[key.division]
			if !queried {
				cached = players(key.division, nowMs)
				snapshots[key.division] = cached
			}
			snapshot = cached
		}
		s.advancePopulationLease(key, due && players != nil, snapshot, nowMs)
	}
}

/*
================
MonsterState.populationDensityDue
================
*/
func (s *MonsterState) populationDensityDue(key populationKey, nowMs int64) (bool, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(key.division, key.lease)
	if state == nil {
		return false, false
	}
	return nowMs-state.lastDensityMs >= 30000, true
}

/*
================
MonsterState.advancePopulationLease
================
*/
func (s *MonsterState) advancePopulationLease(key populationKey, sampleDensity bool, snapshot []PopulationPlayer, nowMs int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(key.division, key.lease)
	if state == nil {
		return
	}
	if sampleDensity && nowMs-state.lastDensityMs >= 30000 {
		s.sampleHiveDensity(state, snapshot, nowMs)
	}
	s.runDueHiveTicks(state, nowMs)
	if s.tombChain != nil {
		s.tombChain.tickLocked(s, state, nowMs)
	}
	if s.muhanChain != nil {
		s.muhanChain.tickLocked(s, state, nowMs)
	}
	state.populationTicked = true
}

/*
================
MonsterState.PopulationSettled

The division's boot fill is over: every population of it has run a
population pass, and every nest and hive materialized so far has had a
callback visit that placed nothing (it was at its target, its timer was
still waiting, or its placement was rejected). The test is per callback
unit and sticky, so the respawn churn of a live world, which places
something somewhere in nearly every nest tick, cannot hold it open. A
division with no population is settled.
================
*/
func (s *MonsterState) PopulationSettled(division string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range s.populationKeys() {
		if key.division != division {
			continue
		}
		state := s.populationForLease(key.division, key.lease)
		if state == nil {
			continue
		}
		if !state.populationTicked || len(state.fillPending) > 0 {
			return false
		}
	}
	return true
}

// InstancesInRegions reads the default population. Startup and clock events
// are explicit owner commands; observing a region never allocates or spawns.
/*
================
InstancesInRegions
================
*/
func (s *MonsterState) InstancesInRegions(divisionID string, regions []uint16) []monster.Instance {
	s.mu.Lock()
	defer s.mu.Unlock()

	state := s.divs[divisionID]
	if state == nil {
		return nil
	}
	var out []monster.Instance
	for _, regionID := range regions {
		for _, gid := range state.byRegion[regionID] {
			out = append(out, state.instances.get(gid))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Gid < out[j].Gid })
	return out
}

/*
==================
MaterializedInstances

MaterializedInstances returns value snapshots of every live instance in a
division, ordered by gid. Lifecycle state remains materialized so leaving a
region cannot reset defeated monsters or respawn timers.
==================
*/
func (s *MonsterState) MaterializedInstances(divisionID string) []monster.Instance {
	s.mu.Lock()
	defer s.mu.Unlock()

	state := s.divs[divisionID]
	if state == nil {
		return nil
	}
	out := make([]monster.Instance, 0, state.instances.len())
	for _, instance := range state.instances.values() {
		out = append(out, instance)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Gid < out[j].Gid })
	return out
}

/*
================
CurrentHP

Get(divisionID, gid)'s CurrentHP and existence without copying the
instance. Per-tick sweeps that only ask whether an actor still lives use
it; Get's summon-action expiry never touches HP, so the two agree.
================
*/
func (s *MonsterState) CurrentHP(divisionID string, gid uint32) (uint32, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.populationForObject(divisionID, gid).instances.currentHP(gid)
}

// Get returns a value snapshot of one live instance.
/*
================
Get
================
*/
func (s *MonsterState) Get(divisionID string, gid uint32) (monster.Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	state, slot := s.locateObject(divisionID, gid)
	if state == nil {
		return monster.Instance{}, false
	}
	instance := state.instances.slotValue(gid, &slot)
	clearExpiredSummonAction(&instance, s.nowMillis())
	return instance, true
}

/*
================
insideClosedObject

Whether a landing point is inside a tree, rock or pillar.
================
*/
func (s *MonsterState) insideClosedObject(point monster.SpawnPoint) bool {
	return s.closedObject != nil && s.closedObject(spawnPointFrame(point))
}

/*
================
resolveSpawnGround
================
*/
func (s *MonsterState) resolveSpawnGround(spawn monster.SpawnPoint, authoredY float64) (monster.SpawnPoint, bool) {
	if s.ground == nil {
		return spawn, true
	}
	y, ok := s.ground(spawn.RegionID, spawn.X, authoredY, spawn.Z)
	if !ok {
		return monster.SpawnPoint{}, false
	}
	spawn.Y = y
	return spawn, true
}

/*
================
normalizeGeneratedMonsterSpawn
================
*/
func normalizeGeneratedMonsterSpawn(spawn monster.SpawnPoint) monster.SpawnPoint {
	position := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{
		RegionID: spawn.RegionID,
		X:        spawn.X,
		Z:        spawn.Z,
	})
	spawn.RegionID = position.RegionID
	spawn.X = position.X
	spawn.Z = position.Z
	return spawn
}

/*
================
UniqueReturnAnchors

The field nests of unique monsters (grade 3 or 8), from the static
template rather than live spawn timing. Port-only, not native: they are
the reverse return scroll's map destinations (action/reversemap.go).
================
*/
func (s *MonsterState) UniqueReturnAnchors() []monster.SpawnPoint {
	var points []monster.SpawnPoint
	for _, nest := range s.template.Nests {
		ref, ok := s.template.Refs[nest.RefObjID]
		if !ok || !monster.NestIsUnique(nest, ref) || (nest.WorldCode != "" && nest.WorldCode != "INS_DEFAULT") ||
			!FeaturesAt(nest.RegionID).UniqueReturnAnchors {
			continue
		}
		points = append(points, nest.SpawnPoint)
	}
	return points
}
