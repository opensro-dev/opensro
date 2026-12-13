/*
===========================================================================

wiring_caravanai.go - AI Caravan & Thief agent composition on this shard

Port-only, not native (SRO_AI_CARAVANS). When enabled, wires the AI Caravan
& Thief runtime (internal/game/caravanai) to the shard's SQLite authority
store for bounded Grudge & Trust memories and route danger heatmaps, and
steps the Jangan <-> Donwhang <-> Hotan caravan roster on the mission clock.
With the flag off nothing opens, no hook installs, and native behaviour is
unchanged.

===========================================================================
*/
package main

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

// caravanSightRange is how far an agent notices another agent or a
// player, in world units.
const caravanSightRange = 320

/*
================
caravanRuntimeState

Port-only caravan state belongs with its feature wiring.
================
*/
type caravanRuntimeState struct {
	caravanSkills     map[string][]uint32
	caravanRessSkill  map[string]uint32
	caravanImbueSkill map[string]uint32
	caravanUpkeepAtMs map[string]int64
	caravanAttackAt   map[string]int64
	caravanAgents     *caravanai.Runtime
	caravanNextStepMs int64
	caravanActors     []*enterworld.Character
	// caravanObjects holds every actor's and transport's gid, filled once
	// at boot with caravanActors (caravanObject).
	caravanObjects      map[uint32]bool
	caravanMapAtMs      int64
	caravanMoving       map[string]bool
	caravanMode         map[string]uint8
	caravanMovePub      map[string]caravanMovePublish
	caravanPubSpeed     map[string]float32
	caravanLook         map[string]bool
	caravanSpeedAtMs    map[string]int64
	caravanSpeedRefused map[string]bool
	caravanSpeedSeen    bool
	caravanLootAtMs     map[string]int64
	caravanLootSeen     map[string]uint32
	// caravanLootRefused: ground items an agent's pickup was refused, by
	// agent then gid, until when it leaves them alone (a full bag, a
	// spot it cannot stand on).
	caravanLootRefused map[string]map[uint32]int64
	caravanGround      []grounditem.Item
	caravanGroundAtMs  int64
	caravanRosterSnap  []caravanai.AgentUnit
	// caravanPreyAt is this pass's entered players and where they
	// stand, read once (caravanPreyCandidates); caravanPreyStale
	// marks it for a re-read after any agent acted.
	caravanPreyAt    []caravanPreyCandidate
	caravanPreyStale bool
	// caravanViewers is where this pass's outdoor players in the default
	// world stand, read once (caravanViewerPositions); caravanFarDueMs is
	// when each resting agent steps next (caravanAgentResting), and
	// caravanQuietDueMs when the hook next runs with nobody outdoors
	// (caravanQuiet).
	caravanViewers        []caravanai.Waypoint
	caravanFarDueMs       map[string]int64
	caravanQuietDueMs     int64
	caravanChords         map[string]*caravanChord
	caravanRoads          map[string]*caravanRoad
	caravanRoadBudget     int
	caravanRoadShare      int
	caravanRoadReserve    int
	caravanRoadBudgeted   bool
	caravanRoadActive     map[string]bool
	caravanRepaired       map[string]bool
	caravanThreatCache    map[string]caravanThreatMemo
	caravanIgnoredThreats map[string]map[uint32]int64
	caravanThiefReturning map[string]bool
	// caravanLeadSent is the lead state last pushed to each hirer (by
	// lowercase name): its session and body.
	caravanLeadSent  map[string]caravanLeadPush
	caravanChatMu    sync.Mutex
	caravanChatLines []caravanChatLine
}

type caravanLeadPush struct {
	session string
	body    string
}

type caravanChatLine struct {
	gid  uint32
	text string
}

const (
	caravanStepIntervalMs int64 = 100
)

