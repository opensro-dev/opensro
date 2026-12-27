/*
===========================================================================

runtime.go - AI Caravan & Thief agent roster and state-machine runtime

Coordinates the player-like AI Traders, Hunters, and Thieves operating on the
Jangan <-> Donwhang <-> Hotan highway, stepping their trade runs, combat
potions/skills, parley cargo drops, mercenary contracts, and persistent
Grudge & Trust memories.

===========================================================================
*/
package caravanai

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
)

/*
================================================================================
Agent states, profiles, and WorldCallbacks port
================================================================================
*/

// AgentState describes the current lifecycle phase of an AI caravan agent.
type AgentState string

const (
	StateIdleInTown  AgentState = "IDLE_IN_TOWN"
	StateRecruiting  AgentState = "RECRUITING"
	StateTraveling   AgentState = "TRAVELING"
	StateInCombat    AgentState = "IN_COMBAT"
	StateParleying   AgentState = "PARLEYING"
	StateDelivering  AgentState = "DELIVERING"
	StateReinforcing AgentState = "REINFORCING"
)

// AgentUnit represents one active AI Caravan or Thief agent on the Silkroad.
type AgentUnit struct {
	Name               string
	Division           string
	Role               AgentRole
	Personality        Personality
	State              AgentState
	HomeTown           TownID
	OriginTown         TownID
	DestTown           TownID
	RegionID           uint16
	X                  float32
	Y                  float32
	Z                  float32
	MaxHP              int
	HP                 int
	MaxMP              int
	MP                 int
	WeaponCode         string
	JobSuitCode        string
	PrimarySkillID     uint32
	RunSpeed           float32
	RespawnPending     bool
	DeadUntilMs        int64
	CargoStars         uint8
	CargoStacks        int
	StackValueGold     int64
	Route              []Waypoint
	WaypointIndex      int
	UnderAttack        bool
	LastAttacker       string
	LastPotionAtMs     int64
	LastSpokeAtMs      int64
	LastSpokenLine     string
	TownDepartAtMs     int64
	AvailableForHire   bool
	EscortingTrader    string
	ReinforcingTrader  string
	DedicatedEscortFor string
	PotionCharges      int
	// RunKind says why the agent is on the road (convoy.go).
	RunKind            RunKind
	standingCargoStars uint8
	// Zero uses the default guard count. Even light runs recruit a hunter.
	escortPreference int
	// HiredBy names the player who hired the agent for one trade run.
	HiredBy   string
	HiredAtMs int64
	HireTown  TownID
	// GoodsCostGold is what the hirer paid for a hired Trader's goods.
	GoodsCostGold int64
	// CooldownUntilMs holds a robbed Trader's next own run.
	CooldownUntilMs int64
	// Vengeance is the Trader a killed Thief leads its gang back after.
	Vengeance string
	// Walking is set while the agent strolls (published as walk mode).
	Walking bool
	// EscortPace overrides the published run speed for one step: slower on the
	// last approach to a moving flank, faster while a hired Thief catches up.
	EscortPace float32
	// nextRemoteAtMs is the earliest time the next remote decision may be
	// asked for this agent.
	nextRemoteAtMs     int64
	needsManaRecovery  bool
	lastMoveAtMs       int64
	transportHPPercent int
	combatProgressAtMs int64
	hireLeftTown       bool
	leftTownAtMs       int64
	// seenInParty: the hirer's party has held this hired agent (a hire ends
	// when the agent leaves it); hireDone: the hire's Traders all sold, so
	// this one is released at the next town.
	seenInParty bool
	hireDone    bool
	// shedHirer, shedAtMs: who paid for the goods the Trader last shed,
	// and when (noteShedLocked, HirerOf); kept past the hire's end.
	shedHirer         string
	shedAtMs          int64
	leaderMissingAtMs int64
	// hirerSpoken is the hirer's shown name as last seen, for a farewell
	// said after the hirer has gone (hirerSpokenLocked).
	hirerSpoken     string
	catchingUp      bool
	combatRejoining bool
	lastFerry       Waypoint
	escortMoving    bool
	// moveDueAtMs is when a follower whose spot drifted past its slack
	// sets off (its reaction time, followerTemper); 0 while none is due.
	moveDueAtMs int64
	// sellAt is the town whose shop a hired Trader's sale is priced at
	// (set as it sells, read by endHireLocked).
	sellAt TownID
	// hirerOutAtMs is when a Hunter/Thief-only hire's hirer left town (0
	// in town); expiryWarned: the end-of-hire notice went out.
	hirerOutAtMs int64
	expiryWarned bool
	// carriesGoods: a Thief's transport holds goods (the world's report,
	// NoteThiefCargo); thiefReturning: Bandit Den Return Scroll is active;
	// denCargo: a hired Thief holds them in the Den for its hirer since
	// denArrivedAtMs (thiefcargo.go).
	carriesGoods   bool
	thiefReturning bool
	// transportOut: the world reports a summoned transport beside the
	// agent; regroupAtMs is a hired Thief's next look for a nearer town
	// gate (thieffollow.go).
	transportOut   bool
	regroupAtMs    int64
	denCargo       bool
	denArrivedAtMs int64
	// lastAction is the decision the last step applied (!caravandebug).
	lastAction     ActionKind
	townSlot       int
	roamDX, roamDZ float64
	lastLeaderAt   Waypoint
	roamAtMs       int64
	// standPaceAtMs is when a parked agent next walks to or back from its
	// pace point; standPacing says it is out there (town_stands.go).
	standPaceAtMs    int64
	standPacing      bool
	progressFrom     Waypoint
	progressAtMs     int64
	pendingTeleport  *Waypoint
	rejoinParty      bool
	vengeanceAt      Waypoint
	vengeanceUntilMs int64
	walkFactor       float32
	// trail is the leader's footsteps a following Trader walks (convoy.go).
	trail []Waypoint
	// loot is the ground item the agent goes to pick up (loot.go).
	lootGID           uint32
	lootAt            Waypoint
	lootGoods         bool
	lootUntilMs       int64
	lootHoldUntilMs   int64
	lastAttackedAtMs  int64
	deathAttacker     string
	deathPos          Waypoint
	deathWasVengeance bool
	// CanResurrect reports whether this agent is trained with a Resurrection skill.
	CanResurrect bool
}

