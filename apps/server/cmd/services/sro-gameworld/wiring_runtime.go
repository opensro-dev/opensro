/*
===========================================================================

wiring_runtime.go - long-lived world services and authentication admission.

===========================================================================
*/
package main

import (
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"time"

	log "github.com/sirupsen/logrus"
	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/market"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/security/auth"
	"opensro.online/server/internal/transport"
	"opensro.online/server/internal/transport/worldsession"
)

// onlineCreditPassMs is how often the time-online pass looks at the
// sessions. A credit is due once a minute (domain onlineCreditIntervalMs);
// looking every tick took the store's write door for each player to do
// nothing, 1.7 ms of a 128 ms tick (#4587).
const onlineCreditPassMs = 1000

/*
================================================================================
Long-lived runtime services

The simulation ticker derives from the process context and is joined during
shutdown. Enter-world authentication is installed before listeners start.
================================================================================
*/

/*
================
newMissionTicker

Compose action, transient-object, quest and party phases before admission.
All world lifetimes share the coordinator's simulation clock.
================
*/
func (game *gameplayPlane) newMissionTicker(peerReferences *action.PeerReferenceCatalog) *simulation.Ticker {
	// The ticker and bootstrap must see the same NPC roster. Shipped static
	// rows have Patrol=false; this also prevents the old three-fixture ticker
	// from broadcasting movements for objects production never spawned.
	var ticker *simulation.Ticker
	// A slow action tick names its sub-step on /transport/metrics slow_hooks.
	// A plane without a hub (the wiring tests) leaves this and the
	// publication-hold sinks below nil, which drops the report: a sink bound
	// to a nil hub panicked the first time a step or a hold crossed the slow
	// threshold on a loaded machine.
	if game.hub != nil {
		game.items.Steps.Slow = func(name string, elapsed time.Duration) {
			game.hub.RecordSlowStep("action.TickHook/"+name, elapsed)
		}
	}
	// Each action step is also a zone on the tick's timeline (#2301);
	// the ticker is composed below, so the seam resolves it per step.
	// Unarmed, Ticker.TraceZone answers the shared no-op.
	game.items.Steps.Zone = func(name string) func() {
		if ticker == nil {
			return func() {}
		}
		return ticker.TraceZone(name)
	}
	// Every step's exact time also lands in the ticker's zone ledger
	// (tick_zones, #2824), slow or not, so the budget read sees the
	// whole action hook and not only what crossed 100 ms.
	game.items.Steps.Total = func(name string, elapsed time.Duration) {
		if ticker != nil {
			ticker.AddStep(name, elapsed)
		}
	}
	game.wireCaravanSteps()
	// A slow publication-gate hold names its holder there too
	// (publication_holds), so a waiting step is not mistaken for the stall.
	// The re-entry rebuild those holds wait on names its own parts (#2802).
	if game.hub != nil {
		game.items.PublicationHold = game.hub.RecordPublicationHold
		game.deps.PublicationHold = game.hub.RecordPublicationHold
	}
	var nextOnlineCreditMs int64
	// Every hook carries the name slow-hook reports print (#2294): the
	// closures below would otherwise report as newMissionTicker.funcN.
	hooks := []simulation.NamedTickHook{
		{Name: "movement-ground", Hook: game.movement.GroundTickHook()},
		{Name: "action", Hook: game.items.TickHook()},
		// Direction walks continue leg by leg on the mission clock.
		{Name: "movement-direction", Hook: game.movement.DirectionTickHook()},
		{Name: "skill-objects", Hook: func(nowMs int64) []simulation.DivisionFrames {
			viewStep := game.items.Steps.Begin("skillObjectSessions")
			sessions := sessionViews(ticker.Source)
			viewStep.End()
			return game.items.AdvanceSkillObjects(nowMs, sessions)
		}},
		// Drops enter and leave each scene with its range (#617).
		{Name: "ground-scope", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.items.AdvanceGroundScope(nowMs, sessionViews(ticker.Source), ticker.Source.(*worldsession.Bridge).SceneSession)
			return nil
		}},
		// A marked player's moves reach its hunter out of sight (hntp).
		{Name: "hunting-points", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.items.AdvanceHuntingPoints(nowMs, sessionViews(ticker.Source))
		}},
		{Name: "quest-markers", Hook: game.questMarkerTick()},
		// The Academy cumulated-buff windows count down on the minute
		// pulse (#2270); the runtime gates itself to the native cadence.
		{Name: "academy-buff-pulse", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.mentorInvites.BuffPulse(nowMs)
			return nil
		}},
		{Name: "parties", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.parties.ExpireInvitations(nowMs)
			game.matches.ExpireJoinRequests(nowMs)
			return game.parties.MemberUpdates(sessionViews(ticker.Source), nowMs)
		}},
		// The fortress war's schedule edges run on the mission clock.
		{Name: "siege", Hook: game.siege.Tick},
		{Name: "guild-wars", Hook: game.guildWars.Tick},
		// Hunted GP lands once a set-aside reaches the native threshold
		// (issue #4051); sub-threshold remainders wait for more hunting (a
		// leave keeps them, natively) or session close.
		{Name: "guild-gp-accrual", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.gpAccrual.Drain()
			return nil
		}},
		// The job guilds' week closes on the mission clock (jobrank.go).
		{Name: "job-week", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.items.JobWeekTick(game.divisionID, nowMs)
			return nil
		}},
		// Port-only (#2675): the periodic time-online credit; the
		// session-close credit in sessionClosed covers the tail.
		{Name: "online-credit", Hook: func(nowMs int64) []simulation.DivisionFrames {
			if nowMs < nextOnlineCreditMs {
				return nil
			}
			nextOnlineCreditMs = nowMs + onlineCreditPassMs
			game.creditOnlineSessions(sessionViews(ticker.Source), nowMs)
			return nil
		}},
	}
	// Port-only: every client learns each online player's Blue Berserk level (body
	// colour and title); the runtime paces the push, and a native shard sends nothing.
	hooks = append(hooks, simulation.NamedTickHook{Name: "hwan-levels", Hook: func(nowMs int64) []simulation.DivisionFrames {
		frames := game.items.HwanRosterFrames(game.divisionID, sessionViews(ticker.Source), nowMs)
		if len(frames) != 0 {
			ticker.Push.PushToDivision(game.divisionID, frames, "")
		}
		return nil
	}})
	// Port-only (berserklook.go): and whose Berserk wears a panda, a penguin or
	// a white tiger. Off sends nothing.
	hooks = append(hooks, simulation.NamedTickHook{Name: "berserk-looks", Hook: func(nowMs int64) []simulation.DivisionFrames {
		frames := game.items.BerserkLookRosterFrames(game.divisionID, func() []simulation.SessionView {
			return sessionViews(ticker.Source)
		}, nowMs)
		if len(frames) != 0 {
			ticker.Push.PushToDivision(game.divisionID, frames, "")
		}
		return nil
	}})
	// Port-only (#3533): the EventBot host's rounds run on the mission
	// clock. Off installs no hook and nothing is ever announced.
	if game.eventBot != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "event-bot", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.eventBot.Tick(time.UnixMilli(nowMs))
			return nil
		}})
		// Hide & Seek's world check (#3536): no-op until a hider is live.
		hooks = append(hooks, simulation.NamedTickHook{Name: "event-bot-seek", Hook: func(nowMs int64) []simulation.DivisionFrames {
			game.eventSeekTick(nowMs)
			return nil
		}})
	}
	// Port-only (#3529, SRO_CONSIGNMENT): gold a market sale owes a
	// character reaches it once it is in the world (action market.go).
	// Off installs no hook.
	if market.FromEnv() {
		hooks = append(hooks, simulation.NamedTickHook{Name: "market-proceeds", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.items.MarketProceedsTick(game.divisionID, func() []simulation.SessionView {
				return sessionViews(ticker.Source)
			}, nowMs)
		}})
	}
	// Native/off installs no hook and takes no extra session snapshots.
	if game.betaSilk != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "beta-silk", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.betaSilkTick(ticker, nowMs)
		}})
	}
	// Port-only (#2958): the division's clients learn which transports
	// carry a 5-star caravan, for the nameplate star; the runtime paces
	// and gates the push itself.
	if game.items.TradeTiers {
		hooks = append(hooks, simulation.NamedTickHook{Name: "caravan-stars", Hook: func(nowMs int64) []simulation.DivisionFrames {
			frames := game.items.CaravanStarFrames(game.divisionID, sessionViews(ticker.Source), game.caravanActors, nowMs)
			if len(frames) != 0 {
				ticker.Push.PushToDivision(game.divisionID, frames, "")
			}
			return nil
		}})
	}
	// Port-only (#3358): the shown Contributor roster; the registry
	// paces the pass and sends only what changed or who is new.
	if game.contributors != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "contributor-titles", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.contributorRosterTick(ticker, nowMs)
		}})
	}
	if leaderboardTitlesEnabled() {
		hooks = append(hooks, game.awardsHook(func() *simulation.Ticker { return ticker }))
	}
	// Port-only, custom (SRO_SERVER_MISSIONS): the Server Mission Engine's
	// step (wiring_servermission.go); none while off.
	hooks = append(hooks, serverMissionHooks(game.serverMissions)...)
	hooks = append(hooks, fireworkHooks(game.fireworks)...)
	// Port-only (SRO_ACTIVITY_HONOR): Activity Honor schedule and its
	// one buff reconcile per evaluation (wiring_honor.go).
	if game.honorEngine != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "activity-honor", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.activityHonorTick(ticker, nowMs)
		}})
	}
	// Port-only (#3530): the Job Honor ranking feed's snapshots; the
	// service paces the pass and sends only what changed.
	if game.honorFeed != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "job-honor", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.jobHonorTick(ticker, nowMs)
		}})
		// Port-only (#3530): the hourly hot route announcement.
		hooks = append(hooks, simulation.NamedTickHook{Name: "hot-route", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.hotRouteTick(ticker, nowMs)
		}})
		// Port-only (#3530): the tier's Academy honor buff convergence.
		hooks = append(hooks, simulation.NamedTickHook{Name: "job-honor-buffs", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.honorBuffTick(ticker, nowMs)
		}})
		// Port-only (#3530): the tier titles' roster.
		hooks = append(hooks, simulation.NamedTickHook{Name: "job-honor-tiers", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.jobHonorTierTick(ticker, nowMs)
		}})
	}
	// Port-only (#3255): the attendance calendar's snapshots; the
	// service paces the pass and sends only what changed.
	if game.attendanceFeed != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "attendance", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.attendanceTick(ticker, nowMs)
		}})
	}
	// Port-only (#3531): the Unique Status feed's snapshots and
	// updates; the service paces the pass itself.
	if game.uniqueStatus != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "unique-status", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.uniqueStatusTick(ticker, nowMs)
		}})
	}
	if game.items.BoatSurface != nil {
		var nextFleet int64
		hooks = append(hooks, simulation.NamedTickHook{Name: "ferry-boats", Hook: func(nowMs int64) []simulation.DivisionFrames {
			if nowMs < nextFleet {
				return nil
			}
			nextFleet = nowMs + 100
			return game.items.AdvanceBoats(game.divisionID, nowMs, sessionViews(ticker.Source))
		}})
	}
	if game.caravanAgents != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "caravan-ai", Hook: func(nowMs int64) []simulation.DivisionFrames {
			return game.caravanAgentsTick(ticker, nowMs)
		}})
	}
	if game.items.FlagWarActors != nil {
		hooks = append(hooks, simulation.NamedTickHook{Name: "flagwar-ai", Hook: func(now int64) []simulation.DivisionFrames { game.publishFlagWarActors(ticker, now); return nil }})
	}
	ticker = worldsession.NewTicker(game.hub, game.items.NpcRoster, hooks...)
	// Port-only (killstats.go): online time accrues to the entered
	// characters only - the session views at each accrual instant,
	// never the division roster of everyone who exists (#2479).
	if game.items.KillStats {
		game.items.OnlineSessions = func() []simulation.SessionView {
			return sessionViews(ticker.Source)
		}
	}
	ticker.Source.(*worldsession.Bridge).PopulationLease = game.items.CharacterPopulationLease
	// Quest gates and static world NPCs join their world's NPC scope pass.
	ticker.WorldNpcs = game.items.WorldNpcs
	// A seasonal look (Santa So-Ok, port-only) changes which reference
	// the static roster spawns under for its window.
	if look, ok := game.deps.NpcSpawns.Looks.Look(); ok && look.RefObjID != 0 {
		spawns := game.deps.NpcSpawns
		ticker.RosterAt = func(nowMs int64) []simulation.NpcDef {
			return spawns.RosterAt(time.UnixMilli(nowMs))
		}
	}
	ticker.BeforeHooks = []simulation.NamedTickHook{{Name: "monster-actions", Hook: game.items.MonsterActionTickHook()}}
	// A peer's spawn row is preceded by the item references it names (#340).
	ticker.ItemReferences = peerReferences.Frames
	game.deps.SceneItemReferences = peerReferences != nil
	// Port-only, custom (SRO_REPLAY_SNAPSHOT): the developer replay
	// recorder's Record press (wiring_replay.go).
	if worldsession.ReplaySnapshotFromEnv() {
		worldsession.EnableReplaySnapshots(game.hub, ticker, game.replaySnapshotEntry())
	}
	// A GM-invisible character spawns for its current party only (#4122):
	// the division's parties as member-gid groups for the peer leg.
	ticker.Parties = func(division string) []simulation.PeerParty {
		var out []simulation.PeerParty
		for _, p := range game.parties.Registry().RewardSnapshots(division) {
			row := simulation.PeerParty{Order: p.ObjectOrder}
			for _, m := range p.Members {
				row.Members = append(row.Members, m.MemberID)
			}
			out = append(out, row)
		}
		return out
	}
	// A deadlocked tick dumps its stacks and exits for the supervisor to
	// restart (tick_watchdog.go); the dumps sit beside the authority store.
	ticker.StallExit = simulation.TickStallExitFromEnv()
	ticker.StallDumpDir = os.Getenv(simulation.EnvTickStallDumpDir)
	if ticker.StallDumpDir == "" {
		ticker.StallDumpDir = filepath.Join(".state", "stall-dumps")
		if dir := store.DirFromEnv(); dir != "" {
			ticker.StallDumpDir = filepath.Join(dir, "stall-dumps")
		}
	}
	log.Infof("simulation: a tick stuck %v dumps to %s and exits for restart (%s, 0 = never)", ticker.StallExit, ticker.StallDumpDir, simulation.EnvTickStallExit)
	game.wirePlayerMap(ticker, simulation.BetaPlayerMapEnabled())
	if game.deps.MonsterState != nil {
		navigation := &simulation.NavigationMetrics{}
		game.hub.SetNavigationMetrics(navigation.Snapshot)
		// The leg census publishes its own block beside navigation's (#3119).
		game.hub.SetMonsterLegMetrics(navigation.LegSnapshot)
		// The mover's routes come from the plane that owns the
		// region: the open-terrain search outdoors, the cave's
		// region route inside a dungeon floor (#1645/#1646).
		planes := game.planes
		// The doorway rule is bound once for the shard: PlanPathFromWorld
		// copies it and names the actor's world, so a leg allocates no
		// closure (the caravan tick budget measures this path).
		var gateRule simulation.GateRule
		if game.items != nil {
			gateRule = game.items.GateRule(game.divisionID)
		}
		ticker.Monsters = &simulation.MonsterMoverOps{
			Navigation: navigation,
			Monsters:   game.deps.MonsterState,
			// TacticsFor stays unset: the step then resolves through
			// monster.ResolveTactics, the resolver the scheduler's idle
			// due mirrors (idleBehaviorDue). A replacement here would
			// put every idle monster back on the conservative wake.
			// #1695: live heights come from the plane that owns the
			// region (the deck/cave-floor surface nearest the caller),
			// not the bare terrain sampler.
			GroundHeight: func(pose monster.Pose) (float64, bool) {
				return planes.For(pose.RegionID).HeightAt(simulation.Spawn{
					RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z,
				})
			},
			PlanPath:     game.water.PlanMonsterPath,
			PlanPathFrom: game.water.PlanMonsterPathFrom,
			// The actor's gateway rule needs the population's instance
			// world: a shut gate blocks that layer's AI, not another's
			// (event_zone_gate.go, movement). The rule value is copied per
			// plan; no closure is built here.
			PlanPathFromWorld: func(world instance.ID, from monster.Pose, fromOwner simulation.NavOwner, goal monster.Pose) *monster.NavigationPath {
				rule := gateRule
				rule.Mover = simulation.GateMover{World: world}
				return game.water.PlanMonsterPathFromGated(from, fromOwner, goal, rule)
			},
			PlanRoute: func(from monster.Pose, fromOwner simulation.NavOwner, goal monster.Pose) *monster.NavigationRoute {
				plane, ok := planes.Between(from.RegionID, goal.RegionID)
				if !ok {
					// No plane owns a route across the outdoor/cave
					// boundary: the mover waits and replans, as it
					// does for any unresolved route.
					return monster.UnresolvedNavigationRoute(goal, monster.NavigationRouteBlocked)
				}
				return plane.NextWaypoint(from, fromOwner, goal)
			},
			// The homing budget's global search, through the same
			// plane gate: a plane with no global search (the caves)
			// answers nil and the mover keeps its wait (#4124).
			PlanGlobalRoute: func(from monster.Pose, fromOwner simulation.NavOwner, goal monster.Pose) *monster.NavigationRoute {
				plane, ok := planes.Between(from.RegionID, goal.RegionID)
				if !ok {
					return monster.UnresolvedNavigationRoute(goal, monster.NavigationRouteBlocked)
				}
				return plane.GlobalRoute(from, fromOwner, goal)
			},
			// The failed-route memo may answer a retry only where the
			// plane's routes are pure (#1820 part B).
			RouteMemo: func(from, goal monster.Pose) bool {
				plane, ok := planes.Between(from.RegionID, goal.RegionID)
				return ok && plane.PureRoutes()
			},
			// Slow-leg attribution diffs this per leg; a nonzero delta
			// is a first-use load the boot preload missed (#1820 C).
			NavCacheMisses: game.water.NavCacheMisses,
			MessageBlockAt: game.water.MessageBlockAt,
			Rand:           rand.Float64,
			AttackPlan:     game.items.MonsterAttackPlan,
			SummonPlan:     game.items.MonsterSummonPlan,
			RunAction:      game.items.RunMonsterAction,
			// The Bard's Noise: the acquisition scan reads each player's
			// first-attack protection from the effect owner.
			FirstAttackGuard: game.items.FirstAttackGuard,
			// The stone curse: a petrified player is refused by the native
			// mob target checks (they read char+0xC44).
			PlayerStoneCursed: game.items.PlayerStoneCursed,
			// Port-only, custom: a ranked duel's fighter is hidden from
			// every monster (SRO_PVP_QUEUE).
			PlayerSealed: game.items.PlayerSealedFromMonsters,
			// Fortress guards and tablet monsters judge players by their
			// owner guild (target selector 5).
			SiegeObjectHostile: game.items.SiegeObjectHostile,
			// And the enemy guild's siege objects at fortress war (#5095).
			SiegeObjectHostileMonster: game.items.SiegeObjectHostileMonster,
			// The server's target picker: a candidate player's companions are weighed with it.
			Companions: game.items.CompanionTargets,
		}
		if game.caravanAgents != nil || game.items.FlagWarActors != nil {
			ticker.Monsters.ServerCombatants = func() []simulation.SessionSnapshot {
				return append(game.caravanCombatants(), game.items.FlagWarCombatants(game.divisionID)...)
			}
			ticker.RuntimeObject = func(gid uint32) bool {
				return game.caravanObject(gid) || game.items.FlagWarObject(game.divisionID, gid)
			}
		}
		// Port-only, not native: the monster leg's worker pool
		// (#2205). Unset keeps the serial leg; the pool only changes
		// which goroutine plans, never what commits.
		ticker.Monsters.LegWorkers = simulation.MonsterLegWorkersFromEnv()
		if ticker.Monsters.LegWorkers >= 1 {
			log.Infof(
				"simulation: monster leg worker pool ON, up to %d workers (%s)",
				ticker.Monsters.LegWorkers, simulation.EnvMonsterLegWorkers,
			)
		}
		log.Infof(
			"simulation: monster mover wired with %d template nest row(s)",
			game.deps.MonsterState.TemplateSize(),
		)
	}

	return ticker
}