/*
================
wireCaravanAgents

Called from wireJobRules at GameWorld boot. Reads SRO_AI_CARAVANS and
SRO_AGENT_BRAIN; when enabled, constructs the runtime over the shard's
persistent store and initializes the Jangan-Donwhang-Hotan agent roster.
================
*/
func (game *gameplayPlane) wireCaravanAgents() {
	cfg := caravanai.ConfigFromEnv()
	if !cfg.Enabled {
		return
	}
	if cfg.RefusedLLMURL != "" {
		// The LLM brain may only reach a model on this host (config.go).
		log.Warnf("job: %s is not a loopback URL; AI caravan agents use the hardcoded brain", caravanai.EnvAgentLLMURL)
	}
	if cfg.RefusedHireFee != "" {
		log.Warnf("job: %s=%q is not a whole 1..%d; AI caravan hires cost the default %d gold",
			caravanai.EnvHireFee, cfg.RefusedHireFee, caravanai.MaxHireFeeGold, caravanai.DefaultHireFeeGold)
	}
	var memStore caravanai.MemoryStore
	if s, ok := game.deps.Characters.(caravanai.MemoryStore); ok {
		memStore = s
	}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		log.WithError(err).Error("AI caravan highway disabled")
		return
	}
	// The daily paid-escort cap's ledger (layout 17): the character
	// store implements it; a store without it caps per process only.
	var dayStore caravanai.EscortDayStore
	if s, ok := game.deps.Characters.(caravanai.EscortDayStore); ok {
		dayStore = s
	}
	var lastHireExp sync.Map
	rt := caravanai.NewRuntime(cfg, memStore, dayStore, caravanai.WorldHooks{
		Move: game.caravanMove, Player: game.caravanPlayer, Heal: game.items.HealServerActor,
		Casting: game.items.ServerActorCasting,
		Ferry:   game.caravanFerry, FollowFerry: game.caravanFollowFerry,
		OnHireFee: game.caravanHireFee, OnHirePayout: game.caravanHirePayout,
		OnHireJobExp: func(division, playerName string, exp int64) bool {
			if game.caravanHireJobExp(division, playerName, domain.JobTrader, exp) {
				lastHireExp.Store(division+":"+strings.ToLower(playerName), exp)
				return true
			}
			return false
		},
		UseItem: game.caravanUseItem,
		PickUp:  game.caravanPickUp,
		// Hired goods are priced and sold like a player's own load.
		StarGoods: game.items.ServerActorStarGoods,
		CargoSale: func(division, agentName string, town caravanai.TownID) (int64, bool) {
			shop, ok := caravanShopCodename[town]
			if !ok {
				return 0, false
			}
			return game.items.ServerActorCargoSale(division, agentName, shop)
		},
		CargoSaleReward: func(division, agentName string, town caravanai.TownID) (int64, int64, bool) {
			shop, ok := caravanShopCodename[town]
			if !ok {
				return 0, 0, false
			}
			return game.items.ServerActorCargoSaleReward(division, agentName, shop)
		},
		OnContractFormed: func(division, playerName, agentName string) {
			if game.parties != nil {
				game.parties.InvitePlayerFromRuntimeActor(division, agentName, playerName)
			}
		},
		OnHireNotice: game.caravanNotice,
		OnHireEnded: func(division, playerName, agentName string, end caravanai.HireEnd, gold int64) {
			if game.parties != nil {
				game.parties.RemoveRuntimeActor(division, agentName)
			}
			if c := game.deps.CharacterByName(division, agentName); c != nil && c.Job.Type == domain.JobThief &&
				!game.items.ServerActorHasTransportGoods(division, agentName) {
				delete(game.caravanThiefReturning, agentName)
				frames := game.items.ServerActorDismissTransport(division, agentName)
				if len(frames) > 0 && game.items.PushDivisionPeerFrames != nil {
					game.items.PushDivisionPeerFrames(division, agentName, frames)
				}
				game.syncCaravanRunSpeed(c, nil, game.items.ServerActorMovementBuff(division, agentName))
			}
			var grantedExp int64
			if v, loaded := lastHireExp.LoadAndDelete(division + ":" + strings.ToLower(playerName)); loaded {
				grantedExp, _ = v.(int64)
			}
			name := caravanai.DisplayName(agentName)
			text := fmt.Sprintf("%s's hire has %s.", name, end)
			switch {
			case gold > 0 && grantedExp > 0 && end == caravanai.HireCompleted:
				text = fmt.Sprintf("%s sold the goods: %s gold and %s job EXP paid to you.", name, caravanai.GoldText(gold), caravanai.GoldText(grantedExp))
			case gold > 0 && end == caravanai.HireCompleted:
				text = fmt.Sprintf("%s sold the goods: %s gold paid to you.", name, caravanai.GoldText(gold))
			case gold > 0:
				text = fmt.Sprintf("%s's hire has %s: %s gold for the goods paid back.", name, end, caravanai.GoldText(gold))
			}
			game.caravanNotice(division, playerName, text)
		},
		OnContractReward: game.caravanEscortReward,
		OnParleyCargoDrop: func(division, name string, _ uint16, _, _, _ float32, stacks int, _ int64) {
			frames := game.items.DropServerActorCargo(division, name, stacks)
			if c := game.deps.CharacterByName(division, name); c != nil {
				game.items.PushDivisionPeerFrames(division, name, frames)
			}
		},
		OnAgentChat: func(division, agentName string, regionID uint16, message string) {
			log.WithFields(log.Fields{
				"division": division,
				"agent":    agentName,
				"region":   regionID,
			}).Debugf("caravan-ai chat: %s", message)
			if c := game.deps.CharacterByName(division, agentName); c != nil && game.hub != nil {
				game.caravanChatMu.Lock()
				game.caravanChatLines = append(game.caravanChatLines, caravanChatLine{gid: enterworld.ObjectIDForCharacter(c), text: message})
				game.caravanChatMu.Unlock()
			}
		},
	})
	rt.EnsureDivisionRoster(game.divisionID)
	game.caravanAgents = rt
	if err := game.initCaravanActors(); err != nil {
		log.WithError(err).Error("caravan actors disabled: invalid roster")
		_ = rt.Close()
		game.caravanAgents = nil
		return
	}
	if game.parties != nil {
		game.parties.CanPartyWithRuntimeActor = rt.IsContractPartner
	}
	if game.items != nil {
		game.items.CaravanHire = game.caravanHireRequest
		game.items.CaravanHireLabel = func(divisionID string, _ *enterworld.Character, npcCodename string) string {
			return game.caravanHireLabel(npcCodename)
		}
		game.items.CaravanTransportStepDown = true
	}
	log.Infof(
		"job: AI caravan & thief agents ON (%s, %s=%s, highway=Jangan-Donwhang-Hotan)",
		caravanai.EnvAICaravans,
		caravanai.EnvAgentBrain,
		cfg.BrainMode,
	)
}