const combatStallTimeoutMs int64 = 5000

// WorldHooks is an optional consumer-owned callback port invoked when an AI
// agent speaks in local chat, drops parley cargo stacks, or pays out an escort
// contract to a player.
//
// ParleyDrop is one parley's dropped goods: the trader that dropped
// them and the thief they were offered to (the parley's target, the
// one its dialogue names), so the goods count as lost to that thief.
type ParleyDrop struct {
	Division, Trader, Thief string
	Stacks                  int
}

type WorldHooks struct {
	Ferry             func(division, name string, sourceRef, targetID uint32) (Waypoint, bool)
	FollowFerry       func(division, name string, leader Waypoint) (Waypoint, bool)
	Move              func(name string, from, to Waypoint, distance float32) (Waypoint, bool)
	Player            func(division, name string) (PlayerPosition, bool)
	Casting           func(division, name string) bool
	OnAgentChat       func(division, agentName string, regionID uint16, message string)
	OnParleyCargoDrop func(drop ParleyDrop)
	OnContractFormed  func(division, playerName, agentName string)
	// OnContractReward moves a delivered escort's gold to the Hunter and
	// reports whether it moved; a refused payment costs no daily slot
	// (payEscort).
	OnContractReward func(division, hunterPlayerName string, rewardGold int64, traderAgentName string) bool
	OnHireFee        func(division, playerName string, fee int64) bool
	// StarGoods prices goods that rate stars on the agent's transport, as a
	// player's own load is rated (0 keeps GoodsForStars). CargoSale is what
	// the agent's goods sell for at town's shop. Both run outside the lock.
	StarGoods       func(division, agentName string, stars uint8) int64
	CargoSale       func(division, agentName string, town TownID) (int64, bool)
	CargoSaleReward func(division, agentName string, town TownID) (gold, jobExp int64, ok bool)
	// OnHirePayout credits a hirer: a hired Trader's sale or returned goods
	// cost, or a refused hire's fee. OnHireJobExp awards Job EXP from a sale.
	OnHirePayout func(division, playerName string, gold int64) bool
	OnHireJobExp func(division, playerName string, exp int64) bool
	// OnHireEnded reports a released hire (gold is what OnHirePayout got).
	OnHireEnded func(division, playerName, agentName string, end HireEnd, gold int64)
	// OnHireNotice tells a hirer about its hire (the end drawing near).
	OnHireNotice func(division, playerName, text string)
	Heal         func(division, name string, amount int64) int64
	// UseItem has the actor drink one item from its bag (an HP, MP or
	// transport potion); true when it was used. When set it replaces Heal.
	UseItem func(division, name, codename string) bool
	// PickUp has the actor, standing at it, pick up a ground item.
	PickUp func(division, name string, itemGID uint32) bool
}

// The potions agents drink: the largest HP and MP potions and the
// transport's HP potion, the supplies a player would carry.
const (
	HPPotionItem        = "ITEM_ETC_HP_POTION_05"
	MPPotionItem        = "ITEM_ETC_MP_POTION_05"
	TransportPotionItem = "ITEM_ETC_COS_HP_POTION_03"
	// UniversalPillItem cures freeze, frostbite, burn, shock, poison and zombie.
	UniversalPillItem = "ITEM_ETC_CURE_ALL_04"
	SpeedPotionItem   = "ITEM_MALL_MOVE_SPEED_UP_50"
	SpeedPotionFactor = 1.5
)