/*
================
sessionViews

The hooks' light session views: the bridge builds them without the peer
presentation (worldsession.Bridge.SnapshotSessionViews); any other source
is viewed through its full snapshots.
================
*/
func sessionViews(source simulation.SessionSource) []simulation.SessionView {
	if viewer, ok := source.(interface {
		SnapshotSessionViews() []simulation.SessionView
	}); ok {
		return viewer.SnapshotSessionViews()
	}
	snaps := source.SnapshotSessions()
	views := make([]simulation.SessionView, len(snaps))
	for i := range snaps {
		views[i] = snaps[i].View()
	}
	return views
}

/*
================
installEnterWorldVerifier
================
*/
func installEnterWorldVerifier(
	hub *transport.Hub,
	ownedShardID string,
	secret []byte,
	api *agentapi.API,
) error {
	if ownedShardID == "" {
		return fmt.Errorf("EnterWorld authentication: worker shard id is required")
	}
	if err := auth.ValidateSecret(secret); err != nil {
		return fmt.Errorf("EnterWorld authentication: %w", err)
	}
	verifier := auth.Verifier(secret, time.Now)
	if api != nil {
		verifier = api.WrapEnterWorldVerifier(verifier)
	}
	hub.SetEnterWorldAuth(enterWorldVerifierForShard(ownedShardID, verifier))
	log.Info("transport: EnterWorld verifier uses a process-local one-use key")
	return nil
}