/*
================
wireCaravanChat

Connects roster, memory and escort chat commands once
the chat runtime is registered.
================
*/
func (game *gameplayPlane) wireCaravanChat() {
	if game.caravanAgents == nil || game.chat == nil {
		return
	}
	game.chat.CaravanCommand = func(divisionID, playerName string, playerJob uint8, message string) (string, bool) {
		fields := strings.Fields(message)
		if len(fields) == 0 {
			return "", false
		}
		switch strings.ToLower(fields[0]) {
		case "!caravans", "!caravan", "!accept", "!hire", "!memory", "!attack", "!leed", "!lead", "!dismiss", "!grandcaravan", "!caravandebug":
		default:
			return "", false
		}
		c := game.deps.CharacterByName(divisionID, playerName)
		if c == nil {
			return "Character unavailable.", true
		}
		nowMs := time.Now().UnixMilli()
		admitted := game.deps.Update(c, "caravan command", func() bool {
			if nowMs-c.CaravanCommandAtMs < 1000 {
				return false
			}
			c.CaravanCommandAtMs = nowMs
			playerJob = enterworld.DressedJob(c)
			return true
		})
		if !admitted {
			return "Wait a second before another caravan command.", true
		}
		if strings.EqualFold(fields[0], "!caravandebug") {
			// GM only: the live state of the speaker's hires, one line each.
			gm := false
			game.deps.Read(divisionID, func() { gm = c.GMPrivilege })
			if !gm {
				return "", false
			}
			return game.caravanAgents.DebugHires(divisionID, playerName), true
		}
		if strings.EqualFold(fields[0], "!grandcaravan") {
			// GM only: start the grand caravan muster now (testing and events).
			gm := false
			game.deps.Read(divisionID, func() { gm = c.GMPrivilege })
			if !gm {
				return "", false
			}
			if !game.caravanAgents.StartGrandCaravan(divisionID, nowMs) {
				return "A grand caravan is active or needs two available Traders and four Hunters.", true
			}
			return "Grand caravan mustering.", true
		}
		return game.caravanAgents.HandlePlayerCommand(divisionID, playerName, playerJob, message, nowMs)
	}
}