const (
	// remoteDecisionIntervalMs spaces one agent's remote decisions: at most
	// one request in flight per agent, and the next one asked no sooner
	// than this after the last (port-only pacing, not native).
	remoteDecisionIntervalMs int64 = 3_000

	// memoryFlushInterval is how often the flush loop writes dirty
	// memories and route heat to the store, off the tick.
	memoryFlushInterval = 5 * time.Second
)

// Runtime manages the division roster of AI Caravan & Thief agents.
//
// The tick never waits on a remote decision. Every step decides with the
// local (hardcoded) brain; when a remote brain is configured it is asked
// in the background, and its answer replaces the local one on a later
// step only while the agent is still in the state it was asked about.
type Runtime struct {
	mu        sync.Mutex
	cfg       Config
	local     *HardcodedBrain
	remote    Brain
	memories  *MemoryBook
	parleys   *ParleyTracker
	contracts *ContractBook
	hooks     WorldHooks
	agents    map[string][]*AgentUnit
	// agentIndex maps a division's exact unit name to its roster unit:
	// findAgentLocked runs once per unit per step, and the 48-unit roster
	// would otherwise fold and trim every name on each call (#4587).
	agentIndex map[string]map[string]*AgentUnit
	distress   map[string]DistressCall
	// inflight holds each agent's outstanding remote decision.
	inflight map[string]*remoteDecision
	// leadBy is who each hirer chose to lead its hired Traders (the hirer
	// or one of them); partyOrder is each hirer's party member order (convoy.go).
	leadBy        map[string]string
	partyOrder    map[string][]string
	grand         map[string]*grandCaravan
	scheduledAtMs map[string]int64
	// lastCommandAt is each player's last answered chat command
	// (claimCommandSlot, scheduler.go).
	lastCommandAt map[string]int64
	outbox        []outboxItem
	// manualRuns stops the standing-run scheduler (tests drive runs by hand).
	manualRuns bool
	// hireStore keeps hires across restarts (hires.go); savedHires is what
	// it holds, guarded by hireSaveMu (taken before mu, never after);
	// restoredHires (under mu) hands the boot's rows to the next flush.
	hireStore     HireStore
	hireSaveMu    sync.Mutex
	savedHires    map[string]domain.CaravanHireRow
	restoredHires []domain.CaravanHireRow
	// remoteCtx ends every remote request at Close.
	remoteCtx    context.Context
	cancelRemote context.CancelFunc
	remoteJobs   sync.WaitGroup
}

// remoteDecision is one remote brain request: its answer, and the agent
// state it was asked about.
type remoteDecision struct {
	result chan Decision
	state  AgentState
}

/*
==================
NewRuntime

NewRuntime constructs an AI Caravan & Thief Runtime with the provided Config,
MemoryStore, and optional WorldHooks. dayStore backs the slice-5 daily
escort cap and may be nil (the counts then live in memory only). The
owner runs Run on its own goroutine and calls Close at shutdown, before
the store closes.
==================
*/
func NewRuntime(cfg Config, store MemoryStore, dayStore EscortDayStore, hooks WorldHooks) *Runtime {
	var remote Brain
	if brain, isRemote := NewBrain(cfg).(*LLMBrain); isRemote {
		remote = brain
	}
	remoteCtx, cancelRemote := context.WithCancel(context.Background())
	hireStore, _ := store.(HireStore)
	return &Runtime{
		hireStore:     hireStore,
		savedHires:    make(map[string]domain.CaravanHireRow),
		cfg:           cfg,
		local:         NewHardcodedBrain(),
		remote:        remote,
		memories:      NewMemoryBook(store),
		parleys:       NewParleyTracker(),
		contracts:     NewContractBook(dayStore),
		hooks:         hooks,
		agents:        make(map[string][]*AgentUnit),
		agentIndex:    make(map[string]map[string]*AgentUnit),
		distress:      make(map[string]DistressCall),
		inflight:      make(map[string]*remoteDecision),
		leadBy:        make(map[string]string),
		partyOrder:    make(map[string][]string),
		grand:         make(map[string]*grandCaravan),
		scheduledAtMs: make(map[string]int64),
		remoteCtx:     remoteCtx,
		cancelRemote:  cancelRemote,
	}
}

/*
==================
Run

Writes dirty memories and route heat every memoryFlushInterval until ctx
ends. A failed write is kept and retried on the next pass.
==================
*/
func (r *Runtime) Run(ctx context.Context) {
	ticker := time.NewTicker(memoryFlushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := r.memories.Flush(); err != nil {
				log.WithError(err).Warn("caravan-ai: memory flush failed; retrying next pass")
			}
			if err := errors.Join(r.flushHires(), r.contracts.Flush()); err != nil {
				log.WithError(err).Warn("caravan-ai: hire or escort-day flush failed; retrying next pass")
			}
		}
	}
}

/*
==================
Close

Ends every remote request, waits for their goroutines, and writes the last
dirty rows. Called after the tick and Run have stopped and before the store
closes.
==================
*/
func (r *Runtime) Close() error {
	if r == nil {
		return nil
	}
	r.cancelRemote()
	r.remoteJobs.Wait()
	return errors.Join(r.memories.Flush(), r.flushHires(), r.contracts.Flush())
}