/*
================
installTransportAdmissionVerifier
================
*/
func installTransportAdmissionVerifier(
	hub *transport.Hub,
	ownedShardID string,
	secret []byte,
	api *agentapi.API,
) error {
	if ownedShardID == "" {
		return fmt.Errorf("transport admission: worker shard id is required")
	}
	if err := auth.ValidateSecret(secret); err != nil {
		return fmt.Errorf("transport admission: %w", err)
	}
	ledger := auth.NewTransportAdmissionLedger(secret, time.Now)
	verify := ledger.Verify
	if api != nil {
		verify = api.WrapTransportAdmissionVerifier(verify)
	}
	hub.SetHelloCommitAuth(func(token []byte) (transport.AdmissionIdentity, func() error, error) {
		claims, err := verify(string(token))
		if err != nil {
			return transport.AdmissionIdentity{}, nil, err
		}
		if claims.ShardID != ownedShardID {
			return transport.AdmissionIdentity{}, nil, fmt.Errorf(
				"transport admission shard %q does not match worker %q",
				claims.ShardID,
				ownedShardID,
			)
		}
		commit := func() error {
			// A revocation landing between HELLO and WELCOME still
			// refuses: the check rides the commit, not only the verify.
			if api != nil && api.TicketRevoked(string(token)) {
				return auth.ErrTransportAdmissionExpired
			}
			return ledger.Consume(string(token))
		}
		return transport.AdmissionIdentity{
			AccountID: claims.AccountID,
			ShardID:   claims.ShardID,
		}, commit, nil
	})
	log.Info("transport: authenticated HELLO verifier uses a process-local one-use key, consumed at WELCOME")
	return nil
}