/*
================
caravanAgentsTick

Advances the shard's AI Caravan & Thief agents every 100ms on the
simulation clock, matching each agent against entered players in the same
region and pushing live World Map (M) markers to admin (GMPrivilege) sessions.
================
*/
func (game *gameplayPlane) caravanAgentsTick(ticker *simulation.Ticker, nowMs int64) []simulation.DivisionFrames {
	if game.caravanAgents == nil || !game.caravanAgents.Enabled() {
		return nil
	}
	if nowMs < game.caravanNextStepMs {
		return nil
	}
	game.caravanNextStepMs = nowMs + caravanStepIntervalMs

	views := sessionViews(ticker.Source)
	game.caravanViewers = game.caravanViewerPositions(views, nowMs)
	if game.caravanQuiet(nowMs) {
		return nil
	}
	var adminSessions []string
	var adminInArena map[string]bool
	var mapPlayers []wire.BetaMapPlayer
	// Which roster rows and GM viewers stand in a Battle Arena: the
	// arena keeps the retail map (simulation.PlayerMapRosters).
	var mapInArena []bool

	for _, view := range views {
		if view.DivisionID != game.divisionID {
			continue
		}
		c := game.deps.CharacterByID(game.divisionID, view.CharacterID)
		if c == nil {
			continue
		}
		// The agents on the world map are an operator's test view: only GM
		// sessions get them, whatever SRO_BETA_PLAYER_MAP shows players.
		if c.GMPrivilege {
			adminSessions = append(adminSessions, view.SessionID)
			if adminInArena == nil {
				adminInArena = make(map[string]bool)
			}
			adminInArena[view.SessionID] = simulation.BattleArenaInstance(view.WorldInstance)
		}
	}
	needMapPush := nowMs >= game.caravanMapAtMs && len(adminSessions) > 0
	if needMapPush {
		for _, view := range views {
			if view.DivisionID != game.divisionID {
				continue
			}
			c := game.deps.CharacterByID(game.divisionID, view.CharacterID)
			if c == nil {
				continue
			}
			pose := view.World.LiveSpawnAt(nowMs)
			mapInArena = append(mapInArena, simulation.BattleArenaInstance(view.WorldInstance))
			mapPlayers = append(mapPlayers, wire.BetaMapPlayer{
				Gid:      simulation.PlayerObjectID(view.CharacterID),
				RegionID: pose.RegionID,
				X:        float32(pose.X),
				Z:        float32(pose.Z),
				Name:     c.Name,
			})
		}
	}

	// Party order decides which hired Trader leads; read here, outside the
	// AI lock, because the party runtime calls back into the AI runtime.
	if game.parties != nil {
		for _, hirer := range game.caravanAgents.Hirers(game.divisionID) {
			game.caravanAgents.SetPartyOrder(game.divisionID, hirer, game.parties.MemberNames(game.divisionID, hirer), nowMs)
		}
	}
	game.pushCaravanLeads(ticker, views)
	game.caravanRosterSnap = game.caravanAgents.SnapshotDivisionRosterInto(game.divisionID, game.caravanRosterSnap)
	game.caravanPreyStale = true
	roster := game.caravanRosterSnap
	ctx := context.Background()
	game.caravanRoadBudgeted = true
	game.planCaravanRoadTick()
	defer func() { game.caravanRoadBudgeted = false }()
	// Take queued chat before publishing actors so hires and teleports appear before their lines.
	game.caravanChatMu.Lock()
	chatLines := game.caravanChatLines
	game.caravanChatLines = nil
	game.caravanChatMu.Unlock()

	var outdoorBuf [64]*caravanai.AgentUnit
	outdoor := outdoorBuf[:0]
	for i := range roster {
		other := &roster[i]
		if other.RespawnPending || other.HP <= 0 {
			continue
		}
		if allowed, known := worldgeom.RegionPlayerCombat(other.RegionID); known && allowed {
			outdoor = append(outdoor, other)
		}
	}
	var nearbyBuf [24]caravanai.ObservedPlayer
	for i := range roster {
		unit := &roster[i]
		observed := game.caravanAgentObserved(unit)
		if game.caravanAgentResting(unit.Name, observed, nowMs) {
			if needMapPush && !unit.IsDead(nowMs) {
				mapPlayers = append(mapPlayers, caravanMapRow(i, unit))
				mapInArena = append(mapInArena, false)
			}
			continue
		}
		nearby := nearbyBuf[:0]
		leaderAt, hasLeader := game.caravanLeaderWaypoint(unit, roster)
		for _, other := range outdoor {
			if other.Name == unit.Name {
				continue
			}
			otherAt := caravanai.Waypoint{RegionID: other.RegionID, X: other.X, Z: other.Z}
			distance := float32(caravanai.WaypointDistance(caravanai.Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}, otherAt))
			leaderDist := float64(caravanSightRange) + 1
			if hasLeader && other.Role == caravanai.RoleThief {
				leaderDist = caravanai.WaypointDistance(leaderAt, otherAt)
			}
			if distance <= caravanSightRange || leaderDist <= caravanSightRange {
				nearby = append(nearby, caravanai.ObservedPlayer{
					Name:             other.Name,
					JobType:          caravanJob(other.Role),
					HPPercent:        caravanai.HPPercent(int64(other.HP), int64(other.MaxHP)),
					Distance:         distance,
					AttackingCaravan: leaderDist <= caravanAmbushProximity,
				})
			}
		}
		nearby = game.appendNearbyPrey(nearby, views, unit, leaderAt, hasLeader, nowMs)
		var mustRejoin, casting, castingKnown bool
		if i < len(game.caravanActors) {
			c := game.caravanActors[i]
			if unit.DeadUntilMs > 0 {
				game.items.ServerActorAcceptResurrection(game.divisionID, c.Name, nowMs)
			}
			obs := game.items.ObserveServerActor(game.divisionID, c, int64(unit.MaxHP), int64(unit.MaxMP))
			casting, castingKnown = obs.Casting, true
			mustRejoin = game.caravanAgents.ObserveActorPreStep(game.divisionID, c.Name, caravanai.ActorObservation{
				PlayerNearby:  observed,
				HP:            obs.HP,
				MP:            obs.MP,
				COSHP:         obs.COSHP,
				COSMaxHP:      obs.COSMaxHP,
				TransportLost: obs.TransportLost,
				HasCargo:      obs.HasCargo,
				ReturnPending: unit.Role == caravanai.RoleThief && (game.caravanThiefReturning[c.Name] || game.items.ServerActorReturnPending(game.divisionID, c.Name)),
			}, nowMs)
			if unit.Role == caravanai.RoleThief {
				if unit.IsDead(nowMs) {
					delete(game.caravanThiefReturning, c.Name)
				} else {
					denRegion := caravanai.TownWaypoint(caravanai.TownThiefDen).RegionID
					if game.caravanThiefReturning[c.Name] || unit.RegionID == denRegion {
						liveSpawn := game.items.LiveSpawnFor(game.divisionID, c)
						landed := caravanai.Waypoint{RegionID: liveSpawn.RegionID, X: float32(liveSpawn.X), Y: float32(liveSpawn.Y), Z: float32(liveSpawn.Z)}
						if game.caravanThiefReturning[c.Name] && liveSpawn.RegionID == denRegion {
							delete(game.caravanThiefReturning, c.Name)
							// An unhired Thief sells at once and moves on; a hired one
							// holds the haul for its hirer (caravanai thiefcargo.go).
							if game.caravanAgents.ThiefLandedInDen(game.divisionID, c.Name, landed, nowMs) {
								game.sellThiefHaul(c, "")
								game.caravanAgents.CompleteThiefDenReturn(game.divisionID, c.Name, landed, nowMs)
							}
						}
						if hirer, sell := game.caravanAgents.ThiefDenSale(game.divisionID, c.Name); sell {
							game.sellThiefHaul(c, hirer)
							if hirer == "" {
								game.caravanAgents.CompleteThiefDenReturn(game.divisionID, c.Name, landed, nowMs)
							}
						}
					}
				}
			}
			game.keepCaravanSpeed(c, unit, nowMs)
			game.keepCaravanFit(c, unit, nowMs)
			if !mustRejoin {
				game.showCaravanLoot(c, unit, nearby, nowMs)
			}
		} else {
			mustRejoin = game.caravanAgents.EscortMustRejoin(game.divisionID, unit.Name)
		}
		var npcGID uint32
		var npcAt caravanai.Waypoint
		// Idle agents stroll in town, where no monster reaches them: no scan.
		// A Hunter with an AI or player Thief in sight goes for the Thief
		// before any of the world's own monsters.
		if observed && !unit.IsDead(nowMs) && !mustRejoin && unit.State != caravanai.StateIdleInTown && unit.State != caravanai.StateRecruiting && !(unit.Role == caravanai.RoleHunter && thiefInSight(nearby)) {
			npcGID, npcAt = game.caravanNPCThreat(unit, nowMs)
		}
		decision, updatedVal, ok := game.caravanAgents.StepAgentTick(ctx, game.divisionID, unit.Name, nearby, npcGID != 0, casting, castingKnown, nowMs)
		updated := &updatedVal
		if !ok {
			updated = unit
		}
		deadNow := updated.IsDead(nowMs)
		if deadNow {
			casting = false
		} else if !castingKnown {
			casting = game.items.ServerActorCasting(game.divisionID, updated.Name)
		}
		if !deadNow && npcGID != 0 && !mustRejoin && !casting {
			engaged, stalled := game.caravanAgents.ApproachWorldThreatAt(game.divisionID, updated.Name, npcAt, nowMs)
			if engaged != nil {
				updated = engaged
			}
			if stalled {
				game.ignoreCaravanThreat(updated.Name, npcGID, nowMs+30_000)
				npcGID = 0
			}
		}
		if i < len(game.caravanActors) {
			c := game.caravanActors[i]
			game.publishCaravanActor(ticker, views, unit, updated, c, nowMs)
			if !deadNow && !casting && (updated.Role == caravanai.RoleTrader ||
				(updated.Role == caravanai.RoleThief && game.caravanThiefReturning[c.Name])) {
				game.publishCaravanAction(c, game.items.ServerActorRide(game.divisionID, c.Name, updated.State != caravanai.StateInCombat && updated.State != caravanai.StateParleying))
			}
			if !deadNow && npcGID != 0 && !mustRejoin {
				npcDist := caravanai.WaypointDistance(caravanai.Waypoint{RegionID: updated.RegionID, X: updated.X, Z: updated.Z}, npcAt)
				if caravanai.InCastRange(updated, npcDist) {
					game.publishCaravanAction(c, game.caravanCast(c, npcGID, nowMs))
				}
			} else if !deadNow && decision.Action == caravanai.ActionAttackTarget && !mustRejoin {
				if target := game.deps.CharacterByName(game.divisionID, decision.TargetName); target != nil {
					if game.caravanStrikeable(target) {
						tSpawn := game.items.LiveSpawnFor(game.divisionID, target)
						targetDist := caravanai.WaypointDistance(
							caravanai.Waypoint{RegionID: updated.RegionID, X: updated.X, Z: updated.Z},
							caravanai.Waypoint{RegionID: tSpawn.RegionID, X: float32(tSpawn.X), Z: float32(tSpawn.Z)},
						)
						if caravanai.InCastRange(updated, targetDist) {
							result := game.caravanCast(c, enterworld.ObjectIDForCharacter(target), nowMs)
							game.publishCaravanAction(c, result)
						}
					}
				}
			} else if !deadNow && !casting && !mustRejoin && updated.Role == caravanai.RoleHunter {
				if ressTarget, ressAt, ok := game.caravanAgents.ResurrectTarget(game.divisionID, updated.Name, nowMs); ok {
					if ressSkill := game.caravanRessSkill[c.Name]; ressSkill != 0 {
						dist := caravanai.WaypointDistance(caravanai.Waypoint{RegionID: updated.RegionID, X: updated.X, Z: updated.Z}, ressAt)
						if dist <= caravanai.ResurrectCastRange {
							if target := game.deps.CharacterByName(game.divisionID, ressTarget); target != nil {
								game.publishCaravanAction(c, game.caravanCastSkill(c, ressSkill, enterworld.ObjectIDForCharacter(target), nowMs))
							}
						}
					}
				}
			}
		}
		if needMapPush && !deadNow {
			mapPlayers = append(mapPlayers, caravanMapRow(i, updated))
			mapInArena = append(mapInArena, false)
		}
	}

	for _, line := range chatLines {
		action.BroadcastObservedFrames(game.hub, game.divisionID, 0, line.gid,
			[]wire.Frame{{Opcode: chat.OpChatBroadcast, Payload: chat.AgentChatPayload(line.gid, line.text)}})
	}

	if needMapPush && len(mapPlayers) > 0 {
		game.caravanMapAtMs = nowMs + 2000
		open, arena := simulation.PlayerMapRosters(mapPlayers, mapInArena)
		for _, sessionID := range adminSessions {
			payload := open
			if adminInArena[sessionID] {
				payload = arena
			}
			ticker.Push.PushToSession(sessionID, []simulation.Frame{{Opcode: wire.OpBetaPlayerMap, Payload: payload}})
		}
	}
	return nil
}