/*
==================
Enabled

Enabled reports whether the AI Caravan & Thief runtime is active.
==================
*/
func (r *Runtime) Enabled() bool {
	return r != nil && r.cfg.Enabled
}

/*
==================
Config

Config returns the runtime's resolved configuration.
==================
*/
func (r *Runtime) Config() Config {
	if r == nil {
		return Config{}
	}
	return r.cfg
}

/*
==================
Memories

Memories returns the runtime's persistent Grudge & Trust MemoryBook.
==================
*/
func (r *Runtime) Memories() *MemoryBook {
	if r == nil {
		return nil
	}
	return r.memories
}

/*
==================
Parleys

Parleys returns the runtime's active Bribe / Parley tracker.
==================
*/
func (r *Runtime) Parleys() *ParleyTracker {
	if r == nil {
		return nil
	}
	return r.parleys
}

/*
==================
Contracts

Contracts returns the runtime's two-way Mercenary ContractBook.
==================
*/
func (r *Runtime) Contracts() *ContractBook {
	if r == nil {
		return nil
	}
	return r.contracts
}

/*
==================
StepAgent

StepAgent evaluates one AI caravan agent against nearby players at nowMs,
executing potions, parley cargo bribes, route movement, or combat targeting.
==================
*/
func (r *Runtime) StepAgent(
	ctx context.Context,
	division, agentName string,
	nearby []ObservedPlayer,
	nowMs int64,
) (Decision, *AgentUnit, bool) {
	return r.StepAgentWithWorldThreat(ctx, division, agentName, nearby, false, nowMs)
}

/*
==================
StepAgentWithWorldThreat

Evaluates one AI caravan agent against nearby players at nowMs while
optionally deferring combat movement when an authoritative NPC threat owns
pursuit on the same tick.
==================
*/
func (r *Runtime) StepAgentWithWorldThreat(
	ctx context.Context,
	division, agentName string,
	nearby []ObservedPlayer,
	worldThreatActive bool,
	nowMs int64,
) (Decision, *AgentUnit, bool) {
	decision, snapshot, ok := r.StepAgentTick(ctx, division, agentName, nearby, worldThreatActive, false, false, nowMs)
	if !ok {
		return decision, nil, false
	}
	return decision, &snapshot, true
}