/*
================
enterWorldVerifierForShard
================
*/
func enterWorldVerifierForShard(
	ownedShardID string,
	verifier auth.VerifyFunc,
) transport.EnterWorldAuthFunc {
	return func(session *transport.Session, enter transport.EnterWorld) (bool, uint32) {
		if session != nil && session.Evicted() {
			return false, auth.DenyCodeUnauthorized
		}
		if enter.Division != ownedShardID {
			log.WithFields(log.Fields{
				"workerShard": ownedShardID,
				"division":    enter.Division,
				"character":   enter.CharName,
			}).Warn("auth: EnterWorld refused for foreign shard")
			return false, auth.DenyCodeUnauthorized
		}
		err := verifier(string(enter.AuthToken), enter.Division, enter.CharName)
		if err == nil {
			return true, 0
		}
		log.WithFields(log.Fields{
			"division":  enter.Division,
			"character": enter.CharName,
			"reason":    err,
		}).Warn("auth: EnterWorld token refused")
		return false, auth.DenyCodeUnauthorized
	}
}

/*
================
wirePlayerMap

The beta world map roster (SRO_BETA_PLAYER_MAP): unsuited players see each other.
Only unsuited GMs also see AI hunters and thieves. From #4524 the caravans turned this leg off and sent the roster
to GM sessions alone, so no player saw anyone on the map.
================
*/
func (game *gameplayPlane) wirePlayerMap(ticker *simulation.Ticker, enabled bool) {
	ticker.PlayerMap = enabled
	if !enabled {
		return
	}
	log.Infof("simulation: beta world map roster ON (%s)", simulation.EnvBetaPlayerMap)
	if game.caravanAgents == nil || !game.caravanAgents.Enabled() {
		return
	}
	ticker.PlayerMapGM = game.characterIsGM
	ticker.PlayerMapAgents = game.caravanMapAgents
	log.Infof("simulation: unsuited GM maps also show AI hunters and thieves (%s)", simulation.EnvBetaPlayerMap)
}