func formatCaravanTownName(town caravanai.TownID) string {
	switch town {
	case caravanai.TownJangan:
		return "Jangan"
	case caravanai.TownDonwhang:
		return "Donwhang"
	case caravanai.TownHotan:
		return "Hotan"
	case caravanai.TownThiefDen:
		return "Thief Den"
	default:
		return string(town)
	}
}

func formatCaravanMapLabel(u *caravanai.AgentUnit) string {
	if u.HiredBy != "" {
		return fmt.Sprintf("%s (Hired by %s)", u.Name, u.HiredBy)
	}
	if u.RunKind == caravanai.RunGrand {
		return fmt.Sprintf("%s (Grand caravan %s -> %s)", u.Name, formatCaravanTownName(u.OriginTown), formatCaravanTownName(u.DestTown))
	}
	switch u.Role {
	case caravanai.RoleTrader:
		if u.State == caravanai.StateIdleInTown || u.State == caravanai.StateRecruiting {
			return fmt.Sprintf("%s (%d* %s)", u.Name, u.CargoStars, formatCaravanTownName(u.OriginTown))
		}
		return fmt.Sprintf("%s (%d* %s -> %s)", u.Name, u.CargoStars, formatCaravanTownName(u.OriginTown), formatCaravanTownName(u.DestTown))
	case caravanai.RoleHunter:
		if u.State == caravanai.StateReinforcing && u.ReinforcingTrader != "" {
			return fmt.Sprintf("%s (Aiding %s)", u.Name, u.ReinforcingTrader)
		}
		if u.EscortingTrader != "" {
			return fmt.Sprintf("%s (Escorting %s)", u.Name, u.EscortingTrader)
		}
		if u.AvailableForHire {
			return fmt.Sprintf("%s (Hireable - %s)", u.Name, formatCaravanTownName(u.OriginTown))
		}
		return fmt.Sprintf("%s (Patrol)", u.Name)
	default:
		if u.AvailableForHire {
			return fmt.Sprintf("%s (Hireable - %s)", u.Name, formatCaravanTownName(u.OriginTown))
		}
		return fmt.Sprintf("%s (Thief - %s)", u.Name, formatCaravanTownName(u.OriginTown))
	}
}