/*
==================
StepAgentTick

Evaluates one AI caravan agent on the 100ms tick, returning the AgentUnit
snapshot by value so steady-state ticks never escape per-agent structs to
the heap.
==================
*/
func (r *Runtime) StepAgentTick(
	ctx context.Context,
	division, agentName string,
	nearby []ObservedPlayer,
	worldThreatActive bool,
	casting, castingKnown bool,
	nowMs int64,
) (Decision, AgentUnit, bool) {
	r.ensureDivisionRosterLoaded(division)
	r.parleys.ResolveExpired(nowMs, r.memories)

	defer r.flushOutbox(strings.TrimSpace(division))
	// World hooks run outside r.mu (the combat path calls back into it).
	if !castingKnown {
		casting = r.hooks.Casting != nil && r.hooks.Casting(division, agentName)
	}
	r.mu.Lock()
	r.scheduleRunsLocked(strings.TrimSpace(division), nowMs)
	unit := r.findAgentLocked(division, agentName)
	if unit == nil {
		r.mu.Unlock()
		return Decision{}, AgentUnit{}, false
	}
	if unit.DeadUntilMs > 0 {
		if nowMs < unit.DeadUntilMs {
			snapshot := *unit
			r.mu.Unlock()
			return Decision{Action: ActionContinueRoute, Source: BrainHardcoded}, snapshot, true
		}
		r.completeRespawnLocked(unit, nowMs)
		snapshot := *unit
		r.mu.Unlock()
		return Decision{Action: ActionContinueRoute, Source: BrainHardcoded}, snapshot, true
	}

	// Remote decisions can retain this slice. Allocate only for actors in range.
	enriched := make([]ObservedPlayer, 0, len(nearby))
	for _, p := range nearby {
		if p.HPPercent <= 0 {
			continue
		}
		if mem, ok := r.memories.Relationship(division, unit.Name, p.Name); ok {
			p.TrustScore = mem.TrustScore
			p.Kills = mem.Kills
			p.Deaths = mem.Deaths
			p.GoldStolen = mem.GoldStolen
			p.LastNote = mem.LastNote
		}
		p.AttackingCaravan = r.isAttackingCaravanLocked(division, unit, p, nowMs)
		enriched = append(enriched, p)
	}
	if contract, ok := r.contracts.ActiveContractFor(division, unit.Name); ok && contract.TraderIsAI {
		near := false
		for _, p := range nearby {
			if strings.EqualFold(p.Name, contract.HunterName) && p.JobType == domain.JobHunter && p.HPPercent > 0 && p.Distance <= 320 {
				near = true
			}
		}
		r.contracts.SampleEscort(division, unit.Name, near, nowMs)
	}

	sit := Situation{
		AgentName:          unit.Name,
		Role:               unit.Role,
		Personality:        unit.Personality,
		RegionID:           unit.RegionID,
		RegionHeat:         r.memories.RegionHeat(division, unit.RegionID),
		InTown:             isTownRegion(unit.RegionID),
		HPPercent:          percentOf(unit.HP, unit.MaxHP),
		MPPercent:          percentOf(unit.MP, unit.MaxMP),
		TransportHPPercent: unit.transportHPPercent,
		PotionDepleted:     unit.PotionCharges <= 0,
		Escorted:           r.hasLiveEscortLocked(unit),
		CargoStars:         unit.CargoStars,
		CargoStacks:        unit.CargoStacks,
		CarryingLoot:       unit.Role == RoleThief && unit.carriesGoods,
		UnderAttack:        unit.UnderAttack,
		ParleyReady:        unit.Role == RoleTrader && r.parleys.CanOfferParley(division, unit.Name, nowMs),
		NearbyAllies:       countFriendlyHunters(enriched),
		Distress:           r.activeDistressForLocked(division, unit, nowMs),
		Players:            enriched,
	}
	r.mu.Unlock()

	decision := r.local.Decide(ctx, sit)

	r.mu.Lock()
	unit = r.findAgentLocked(division, agentName)
	if unit == nil {
		r.mu.Unlock()
		return decision, AgentUnit{}, false
	}
	if remote, ok := r.remoteDecisionLocked(unit, sit, nowMs); ok {
		decision = remote
	}
	if unit.Role == RoleTrader && !unit.UnderAttack && r.parleys.TruceActive(division, unit.Name, nowMs) {
		decision = Decision{Action: ActionContinueRoute, Source: BrainHardcoded}
	}
	lowMana := unit.needsManaRecovery || (unit.MaxMP > 0 && percentOf(unit.MP, unit.MaxMP) <= 80)
	// A real MP potion (UseItem) refills over a few seconds: the agent
	// drinks once per cooldown and goes on meanwhile, not standing still.
	if r.hooks.UseItem == nil && unit.PotionCharges > 0 && lowMana {
		decision = Decision{Action: ActionUsePotion, Source: BrainHardcoded}
	} else if unit.PotionCharges <= 0 {
		unit.needsManaRecovery = false
	}
	mustRejoin := r.escortMustRejoinLocked(unit)
	thiefLooting := unit.Role == RoleThief && (unit.carriesGoods || (unit.lootGID != 0 && unit.lootGoods && nowMs < unit.lootUntilMs) || nowMs < unit.lootHoldUntilMs)
	if mustRejoin || (unit.HiredBy != "" && decision.Action == ActionRecruitEscort) || thiefLooting {
		decision = Decision{Action: ActionContinueRoute, Source: BrainHardcoded}
	} else if worldThreatActive {
		decision = Decision{Action: ActionAttackTarget, Source: BrainHardcoded}
	}
	unit.lastAction = decision.Action
	decision.Dialogue = SafeDialogue(decision.Dialogue)
	decision.MemoryNote = SafeDialogue(decision.MemoryNote)
	effects := r.applyDecisionLocked(unit, decision, worldThreatActive, mustRejoin, casting, nowMs)
	speak := r.hooks.OnAgentChat != nil && !casting && unit.claimDialogue(decision.Dialogue, nowMs)
	if decision.Action == ActionReinforceAlly && unit.State == StateInCombat {
		decision.Action, decision.TargetName = ActionAttackTarget, unit.LastAttacker
	}
	snapshot := *unit
	var ferry *Waypoint
	if snapshot.State == StateTraveling && snapshot.WaypointIndex < len(snapshot.Route) && snapshot.Route[snapshot.WaypointIndex].FerryTargetID != 0 {
		point := snapshot.Route[snapshot.WaypointIndex]
		ferry = &point
	}
	r.mu.Unlock()
	if effects.drop > 0 && r.hooks.OnParleyCargoDrop != nil {
		r.hooks.OnParleyCargoDrop(ParleyDrop{Division: division, Trader: snapshot.Name, Thief: effects.dropTo, Stacks: effects.drop})
	}
	if effects.reward != nil {
		r.payEscort(division, *effects.reward, snapshot.Name, nowMs)
	}
	if effects.pickup != 0 && r.hooks.PickUp != nil {
		r.hooks.PickUp(division, snapshot.Name, effects.pickup)
	}
	if effects.potion != "" && r.hooks.UseItem(division, snapshot.Name, effects.potion) && effects.potion == MPPotionItem {
		r.mu.Lock()
		if live := r.findAgentLocked(division, agentName); live != nil {
			live.needsManaRecovery = false
		}
		r.mu.Unlock()
	}
	if effects.heal > 0 && r.hooks.Heal != nil {
		hp := r.hooks.Heal(division, snapshot.Name, int64(effects.heal))
		r.mu.Lock()
		if live := r.findAgentLocked(division, agentName); live != nil && !live.RespawnPending {
			live.HP = int(hp)
			live.needsManaRecovery = false
			snapshot = *live
		}
		r.mu.Unlock()
	}
	if ferry != nil && r.hooks.Ferry != nil {
		next, ok := r.hooks.Ferry(division, snapshot.Name, ferry.FerrySourceRef, ferry.FerryTargetID)
		if ok {
			r.mu.Lock()
			if live := r.findAgentLocked(division, agentName); live != nil && !live.RespawnPending && live.WaypointIndex == snapshot.WaypointIndex && live.RegionID == snapshot.RegionID && live.X == snapshot.X && live.Z == snapshot.Z {
				live.RegionID, live.X, live.Y, live.Z = next.RegionID, next.X, next.Y, next.Z
				live.WaypointIndex++
				live.lastFerry = *ferry
				snapshot = *live
			}
			r.mu.Unlock()
		}
	}

	followed := false
	if effects.follow != nil && r.hooks.FollowFerry != nil {
		next, ok := r.hooks.FollowFerry(division, snapshot.Name, *effects.follow)
		if ok {
			followed = true
			r.mu.Lock()
			if live := r.findAgentLocked(division, agentName); live != nil && !live.RespawnPending && live.RegionID == snapshot.RegionID && live.X == snapshot.X && live.Z == snapshot.Z {
				live.RegionID, live.X, live.Y, live.Z = next.RegionID, next.X, next.Y, next.Z
				live.lastFerry = *effects.follow
				snapshot = *live
			}
			r.mu.Unlock()
		}
	}
	if !followed && effects.teleport != nil {
		r.mu.Lock()
		if live := r.findAgentLocked(division, agentName); live != nil && !live.RespawnPending {
			live.RegionID, live.X, live.Y, live.Z = effects.teleport.RegionID, effects.teleport.X, effects.teleport.Y, effects.teleport.Z
			live.lastMoveAtMs = nowMs
			snapshot = *live
		}
		r.mu.Unlock()
	}
	if speak {
		r.hooks.OnAgentChat(division, snapshot.Name, snapshot.RegionID, decision.Dialogue)
	}
	return decision, snapshot, true
}

