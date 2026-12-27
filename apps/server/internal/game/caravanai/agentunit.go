/*
===========================================================================

agentunit.go - the record of one AI Trader, Hunter or Thief

The states an agent passes through and everything the runtime remembers
about it between two steps. The runtime (runtime.go) owns the records; the
rules that change them live beside the subject they are about.

===========================================================================
*/
package caravanai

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

/*
================
AgentUnit

One active AI Caravan or Thief agent. Every field is read and written
under the Runtime's lock; a copy leaves it only as a snapshot.
================
*/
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
	// trail is the leader's footsteps a following Trader walks (convoy.go)
	// and a stranded hired Thief rejoins by; onTrail says that Thief is on
	// them (thieffollow.go).
	trail   []Waypoint
	onTrail bool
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