// thiefInSight reports an AI or player Thief among the observed.
func thiefInSight(nearby []caravanai.ObservedPlayer) bool {
	for _, p := range nearby {
		if p.JobType == domain.JobThief && p.HPPercent > 0 {
			return true
		}
	}
	return false
}

/*
================
caravanUseItem / keepCaravanSpeed

Agents drink real potions from their bags (action.ServerActorUseItem),
seen by everyone around like a player's; and keep a 50% speed potion
running, which their own movement follows. A mounted Trader rides at the
transport's speed: the potion does not move a transport, as natively.
================
*/
func (game *gameplayPlane) caravanUseItem(division, name, codename string) bool {
	c := game.deps.CharacterByName(division, name)
	if c == nil {
		return false
	}
	result := game.items.ServerActorUseItem(division, name, codename)
	game.publishCaravanAction(c, result)
	return action.ItemUsed(result)
}

func (game *gameplayPlane) keepCaravanSpeed(c *enterworld.Character, unit *caravanai.AgentUnit, nowMs int64) {
	if unit.RespawnPending || unit.HP <= 0 || nowMs < game.caravanSpeedAtMs[c.Name] {
		return
	}
	if game.caravanSpeedAtMs == nil {
		game.caravanSpeedAtMs = make(map[string]int64)
	}
	lead := int64(0)
	if game.caravanSpeedAtMs[c.Name] == 0 && c.ID >= caravanActorIDBase {
		lead = ((c.ID - caravanActorIDBase) % 10) * 100
	}
	game.caravanSpeedAtMs[c.Name] = nowMs + 2000 - lead
	buffed := game.items.ServerActorMovementBuff(game.divisionID, c.Name)
	if !buffed {
		buffed = game.caravanUseItem(game.divisionID, c.Name, caravanai.SpeedPotionItem)
		switch {
		case !buffed && !game.caravanSpeedRefused[c.Name]:
			if game.caravanSpeedRefused == nil {
				game.caravanSpeedRefused = make(map[string]bool)
			}
			game.caravanSpeedRefused[c.Name] = true
			log.Warnf("caravan-ai: %s could not drink %s", c.Name, caravanai.SpeedPotionItem)
		case buffed && !game.caravanSpeedSeen:
			game.caravanSpeedSeen = true
			log.Infof("caravan-ai: agents keep %s running (first: %s)", caravanai.SpeedPotionItem, c.Name)
		}
	}
	game.syncCaravanRunSpeed(c, unit, buffed)
}

/*
================
syncCaravanRunSpeed

Projects an actor's live movement speed into caravanai immediately: whenever
an actor has a summoned transport (Trader or Thief), it moves at the
transport's speed and never at the 50% speed potion's 75.
================
*/
func (game *gameplayPlane) syncCaravanRunSpeed(c *enterworld.Character, unit *caravanai.AgentUnit, buffed bool) {
	if c == nil || game.caravanAgents == nil {
		return
	}
	hasTransport := false
	game.deps.Read(game.divisionID, func() {
		hasTransport = c.ActiveCOS != nil
	})
	run, factor := game.caravanRunSpeed(c), float32(1)
	if buffed && !hasTransport {
		// The potion's speed (the client's committed speed); a Hunter's
		// own 75 is already that fast. Any actor leading or riding a
		// transport moves at the transport's speed instead.
		run, factor = max(run, simulation.RunSpeed*caravanai.SpeedPotionFactor), caravanai.SpeedPotionFactor
	}
	if unit == nil || run != unit.RunSpeed {
		game.caravanAgents.SetRunSpeed(game.divisionID, c.Name, run, factor)
		if unit != nil {
			unit.RunSpeed = run
		}
	}
}