// agentKey names one agent in one division.
func agentKey(division, agentName string) string {
	return strings.TrimSpace(division) + "|" + strings.ToLower(strings.TrimSpace(agentName))
}

func (r *Runtime) applyDecisionLocked(unit *AgentUnit, d Decision, worldThreatActive, mustRejoin, casting bool, nowMs int64) agentEffects {
	effects := agentEffects{}
	defer func() { unit.AvailableForHire = hireable(unit) }()
	unit.Walking = false
	unit.EscortPace = 0
	if unit.Role == RoleTrader && (casting || worldThreatActive || d.Action == ActionAttackTarget || d.Action == ActionOfferParley || d.Action == ActionUsePotion) {
		// Fighting and tending the caravan are not failed travel attempts.
		unit.lastMoveAtMs, unit.progressAtMs = 0, 0
	}
	if tp := unit.pendingTeleport; tp != nil {
		unit.pendingTeleport = nil
		unit.place(*tp, nowMs)
		unit.catchingUp, unit.roamAtMs = false, 0
	}
	if unit.PotionCharges < defaultPotionCharges(unit.Role) && unit.HP > 0 {
		// Every agent restocks in town or the Den, so it leaves on every
		// run (own, hired or patrol) with a full supply.
		if _, inTown := r.placeAtLocked(position(unit)); inTown {
			unit.PotionCharges = defaultPotionCharges(unit.Role)
		}
	}
	if unit.HiredBy != "" {
		r.refreshHireLeaderLocked(unit)
		if r.superviseHireLocked(unit, nowMs) && unit.HiredBy != "" {
			// The hirer is away: hold position until it returns or the hire ends.
			return effects
		}
	}
	if d.Action != ActionAttackTarget && !worldThreatActive {
		unit.combatProgressAtMs = 0
	}
	// Seamless 80% HP / Transport HP / MP potion drinking for all AI roles:
	// drinks real potions on cooldown without interrupting combat or movement.
	if r.hooks.UseItem != nil && unit.PotionCharges > 0 && nowMs-unit.LastPotionAtMs >= 1500 {
		switch {
		case unit.MaxHP > 0 && percentOf(unit.HP, unit.MaxHP) <= 80:
			effects.potion = HPPotionItem
		case unit.transportHPPercent > 0 && unit.transportHPPercent <= 80:
			effects.potion = TransportPotionItem
		case unit.needsManaRecovery || (unit.MaxMP > 0 && percentOf(unit.MP, unit.MaxMP) <= 80):
			effects.potion = MPPotionItem
		}
		if effects.potion != "" {
			unit.LastPotionAtMs = nowMs
			unit.PotionCharges--
			unit.needsManaRecovery = false
		}
	}
	if casting {
		unit.combatProgressAtMs = nowMs
		return effects
	}
	switch d.Action {
	case ActionUsePotion:
		needHP := (unit.MaxHP > 0 && percentOf(unit.HP, unit.MaxHP) <= 80) || (unit.transportHPPercent > 0 && unit.transportHPPercent <= 80)
		canUse := unit.PotionCharges > 0
		if canUse && effects.potion == "" && nowMs-unit.LastPotionAtMs >= 1500 {
			if r.hooks.UseItem != nil {
				switch {
				case unit.MaxHP > 0 && percentOf(unit.HP, unit.MaxHP) <= 80:
					effects.potion = HPPotionItem
				case unit.transportHPPercent > 0 && unit.transportHPPercent <= 80:
					effects.potion = TransportPotionItem
				default:
					effects.potion = MPPotionItem
				}
			} else {
				heal := (unit.MaxHP * 35) / 100
				unit.HP += heal
				if unit.HP > unit.MaxHP {
					unit.HP = unit.MaxHP
				}
				effects.heal = heal
			}
			unit.LastPotionAtMs = nowMs
			if unit.Role == RoleThief || needHP {
				unit.PotionCharges--
			}
		}
	case ActionOfferParley:
		dropStacks := ComputeParleyCargoDrop(unit.CargoStacks, unit.Personality)
		if dropStacks > 0 {
			unit.CargoStacks -= dropStacks
			unit.State = StateParleying
			unit.UnderAttack = false
			dropGold := int64(dropStacks) * unit.StackValueGold
			r.parleys.StartParley(unit.Division, unit.Name, d.TargetName, unit.RegionID, dropStacks, dropGold, nowMs)
			effects.drop, effects.dropTo = dropStacks, d.TargetName
		}
	case ActionAttackTarget:
		unit.State = StateInCombat
		if worldThreatActive {
			break
		}
		var target Waypoint
		found := false
		if other := r.findAgentLocked(unit.Division, d.TargetName); other != nil {
			if !other.RespawnPending && other.HP > 0 {
				target, found = Waypoint{RegionID: other.RegionID, X: other.X, Y: other.Y, Z: other.Z}, true
			}
		} else if r.hooks.Player != nil {
			if player, ok := r.hooks.Player(unit.Division, d.TargetName); ok && player.HPPercent > 0 {
				target, found = player.At, true
			}
		}
		if !found {
			unit.combatProgressAtMs = 0
			unit.State = StateTraveling
			break
		}
		if found {
			before := Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}
			dist := WaypointDistance(before, target)
			if dist > attackStopDistance(unit) {
				r.moveLocked(unit, target, stepDistanceFor(unit))
			}
			after := Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}
			newDist := WaypointDistance(after, target)
			if nowMs > 0 {
				if InCastRange(unit, newDist) || WaypointDistance(before, after) >= 0.5 {
					unit.combatProgressAtMs = nowMs
				} else if unit.combatProgressAtMs == 0 {
					unit.combatProgressAtMs = nowMs
				} else if nowMs-unit.combatProgressAtMs >= combatStallTimeoutMs {
					unit.combatProgressAtMs = 0
					unit.State = StateTraveling
					if unit.EscortingTrader == "" && unit.HiredBy == "" {
						effects.reward = r.advanceAlongRouteLocked(unit, nowMs)
					}
				}
			}
		}
	case ActionReinforceAlly:
		if call := r.activeDistressForLocked(unit.Division, unit, nowMs); call != nil {
			r.stepReinforcementLocked(unit, call)
		}
	case ActionContinueRoute, ActionAssistAlly, ActionRecruitEscort:
		switch {
		case !mustRejoin && unit.lootGID != 0 && nowMs < unit.lootUntilMs:
			// Loot in reach first: a Trader's own dropped goods, a Thief's haul.
			if WaypointDistance(position(unit), unit.lootAt) <= lootPickupReach {
				effects.pickup = unit.lootGID
				unit.lootGID = 0
				unit.lootHoldUntilMs = nowMs + lootHoldWindowMs
			} else {
				unit.Walking = false
				r.moveLocked(unit, unit.lootAt, stepDistanceFor(unit))
			}
		case !mustRejoin && nowMs < unit.lootHoldUntilMs:
			// Hold at the cargo pile until the next 100ms scan hands over the next stack.
		case unit.denCargo:
			// A hired Thief holds its haul in the Den until its hirer
			// comes to sell it (thiefcargo.go): it strolls there, no follow.
			unit.State = StateIdleInTown
			r.wanderInTownLocked(unit, nowMs)
		case unit.EscortingTrader != "":
			// Escorts, grand-caravan members and hired agents follow their leader.
			unit.State = StateTraveling
			effects.follow = r.stepFollowLocked(unit, nowMs)
		case unit.HiredBy != "":
			// The leading hired Trader drives its hirer's run.
			unit.State = StateTraveling
			r.stepHiredLeadLocked(unit, nowMs)
		case unit.Vengeance != "":
			// A killed Thief leads its gang back after the Trader.
			unit.State = StateTraveling
			r.stepVengeanceLocked(unit, nowMs)
		case unit.State == StateIdleInTown || unit.State == StateRecruiting:
			// Wait by the shop until dispatched, hired or called to reinforce.
			r.wanderInTownLocked(unit, nowMs)
		default:
			unit.State = StateTraveling
			effects.reward = r.advanceAlongRouteLocked(unit, nowMs)
		}
	}
	return effects
}