/*
================
showCaravanLoot / caravanPickUp

Once a second, show the nearest eligible item within 30m. A thief takes
trade goods first and starts the Den scroll only when it has cargo and
there are no more nearby stacks its transport can accept.
================
*/
func (game *gameplayPlane) showCaravanLoot(c *enterworld.Character, unit *caravanai.AgentUnit, nearby []caravanai.ObservedPlayer, nowMs int64) {
	if nowMs < game.caravanLootAtMs[c.Name] {
		return
	}
	if game.caravanLootAtMs == nil {
		game.caravanLootAtMs = make(map[string]int64)
	}
	lead := int64(0)
	if game.caravanLootAtMs[c.Name] == 0 && c.ID >= caravanActorIDBase {
		lead = ((c.ID - caravanActorIDBase) % 10) * 100
	}
	game.caravanLootAtMs[c.Name] = nowMs + 1000 - lead
	trader := unit.Role == caravanai.RoleTrader
	thief := unit.Role == caravanai.RoleThief
	if !game.caravanAgents.LootSought(game.divisionID, c.Name, nowMs) || (trader && thiefInSight(nearby)) ||
		(thief && game.items.ServerActorReturnPending(game.divisionID, c.Name)) {
		game.caravanAgents.NoteLootItem(game.divisionID, c.Name, 0, caravanai.Waypoint{}, false, nowMs)
		return
	}
	here := caravanai.Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}
	loaded := thief && game.items.ServerActorHasTransportGoods(game.divisionID, c.Name)
	ground := game.caravanGround
	if loaded {
		// A return decision must see cargo dropped since the shared scan.
		ground = game.items.GroundItems(game.divisionID)
	} else if nowMs >= game.caravanGroundAtMs {
		ground = game.items.GroundItems(game.divisionID)
		game.caravanGround, game.caravanGroundAtMs = ground, nowMs+1000
	}
	var best caravanai.Waypoint
	var bestGID uint32
	var bestGoods bool
	bestDist := caravanai.LootReach
	seen := game.items.ServerActorLootNear(game.divisionID, c.Name, trader || loaded, ground, func(p grounditem.Point) bool {
		return caravanai.WaypointDistance(here, caravanai.Waypoint{RegionID: p.RegionID, X: p.X, Z: p.Z}) <= caravanai.LootReach
	})
	refused := game.caravanLootRefused[c.Name]
	for gid, until := range refused {
		if nowMs >= until {
			delete(refused, gid)
		}
	}
	for _, loot := range seen {
		if _, skip := refused[loot.Gid]; skip {
			continue
		}
		at := caravanai.Waypoint{RegionID: loot.RegionID, X: loot.X, Y: loot.Y, Z: loot.Z}
		d := caravanai.WaypointDistance(here, at)
		if (loot.Goods && !bestGoods) || (loot.Goods == bestGoods && d <= bestDist) {
			best, bestGID, bestDist, bestGoods = at, loot.Gid, d, loot.Goods
		}
	}
	if loaded && bestGID == 0 && unit.RegionID != caravanai.TownWaypoint(caravanai.TownThiefDen).RegionID &&
		game.caravanUseItem(game.divisionID, c.Name, "ITEM_ETC_SCROLL_RETURN_THIEFDEN_01") {
		if game.caravanThiefReturning == nil {
			game.caravanThiefReturning = make(map[string]bool)
		}
		game.caravanThiefReturning[c.Name] = true
		game.caravanAgents.NoteThiefReturning(game.divisionID, c.Name, true)
	}
	if bestGID != 0 && game.caravanLootSeen[c.Name] != bestGID {
		if game.caravanLootSeen == nil {
			game.caravanLootSeen = make(map[string]uint32)
		}
		game.caravanLootSeen[c.Name] = bestGID
		log.Debugf("caravan-ai: %s goes for ground item %d (%.0f units away)", c.Name, bestGID, bestDist)
	}
	game.caravanAgents.NoteLootItem(game.divisionID, c.Name, bestGID, best, bestGoods, nowMs)
}

const caravanLootRefusedMs int64 = 60_000

// caravanShopCodename is each city's specialty shop, where hired goods sell.
var caravanShopCodename = map[caravanai.TownID]string{
	caravanai.TownJangan:   "NPC_CH_SPECIAL",
	caravanai.TownDonwhang: "NPC_WC_SPECIAL",
	caravanai.TownHotan:    "NPC_KT_SPECIAL",
}

func (game *gameplayPlane) caravanPickUp(division, name string, itemGID uint32) bool {
	c := game.deps.CharacterByName(division, name)
	if c == nil {
		return false
	}
	result := game.items.ServerActorPickup(division, name, itemGID)
	game.publishCaravanAction(c, result)
	picked := len(result.Broadcast) > 0
	if picked {
		// Re-scan on the very next 100ms tick so the Thief sweeps every nearby
		// stack continuously instead of waiting 1s and running back between stacks.
		delete(game.caravanLootAtMs, name)
		game.caravanGroundAtMs = 0
		game.syncCaravanRunSpeed(c, nil, game.items.ServerActorMovementBuff(division, name))
		log.Debugf("caravan-ai: %s picked up ground item %d", name, itemGID)
	} else {
		// Leave that item alone for a minute: retrying every second only
		// repeats the refusal (and the log line).
		if game.caravanLootRefused == nil {
			game.caravanLootRefused = make(map[string]map[uint32]int64)
		}
		if game.caravanLootRefused[name] == nil {
			game.caravanLootRefused[name] = make(map[uint32]int64)
		}
		game.caravanLootRefused[name][itemGID] = time.Now().UnixMilli() + caravanLootRefusedMs
		log.WithField("refusal", result.DiagnosticRefusal).Warnf("caravan-ai: %s could not pick up ground item %d; leaving it for a minute", name, itemGID)
	}
	return picked
}

/*
================
caravanNotice
================
*/
func (game *gameplayPlane) caravanNotice(division, player, text string) {
	if game.presence == nil {
		return
	}
	if session, ok := game.presence.SessionByName(division, player); ok && session.WorldReady() {
		_ = session.Send(chat.OpChatBroadcast, chat.EncodeChatNotice(text))
	}
}

/*
================
playerHPPercent

A player's live HP as a percentage of the effective maximum the gameplay
uses (gear and statuses included, action.Runtime.GameplayVitals), so the
agents' "cornered" and parley rules read what the player's own gauge shows.
================
*/
func (game *gameplayPlane) playerHPPercent(c *enterworld.Character) int {
	if c == nil || !enterworld.CharacterAlive(c) {
		return 0
	}
	if game.items == nil {
		return caravanai.FullHPPercent
	}
	current, maximum, _, _ := game.items.GameplayVitals(game.divisionID, c)
	return caravanai.HPPercent(current, maximum)
}

/*
================
caravanPreyCandidate

One entered player of the pass and where it stood when read.
================
*/
type caravanPreyCandidate struct {
	name string
	at   caravanai.Waypoint
}

/*
================
caravanPreyCandidates

The division's entered players in the default world and where they
stand, read once for every agent of the pass instead of once per
agent. The list is a coarse filter: appendNearbyPrey reads region and
X/Z only (WaypointDistance), and a player inside sight range is then
read whole by caravanPrey. The candidates therefore take the view's
own interpolated pose - the pose the world map push already uses -
and never the ground-clipped one: re-stepping every player's ground
walk (LiveSpawnFor, through caravanPlayer) on every rebuild cost
43 ms of a tick at 110 sessions on production (capture 2026-12-08),
on top of the per-player snapshot under the store read lock.
The list is read again after any agent acts (publishCaravanAction),
since a cast can move or hurt a player within the pass; the cheap
read keeps that rebuild cheap too (#4587).
================
*/
func (game *gameplayPlane) caravanPreyCandidates(views []simulation.SessionView, nowMs int64) []caravanPreyCandidate {
	if !game.caravanPreyStale {
		return game.caravanPreyAt
	}
	game.caravanPreyStale = false
	game.caravanPreyAt = game.caravanPreyAt[:0]
	for _, view := range views {
		if view.DivisionID != game.divisionID || view.WorldInstance != domain.DefaultWorldInstance {
			continue
		}
		c := game.deps.CharacterByID(game.divisionID, view.CharacterID)
		if c == nil || c.RuntimeOnly {
			continue
		}
		pose := view.World.LiveSpawnAt(nowMs)
		game.caravanPreyAt = append(game.caravanPreyAt, caravanPreyCandidate{name: c.Name, at: caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}})
	}
	return game.caravanPreyAt
}

/*
================
appendNearbyPrey

The players one agent can see. A candidate out of sight range where
the pass read it is out of range now - nothing between that read and
this one moved it - so only the ones in range are read again whole
(caravanPrey: alive, dressed for a job, and where they stand now).
================
*/
func (game *gameplayPlane) appendNearbyPrey(nearby []caravanai.ObservedPlayer, views []simulation.SessionView, unit *caravanai.AgentUnit, leaderAt caravanai.Waypoint, hasLeader bool, nowMs int64) []caravanai.ObservedPlayer {
	from := caravanai.Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}
	for _, candidate := range game.caravanPreyCandidates(views, nowMs) {
		if caravanai.WaypointDistance(candidate.at, from) > caravanSightRange &&
			(!hasLeader || caravanai.WaypointDistance(candidate.at, leaderAt) > caravanSightRange) {
			continue
		}
		p, ok := game.caravanPrey(candidate.name)
		if !ok {
			continue
		}
		p.Distance = float32(caravanai.WaypointDistance(p.At, from))
		leaderDist := float64(caravanSightRange) + 1
		if hasLeader && p.JobType == domain.JobThief {
			leaderDist = caravanai.WaypointDistance(p.At, leaderAt)
		}
		if p.Distance <= caravanSightRange || leaderDist <= caravanSightRange {
			p.AttackingCaravan = leaderDist <= caravanAmbushProximity
			nearby = append(nearby, p.ObservedPlayer)
		}
	}
	return nearby
}