func (r *Runtime) advanceAlongRouteLocked(unit *AgentUnit, nowMs int64) *EscortContract {
	var completed *EscortContract
	if len(unit.Route) == 0 {
		unit.Route = r.route(unit)
		unit.WaypointIndex = 0
	}
	thiefEnd := len(unit.Route) - 1
	if unit.Role == RoleThief {
		if start, end, ok := thiefRouteBounds(unit.Route); ok {
			thiefEnd = end
			if unit.WaypointIndex < start {
				unit.WaypointIndex = start
			}
			if unit.WaypointIndex > end {
				unit.OriginTown, unit.DestTown = unit.DestTown, unit.OriginTown
				unit.Route = r.route(unit)
				s, _, _ := thiefRouteBounds(unit.Route)
				unit.WaypointIndex = s
				return nil
			}
		}
	}
	if unit.WaypointIndex >= len(unit.Route) {
		return nil
	}
	target := unit.Route[unit.WaypointIndex]
	elapsed := int64(100)
	if unit.lastMoveAtMs != 0 {
		elapsed = min(max(nowMs-unit.lastMoveAtMs, 0), 2000)
	}
	unit.lastMoveAtMs = nowMs
	speed := unit.RunSpeed
	if speed <= 0 {
		speed = 50
	}
	distance := float32(elapsed) * speed / 1000
	arrived := r.moveLocked(unit, target, distance)
	if !arrived {
		if target.FerryTargetID != 0 {
			unit.progressAtMs = 0
			return nil
		}
		// A trader must walk to required stops even outside player view.
		// A long search from the gate can otherwise jump to the ferry
		// seller and immediately trigger the crossing in the same tick.
		if unit.Role == RoleTrader && !target.Scenic {
			return nil
		}
		stalled := unit.noteProgress(nowMs)
		skipAfter := stuckSkipMs
		if target.Scenic && unit.Role == RoleTrader {
			// An optional bend should not hold up the run while a long
			// search tries to reach a randomly chosen off-road point.
			skipAfter = 4_000
		}
		switch {
		case (target.Scenic || unit.Role == RoleThief) && stalled >= skipAfter:
			unit.WaypointIndex++
			unit.progressAtMs = 0
			return nil
		case stalled >= stuckTeleportMs:
			unit.place(target, nowMs)
		default:
			return nil
		}
	}
	unit.progressAtMs = 0
	unit.WaypointIndex++
	if unit.Role == RoleThief && unit.WaypointIndex > thiefEnd {
		unit.OriginTown, unit.DestTown = unit.DestTown, unit.OriginTown
		unit.Route = r.route(unit)
		s, _, _ := thiefRouteBounds(unit.Route)
		unit.WaypointIndex = s
		return nil
	}
	if unit.WaypointIndex < len(unit.Route) {
		return nil
	}

	// Arrived at destination terminal: hired Traders finish selling at the
	// town's specialty shop via superviseHireLocked; own runs deliver here.
	if unit.HiredBy != "" {
		return nil
	}
	unit.State = StateDelivering
	if unit.Role == RoleTrader {
		// Delivery pays only a payable run (contracts.go) under the
		// Hunter's daily cap; the slot and the gold move from the step's
		// effects, off the lock (payEscort).
		if contract, done, payable := r.contracts.CompleteAITraderRun(unit.Division, unit.Name, unit.RegionID, nowMs, r.memories); done && payable &&
			!contract.HunterIsAI && contract.HunterName != "" && contract.RewardGold > 0 &&
			r.contracts.PaidEscortsToday(unit.Division, contract.HunterName, nowMs) < MaxPaidEscortsPerDay {
			completed = &contract
		}
		log.WithFields(log.Fields{"trader": unit.Name, "from": unit.OriginTown, "to": unit.DestTown, "stars": unit.CargoStars}).Info("caravan-ai: trade delivered")
		r.finishRunLocked(unit, nowMs)
		unit.CargoStacks = 10
		unit.State = StateIdleInTown
		unit.TownDepartAtMs = nowMs + TownRestDurationMs
	} else if unit.Role == RoleHunter && unit.EscortingTrader == "" {
		unit.State = StateIdleInTown
		unit.RunKind = RunNone
	}
	unit.OriginTown, unit.DestTown = unit.DestTown, unit.OriginTown
	unit.Route = r.route(unit)
	unit.WaypointIndex = 0
	return completed
}
