/*
===========================================================================

wiring_caravanactors.go - port-only caravan actors on the existing player lane

Actors are transient authority characters: normal equipped appearance,
normal PvP validation and skill damage, and normal transport cargo drops.
They have no login account and never enter the persisted character roster.

===========================================================================
*/
package main

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
)

type caravanMovePublish struct {
	atMs      int64
	dirX      float64
	dirZ      float64
	mode      uint8
	goal      worldgeom.RegionXZ
	stopTicks int
}

const caravanActorIDBase int64 = 90_000

// caravanMovementSpeedOpcode is the native 0x376f movement-speed update frame.
const caravanMovementSpeedOpcode uint16 = 0x376f

// caravanHunterRunSpeed is an AI Hunter's run speed (+40% over 75, port-only).
const caravanHunterRunSpeed float32 = 105

const (
	caravanRoadNodesPerTick   = 64
	caravanRoadAgentTickNodes = 24
	caravanRoadRetryCooldown  = 10
	caravanRoamChordMaxLen    = 320
	caravanRoadChordMaxLen    = 256
)

/*
================
caravanRunSpeed
================
*/
func (game *gameplayPlane) caravanRunSpeed(c *enterworld.Character) float32 {
	var cosCode string
	game.deps.Read(game.divisionID, func() {
		if c.ActiveCOS != nil {
			cosCode = c.ActiveCOS.Codename
		}
	})
	if cosCode != "" {
		if refs, ok := game.deps.Items.(enterworld.CharacterRefSource); ok {
			if ref, found := refs.CharacterRefByCodename(cosCode); found && ref.RunSpeed > 0 {
				return ref.RunSpeed
			}
		}
	}
	// Hunters run at 105 (+40% over 75, port-only, so they swiftly intercept
	// threats and keep up with fast players); everyone else runs at the native
	// speed, which the 50% speed potion raises to 75 while no transport is out.
	if c.Job.Type == domain.JobHunter {
		return caravanHunterRunSpeed
	}
	return simulation.RunSpeed
}

/*
================
caravanAttackSkill
================
*/
func (game *gameplayPlane) caravanAttackSkill(c *enterworld.Character) uint32 {
	code := "SKILL_CH_SWORD_BASE_01"
	weapon := c.MissionInventory[0].Codename
	if strings.Contains(weapon, "_SPEAR_") || strings.Contains(weapon, "_TBLADE_") {
		code = "SKILL_CH_SPEAR_BASE_01"
	}
	if strings.Contains(weapon, "_BOW_") {
		code = "SKILL_CH_BOW_BASE_01"
	}
	if source, ok := game.deps.Skills.(enterworld.SkillCodenameSource); ok {
		if skill, found := source.SkillByCodename(code); found {
			return skill.ID
		}
	}
	return 0
}

/*
================
initCaravanActors
================
*/
func (game *gameplayPlane) initCaravanActors() error {
	registry, ok := game.deps.Characters.(interface {
		RegisterRuntimeCharacters(string, []*domain.Character) error
	})
	if !ok {
		return fmt.Errorf("character authority cannot register caravan actors")
	}
	cap, err := progression.LevelCapFromEnv()
	if err != nil {
		return err
	}
	seed := enterworld.DefaultSkillSeeder(game.deps.Skills)
	for i, unit := range game.caravanAgents.EnsureDivisionRoster(game.divisionID) {
		gender := int64(0)
		modelCode := "CHAR_CH_MAN_MERCHANT"
		if strings.Contains(unit.JobSuitCode, "_F_") {
			gender, modelCode = 1, "CHAR_CH_WOMAN_ADVENTURER"
		}
		model := game.deps.Roster.ModelByCodename(modelCode)
		if model == nil {
			return fmt.Errorf("caravan model %s unavailable", modelCode)
		}
		modelRef, level, strength, intellect := int64(model.RefObjID), cap, int64(20+4*(cap-1)), int64(20+cap-1)
		c := &enterworld.Character{RuntimeOnly: true, ID: caravanActorIDBase + int64(i), Name: unit.Name,
			ModelCodename: modelCode, ModelRef: &modelRef, Gender: &gender, Level: &level, MaxLevel: &level, Strength: &strength, Intellect: &intellect,
			Job: domain.CharacterJob{Type: caravanJob(unit.Role), Grade: 3, Alias: unit.Name}}
		var err error
		c.Skills, err = seed(enterworld.RaceKeyChina, nil)
		if err != nil {
			return err
		}
		if err := game.equipCaravanActor(c, unit); err != nil {
			return err
		}
		if err := game.trainCaravanActor(c); err != nil {
			return err
		}

		if strings.Contains(unit.WeaponCode, "_BOW_") {
			if ref, found := game.deps.Items.ItemRefByCodename("ITEM_ETC_AMMO_ARROW_01"); found {
				c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: 7, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 10000})
			}
		}
		region, x, y, z := int64(unit.RegionID), float64(unit.X), float64(unit.Y), float64(unit.Z)
		c.World = &domain.CharacterWorld{Spawn: &domain.WorldSpawn{RegionID: &region, X: &x, Y: &y, Z: &z}, SpawnSet: true}
		if unit.Role == caravanai.RoleTrader || unit.Role == caravanai.RoleThief {
			var valid bool
			c.RuntimeTransportGID, valid = enterworld.CosObjectIDForCharacter(c)
			if !valid {
				return fmt.Errorf("caravan owner cannot own a transport: %s", c.Name)
			}
			if unit.Role == caravanai.RoleTrader {
				c.ActiveCOS, err = game.items.NewServerActorTransportFor(c, c.RuntimeTransportGID)
				if err != nil {
					return err
				}
			}
		}
		game.caravanActors = append(game.caravanActors, c)
	}
	game.caravanObjects = make(map[uint32]bool, 2*len(game.caravanActors))
	for _, c := range game.caravanActors {
		game.caravanObjects[simulation.PlayerObjectID(c.ID)] = true
		if c.RuntimeTransportGID != 0 {
			game.caravanObjects[c.RuntimeTransportGID] = true
		}
	}
	if err := registry.RegisterRuntimeCharacters(game.divisionID, game.caravanActors); err != nil {
		return err
	}
	for _, c := range game.caravanActors {
		_, hp, _, mp := game.items.GameplayVitals(game.divisionID, c)
		game.caravanAgents.ConfigureVitals(game.divisionID, c.Name, hp, mp, game.caravanAttackSkill(c), game.caravanRunSpeed(c))
		game.caravanAgents.SetCanResurrect(game.divisionID, c.Name, game.caravanRessSkill[c.Name] != 0)
		game.deps.Mutate(c, "caravan actor init", func() { c.CurrentHP, c.CurrentMP = &hp, &mp })
		game.items.BindPetSession(game.divisionID, c, uint64(c.ID))
		if game.items.Monsters != nil {
			if err := game.items.AdmitServerActor(game.divisionID, c.Name); err != nil {
				return err
			}
		}
	}
	game.items.ServerActorHit = func(division, victim, attacker string, damage int, fatal bool, nowMs int64) {
		game.caravanAgents.RecordPlayerStrike(division, victim, attacker, damage, fatal, nowMs)
	}
	return nil
}

/*
================
caravanJob
================
*/
func caravanJob(role caravanai.AgentRole) uint8 {
	switch role {
	case caravanai.RoleTrader:
		return domain.JobTrader
	case caravanai.RoleHunter:
		return domain.JobHunter
	default:
		return domain.JobThief
	}
}

/*
================
caravanMove

Every step uses the normal ground clip. Blocked legs ask the existing
outdoor detour planner; missing geometry never authorizes a straight walk.
================
*/
func (game *gameplayPlane) caravanMove(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	next, arrived := game.caravanMoveStep(name, from, to, distance)
	if game.thiefCitySafeZoneBlocked(name, from, next) {
		delete(game.caravanChords, name)
		delete(game.caravanRoads, name)
		return from, false
	}
	return next, arrived
}

/*
================
thiefCitySafeZoneBlocked

Prevents an AI Thief from crossing into a non-Den city safe zone or town wall
rectangle (regioninfo.txt ThiefCartTownAreas), and forbids any move inside a
non-Den safe zone while carrying a summoned transport.
================
*/
func (game *gameplayPlane) thiefCitySafeZoneBlocked(name string, from, to caravanai.Waypoint) bool {
	if game.items == nil {
		return false
	}
	c := game.deps.CharacterByName(game.divisionID, name)
	if c == nil || c.Job.Type != domain.JobThief {
		return false
	}
	denRegion := caravanai.TownWaypoint(caravanai.TownThiefDen).RegionID
	if game.caravanAgents != nil {
		if den, ok := game.caravanAgents.Config().Terminals[caravanai.TownThiefDen]; ok && den.RegionID != 0 {
			denRegion = den.RegionID
		}
	}
	fromXZ := worldgeom.RegionXZ{RegionID: from.RegionID, X: float64(from.X), Z: float64(from.Z)}
	toXZ := worldgeom.RegionXZ{RegionID: to.RegionID, X: float64(to.X), Z: float64(to.Z)}
	hasTransport := false
	game.deps.Read(game.divisionID, func() {
		hasTransport = c.ActiveCOS != nil
	})
	if hasTransport {
		return game.items.CitySafeZoneEntered(fromXZ, toXZ, denRegion)
	}
	return !game.items.CitySafeZoneAt(fromXZ, denRegion) && game.items.CitySafeZoneEntered(fromXZ, toXZ, denRegion)
}

/*
================
caravanMoveStep
================
*/
func (game *gameplayPlane) caravanMoveStep(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	if caravanai.WaypointDistance(from, to) < 0.01 {
		return from, true
	}
	if next, arrived, ok := game.stepCaravanChord(name, from, to, distance); ok {
		return next, arrived
	}
	if to.Roam {
		if game.caravanRoads != nil {
			delete(game.caravanRoads, name)
		}
		return game.planRoamChord(name, from, to, distance)
	}
	if game.caravanRoads == nil {
		game.caravanRoads = make(map[string]*caravanRoad)
	}
	road := game.caravanRoads[name]
	if road != nil && caravanai.WaypointDistance(road.goal, to) > 64 {
		delete(game.caravanRoads, name)
		road = nil
	}
	if road != nil && road.failed {
		if road.cooldown > 1 && caravanai.WaypointDistance(road.from, from) < 1 && caravanai.WaypointDistance(road.goal, to) < 16 {
			road.cooldown--
			return from, false
		}
		delete(game.caravanRoads, name)
		road = nil
	}
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	a := simulation.Spawn{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	if road == nil {
		if next, arrived, ok := game.planOpenRoadChord(name, from, to, distance); ok {
			return next, arrived
		}
	}
	target := to
	if road != nil {
		if road.route == nil {
			nodes := caravanRoadNodesPerTick
			if game.caravanRoadBudgeted {
				nodes = game.grantCaravanRoadNodes(road)
			}
			if nodes <= 0 {
				return from, false
			}
			road.route = road.search.Advance(nodes)
			if road.route != nil {
				// The route owns its points. Release the search heap and visited grid.
				road.search = nil
			}
		}
		if road.route == nil {
			return from, false
		}
		if road.route.Status() != monster.NavigationRouteReady {
			road.failed = true
			road.cooldown = caravanRoadRetryCooldown
			road.from = from
			return from, false
		}
		if road.index < road.route.Len() {
			if road.checkedThrough <= road.index {
				road.checkedThrough = road.index + 1
				if next, ok := game.planCaravanDetour(name, road, from, to, distance); ok {
					return next, false
				}
			}
			p := road.route.Point(road.index)
			target = caravanai.Waypoint{RegionID: p.RegionID, X: float32(p.X), Y: float32(p.Y), Z: float32(p.Z)}
		}
	}
	region, x, z, arrived := caravanai.StepWaypoint(from.RegionID, from.X, from.Z, target, distance)
	goal := simulation.Spawn{RegionID: region, X: float64(x), Y: a.Y, Z: float64(z)}
	if road != nil {
		goal.Y = float64(target.Y)
	}
	path := plane.PlanPath(monster.Pose{RegionID: a.RegionID, X: a.X, Y: a.Y, Z: a.Z}, simulation.NavOwner{}, monster.Pose{RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z})
	if path == nil || path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
		if road == nil {
			leg := to
			game.caravanRoads[name] = &caravanRoad{from: from, goal: to, search: game.water.NewRoadSearch(monster.Pose{RegionID: a.RegionID, X: a.X, Y: a.Y, Z: a.Z}, monster.Pose{RegionID: leg.RegionID, X: float64(leg.X), Y: float64(leg.Y), Z: float64(leg.Z)})}
			return from, false
		}
		if path != nil && path.Result()&monster.NavResultBlocked == 0 {
			rest := path.Rest()
			nextWp := caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
			if caravanai.WaypointDistance(from, nextWp) >= 0.25 {
				if caravanai.WaypointDistance(nextWp, target) < 1.0 && road.index+1 < road.route.Len() {
					road.index++
				} else {
					delete(game.caravanRoads, name)
				}
				return nextWp, false
			}
		}
		delete(game.caravanRoads, name)
		return from, false
	}
	next := path.Rest()
	if arrived && road != nil {
		road.index++
		if road.index < road.route.Len() {
			arrived = false
		} else {
			delete(game.caravanRoads, name)
			arrived = caravanai.WaypointDistance(caravanai.Waypoint{RegionID: next.RegionID, X: float32(next.X), Z: float32(next.Z)}, to) < 0.01
		}
	}
	if arrived {
		delete(game.caravanRoads, name)
	}
	return caravanai.Waypoint{RegionID: next.RegionID, X: float32(next.X), Y: float32(next.Y), Z: float32(next.Z)}, arrived
}

/*
================
caravanRoad
================
*/
type caravanRoad struct {
	from           caravanai.Waypoint
	goal           caravanai.Waypoint
	search         *movement.RoadSearch
	route          *monster.NavigationRoute
	index          int
	checkedThrough int
	failed         bool
	cooldown       int
	// refused is set when the last tick's budget had no node left for this
	// search; the next tick sets one aside for it (grantCaravanRoadNodes).
	refused bool
}

/*
================
caravanChord

A pre-validated straight ground segment (up to 256-320 units) sampled across
subsequent 100ms ticks without repeating full-mesh PlanPath raycasts on each
20-75cm micro-step.
================
*/
type caravanChord struct {
	road       *caravanRoad
	nextIndex  int
	at         caravanai.Waypoint
	target     caravanai.Waypoint
	path       *monster.NavigationPath
	walked     float64
	length     float64
	reachesEnd bool
}

/*
================
stepCaravanChord
================
*/
func (game *gameplayPlane) stepCaravanChord(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool, bool) {
	chord := game.caravanChords[name]
	if chord == nil || chord.path == nil {
		return caravanai.Waypoint{}, false, false
	}
	if (chord.road != nil && chord.road != game.caravanRoads[name]) ||
		caravanai.WaypointDistance(chord.at, from) > 0.05 || math.Abs(float64(chord.at.Y-from.Y)) > 0.1 ||
		caravanai.WaypointDistance(chord.target, to) > 0.5 || chord.target.Roam != to.Roam {
		delete(game.caravanChords, name)
		return caravanai.Waypoint{}, false, false
	}
	chord.walked += float64(distance)
	if chord.walked >= chord.length {
		end := chord.path.Rest()
		next := caravanai.Waypoint{RegionID: end.RegionID, X: float32(end.X), Y: float32(end.Y), Z: float32(end.Z)}
		arrived := chord.reachesEnd
		if chord.road != nil {
			chord.road.index = chord.nextIndex
			if chord.nextIndex == chord.road.route.Len() {
				delete(game.caravanRoads, name)
				arrived = caravanai.WaypointDistance(next, to) < 0.01
			}
		}
		delete(game.caravanChords, name)
		return next, arrived, true
	}
	pose := chord.path.PoseAt(chord.walked / chord.length)
	next := caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
	chord.at = next
	return next, false, true
}

/*
================
storeCaravanChord
================
*/
func (game *gameplayPlane) storeCaravanChord(name string, to caravanai.Waypoint, path *monster.NavigationPath, distance float32, chordLen float64, reachesEnd bool) caravanai.Waypoint {
	if game.caravanChords == nil {
		game.caravanChords = make(map[string]*caravanChord)
	}
	pose := path.PoseAt(float64(distance) / chordLen)
	next := caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
	game.caravanChords[name] = &caravanChord{
		at:         next,
		target:     to,
		path:       path,
		walked:     float64(distance),
		length:     chordLen,
		reachesEnd: reachesEnd,
	}
	return next
}

/*
================
planCaravanDetour

Try one shortcut and the original segment at most once per route point.
Keep the original cursor until the actor walks the entire admitted segment.
================
*/
func (game *gameplayPlane) planCaravanDetour(name string, road *caravanRoad, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	start := monster.Pose{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	last := min(road.index+4, road.route.Len()-1)
	triedShortcut := false
	for i := last; i >= road.index; i-- {
		if triedShortcut && i != road.index {
			continue
		}
		p := road.route.Point(i)
		end := caravanai.Waypoint{RegionID: p.RegionID, X: float32(p.X), Y: float32(p.Y), Z: float32(p.Z)}
		length := caravanai.WaypointDistance(from, end)
		if length > caravanRoadChordMaxLen || length <= float64(distance)*2 {
			continue
		}
		path := plane.PlanPath(start, simulation.NavOwner{}, p)
		if path != nil && path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) == 0 && math.Abs(path.Rest().Y-p.Y) < 1 {
			next := game.storeCaravanChord(name, to, path, distance, length, false)
			chord := game.caravanChords[name]
			chord.road = road
			chord.nextIndex = i + 1
			return next, true
		}
		triedShortcut = true
	}
	return from, false
}

/*
================
planRoamChord
================
*/
func (game *gameplayPlane) planRoamChord(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	fromPose := monster.Pose{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	span := max(distance, float32(caravanRoamChordMaxLen))
	subRegion, subX, subZ, subArrived := caravanai.StepWaypoint(from.RegionID, from.X, from.Z, to, span)
	path := plane.PlanPath(fromPose, simulation.NavOwner{}, monster.Pose{RegionID: subRegion, X: float64(subX), Y: fromPose.Y, Z: float64(subZ)})
	if path == nil && span > distance {
		subRegion, subX, subZ, subArrived = caravanai.StepWaypoint(from.RegionID, from.X, from.Z, to, distance)
		path = plane.PlanPath(fromPose, simulation.NavOwner{}, monster.Pose{RegionID: subRegion, X: float64(subX), Y: fromPose.Y, Z: float64(subZ)})
	}
	if path == nil || path.Result()&monster.NavResultBlocked != 0 {
		return from, false
	}
	rest := path.Rest()
	restWp := caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
	chordLen := caravanai.WaypointDistance(from, restWp)
	clipped := path.Result()&monster.NavResultClipped != 0
	if clipped && chordLen < 0.25 {
		return from, false
	}
	reachesEnd := subArrived && !clipped
	if float64(distance) >= chordLen || chordLen < 0.01 {
		return restWp, reachesEnd
	}
	return game.storeCaravanChord(name, to, path, distance, chordLen, reachesEnd), false
}

/*
================
planOpenRoadChord
================
*/
func (game *gameplayPlane) planOpenRoadChord(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool, bool) {
	rem := caravanai.WaypointDistance(from, to)
	lookahead := min(float32(caravanRoadChordMaxLen), float32(rem))
	if lookahead <= distance*2 {
		return caravanai.Waypoint{}, false, false
	}
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	fromPose := monster.Pose{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	subRegion, subX, subZ, subArrived := caravanai.StepWaypoint(from.RegionID, from.X, from.Z, to, lookahead)
	path := plane.PlanPath(fromPose, simulation.NavOwner{}, monster.Pose{RegionID: subRegion, X: float64(subX), Y: fromPose.Y, Z: float64(subZ)})
	if path == nil || path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
		return caravanai.Waypoint{}, false, false
	}
	rest := path.Rest()
	restWp := caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
	chordLen := caravanai.WaypointDistance(from, restWp)
	if float64(distance) >= chordLen || chordLen < 0.01 {
		return restWp, subArrived, true
	}
	return game.storeCaravanChord(name, to, path, distance, chordLen, subArrived), false, true
}

/*
================
caravanPlayer
================
*/
func (game *gameplayPlane) caravanPlayer(division, name string) (caravanai.PlayerPosition, bool) {
	c := game.deps.CharacterByName(division, name)
	if c == nil || c.RuntimeOnly {
		return caravanai.PlayerPosition{}, false
	}
	s, online := game.presence.SessionByName(division, name)
	if !online || !s.WorldReady() {
		return caravanai.PlayerPosition{}, false
	}
	var snapshot *enterworld.Character
	game.deps.Read(division, func() { snapshot = c.Snapshot() })
	if domain.CharacterWorldInstance(snapshot) != domain.DefaultWorldInstance {
		return caravanai.PlayerPosition{}, false
	}
	at := game.items.LiveSpawnFor(division, snapshot)
	return caravanai.PlayerPosition{ObservedPlayer: caravanai.ObservedPlayer{Name: name, Shown: enterworld.PartyMemberName(snapshot), JobType: enterworld.DressedJob(snapshot), HPPercent: game.playerHPPercent(snapshot)}, At: caravanai.Waypoint{RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z)}}, true
}

/*
================
publishCaravanActor
================
*/
func (game *gameplayPlane) publishCaravanActor(ticker *simulation.Ticker, views []simulation.SessionView, previous, unit *caravanai.AgentUnit, c *enterworld.Character, nowMs int64) {
	at := simulation.Spawn{RegionID: unit.RegionID, X: float64(unit.X), Y: float64(unit.Y), Z: float64(unit.Z)}
	if unit.RespawnPending && unit.Role == caravanai.RoleThief {
		if frames := game.items.ServerActorDismissTransport(game.divisionID, c.Name); len(frames) > 0 && game.items.PushDivisionPeerFrames != nil {
			game.items.PushDivisionPeerFrames(game.divisionID, c.Name, frames)
		}
		game.caravanAgents.NoteThiefCargo(game.divisionID, c.Name, false)
	}
	hasDivisionView := false
	for i := range views {
		if views[i].DivisionID == game.divisionID {
			hasDivisionView = true
			break
		}
	}
	if !hasDivisionView {
		game.items.SyncServerActorTownTick(game.divisionID, c, at, unit.RespawnPending, unit.CargoStacks, unit.CargoStars, string(unit.OriginTown))
		if unit.RespawnPending {
			game.caravanAgents.ActorSynchronized(game.divisionID, c.Name)
		}
		if game.caravanLook == nil {
			game.caravanLook = make(map[string]bool)
		}
		game.caravanLook[c.Name] = unit.AvailableForHire && !unit.RespawnPending
		return
	}
	game.items.SyncServerActorTownTick(game.divisionID, c, at, unit.RespawnPending, unit.CargoStacks, unit.CargoStars, string(unit.OriginTown))
	if unit.RespawnPending {
		game.caravanAgents.ActorSynchronized(game.divisionID, c.Name)
	}
	// An agent waiting for hire wears no job suit and carries a guild-row
	// label ("[Hunter for hire]"), so players can tell who is free.
	forHire := unit.AvailableForHire && !unit.RespawnPending
	look := game.readCaravanActorLook(c, unit, forHire)
	appearance := look.appearance
	if game.caravanLook == nil {
		game.caravanLook = make(map[string]bool)
	}
	lookChanged := game.caravanLook[c.Name] != forHire
	game.caravanLook[c.Name] = forHire
	moveMode := simulation.RunMode
	if unit.Walking {
		moveMode = simulation.WalkMode
	}
	gid := enterworld.ObjectIDForCharacter(c)
	moveGID := gid
	if look.hasPet && look.pet.Mounted {
		moveGID = look.pet.GID
	}
	for _, view := range views {
		if view.DivisionID != game.divisionID {
			continue
		}
		shown := false
		for _, id := range view.PublishedObjects {
			if id == gid {
				shown = true
				break
			}
		}
		viewer := view.World.LiveSpawnAt(nowMs)
		visible := view.WorldInstance == domain.DefaultWorldInstance && worldgeom.InterestVisible(worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z}, worldgeom.RegionXZ{RegionID: viewer.RegionID, X: viewer.X, Z: viewer.Z})
		var frames []simulation.Frame
		if (unit.RespawnPending || lookChanged) && shown {
			frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid})
			shown = false
		}
		if game.caravanMoving == nil {
			game.caravanMoving = make(map[string]bool)
			game.caravanMode = make(map[string]uint8)
			game.caravanMovePub = make(map[string]caravanMovePublish)
			game.caravanPubSpeed = make(map[string]float32)
		}
		moveKey := view.SessionID + "|" + c.Name
		if visible && !shown {
			delete(game.caravanMoving, moveKey)
			delete(game.caravanMovePub, moveKey)
			game.caravanPubSpeed[moveKey] = appearance.Run
			frames = append(frames, game.items.PeerItemReferences(appearance.ItemIDs())...)
			frames = append(frames, simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: simulation.BuildPeerSpawnRow(appearance, gid, at), ScopeGID: gid, ScopeVisible: true})
			if !look.alive {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}).Encode()})
			}
		} else if !visible && shown {
			delete(game.caravanMoving, moveKey)
			delete(game.caravanMovePub, moveKey)
			delete(game.caravanPubSpeed, moveKey)
			frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid})
		} else if visible && shown && game.caravanPubSpeed[moveKey] != appearance.Run {
			game.caravanPubSpeed[moveKey] = appearance.Run
			frames = append(frames, simulation.Frame{
				Opcode:  caravanMovementSpeedOpcode,
				Payload: wire.NewWriter(12).U32(gid).F32(simulation.WalkSpeed).F32(appearance.Run).Payload(),
			})
		}
		moved := previous.RegionID != unit.RegionID || previous.X != unit.X || previous.Z != unit.Z
		canMove := visible && shown && (moveGID == gid || slices.Contains(view.PublishedObjects, moveGID))
		wasMoving := game.caravanMoving[moveKey]
		snapped := false
		if canMove && moved {
			prevXZ := worldgeom.RegionXZ{RegionID: previous.RegionID, X: float64(previous.X), Z: float64(previous.Z)}
			curXZ := worldgeom.RegionXZ{RegionID: unit.RegionID, X: float64(unit.X), Z: float64(unit.Z)}
			dx, dz := worldgeom.Delta(prevXZ, curXZ)
			stepLen := math.Hypot(dx, dz)
			if stepLen > 32 {
				frames = append(frames,
					simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid},
					simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: simulation.BuildPeerSpawnRow(appearance, gid, at), ScopeGID: gid, ScopeVisible: true},
				)
				game.caravanMoving[moveKey] = false
				delete(game.caravanMovePub, moveKey)
				snapped = true
			} else if stepLen > 0.01 {
				dirX, dirZ := dx/stepLen, dz/stepLen
				pub := game.caravanMovePub[moveKey]
				pub.stopTicks = 0
				dot := dirX*pub.dirX + dirZ*pub.dirZ
				remX, remZ := worldgeom.Delta(curXZ, pub.goal)
				needSend := !wasMoving || pub.mode != moveMode || dot < 0.96 || nowMs-pub.atMs >= 350 || math.Hypot(remX, remZ) <= 12
				if !wasMoving || game.caravanMode[moveKey] != moveMode {
					frames = append(frames, simulation.Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: moveGID, StateType: wire.StateChannelMove, Value: moveMode}).Encode()})
					game.caravanMode[moveKey] = moveMode
				}
				if needSend {
					// Project ~500ms ahead from the actor's live position (not previous) so
					// the client glides smoothly without 10Hz rubber-banding.
					proj := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: curXZ.RegionID, X: curXZ.X + 5*dx, Z: curXZ.Z + 5*dz})
					goal := simulation.Spawn{RegionID: proj.RegionID, X: proj.X, Y: float64(unit.Y), Z: proj.Z}
					from := simulation.MovementSourceFromSpawn(at)
					frames = append(frames, simulation.Frame{Opcode: simulation.OpMovementAck, Payload: simulation.BuildMovementAckPayload(moveGID, simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode, RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z}, &from)})
					pub = caravanMovePublish{atMs: nowMs, dirX: dirX, dirZ: dirZ, mode: moveMode, goal: proj}
				}
				game.caravanMovePub[moveKey] = pub
				game.caravanMoving[moveKey] = true
			}
		} else if canMove && wasMoving {
			pub := game.caravanMovePub[moveKey]
			pub.stopTicks++
			if pub.stopTicks >= 2 {
				from := simulation.MovementSourceFromSpawn(at)
				frames = append(frames,
					simulation.Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: moveGID, StateType: wire.StateChannelMove, Value: wire.MoveStateStand}).Encode()},
					simulation.Frame{Opcode: simulation.OpMovementAck, Payload: simulation.BuildMovementAckPayload(moveGID, simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode, RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}, &from)},
				)
				game.caravanMoving[moveKey] = false
				delete(game.caravanMovePub, moveKey)
			} else {
				game.caravanMovePub[moveKey] = pub
			}
		}
		if look.hasPet {
			pet := &look.pet
			petShown := false
			for _, id := range view.PublishedObjects {
				if id == pet.GID {
					petShown = true
					break
				}
			}
			if (unit.RespawnPending || snapped) && petShown {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: pet.GID}).Encode(), ScopeGID: pet.GID})
				petShown = false
			}
			if visible && !petShown {
				petWalk, petRun, petScale := game.caravanTransportSpeeds(pet.Codename, unit.RunSpeed)
				row := wire.CosSpawnBand2{Band: 2, RefObjID: pet.RefObjID, Gid: pet.GID, Position: wire.Position{RegionID: at.RegionID, X: unit.X, Y: unit.Y, Z: unit.Z}, Walk: petWalk, Run: petRun, Scale: petScale, Name: pet.Name, OwnerName: c.Name, OwnerGid: gid,
					// The owner's job marks the transport for the client's hostility
					// test (a Thief's plain click on a Trader's), as on the agent itself.
					HoldType: look.holdType}
				frames = append(frames, simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: wire.EncodeCosSpawnBand2(row), ScopeGID: pet.GID, ScopeVisible: true})
			} else if !visible && petShown {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: pet.GID}).Encode(), ScopeGID: pet.GID})
			} else if visible && petShown && !pet.Mounted {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectSourceCorrection, Payload: (wire.ObjectSourceCorrection{Gid: pet.GID, Position: wire.Position{RegionID: at.RegionID, X: unit.X, Y: unit.Y, Z: unit.Z}}).Encode()})
			}
			if visible && pet.Mounted && (!petShown || !shown || snapped) {
				frames = append(frames, simulation.Frame{Opcode: wire.OpCosRideState, Payload: wire.EncodeCosRideState(gid, true, pet.GID)})
			}
		} else if look.transportGID != 0 && slices.Contains(view.PublishedObjects, look.transportGID) {
			frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: look.transportGID}).Encode(), ScopeGID: look.transportGID})
		}
		if len(frames) > 0 {
			ticker.Push.PushToSession(view.SessionID, frames)
		}
	}
}

/*
================
caravanActorLook

What an agent's publication shows of it, read in one locked pass
(readCaravanActorLook). pet holds the transport's scalar fields only:
its pointers are the live row's and are never followed.
================
*/
type caravanActorLook struct {
	appearance   simulation.PeerAppearance
	alive        bool
	holdType     uint8
	transportGID uint32
	hasPet       bool
	pet          enterworld.CharacterCOS
}

/*
================
caravanTransportSpeeds

Returns the transport's authored WalkSpeed, RunSpeed, and Scale from
CharacterRef so CosSpawnBand2 never publishes the owner's speed-potion run.
================
*/
func (game *gameplayPlane) caravanTransportSpeeds(codename string, fallbackRun float32) (walk, run, scale float32) {
	walk, run, scale = 20, fallbackRun, 100
	if refs, ok := game.deps.Items.(enterworld.CharacterRefSource); ok && codename != "" {
		if ref, found := refs.CharacterRefByCodename(codename); found {
			if ref.WalkSpeed > 0 {
				walk = ref.WalkSpeed
			}
			if ref.RunSpeed > 0 {
				run = ref.RunSpeed
			}
			if ref.Scale > 0 {
				scale = ref.Scale
			}
		}
	}
	return walk, run, scale
}

/*
================
readCaravanActorLook

The fields of a live agent its publication reads, copied under the
division's read lock. It replaces a whole-character snapshot per
agent per pass: the deep clone of inventory, skills and storage
cost 0.4 ms of every tick a player stood in the division to read a
dozen fields (#4587).
================
*/
func (game *gameplayPlane) readCaravanActorLook(c *enterworld.Character, unit *caravanai.AgentUnit, forHire bool) caravanActorLook {
	var look caravanActorLook
	game.deps.Read(game.divisionID, func() {
		look.appearance = simulation.PeerAppearance{RefObjID: uint32(*c.ModelRef), Name: c.Name, JobType: c.Job.Type, JobGrade: c.Job.Grade, Run: unit.RunSpeed}
		if forHire {
			look.appearance.JobType, look.appearance.JobGrade = 0, 0
			look.appearance.GuildName = unit.Role.Title() + " for hire"
		}
		look.appearance.Equipment = caravanActorEquipment(c.MissionInventory, forHire)
		look.alive = enterworld.CharacterAlive(c)
		look.holdType = enterworld.DressedJob(c)
		look.transportGID = c.RuntimeTransportGID
		if c.ActiveCOS != nil {
			look.hasPet, look.pet = true, *c.ActiveCOS
		}
	})
	return look
}

/*
================
caravanActorEquipment

The worn rows an agent shows, in slot order up to the job suit; an
agent for hire shows no suit.
================
*/
func caravanActorEquipment(rows []enterworld.InventoryRow, forHire bool) []wire.PlayerEquipItem {
	var equipment []wire.PlayerEquipItem
	for slot := int64(0); slot <= int64(enterworld.JobSuitSlot); slot++ {
		if forHire && slot == int64(enterworld.JobSuitSlot) {
			continue
		}
		for _, row := range rows {
			if row.Slot == slot {
				equipment = append(equipment, wire.PlayerEquipItem{RefObjID: row.RefObjID, TypeFlags: row.TypeFlags, OptLevel: uint8(row.Plus)})
			}
		}
	}
	return equipment
}

/*
================
publishCaravanAction
================
*/
func (game *gameplayPlane) publishCaravanAction(c *enterworld.Character, result action.OpResult) {
	// The agent acted: a player may have moved or changed, so the
	// pass's prey list is read again (caravanPreyCandidates).
	game.caravanPreyStale = true
	if len(result.Broadcast) == 0 && len(result.Around) == 0 && len(result.Recipients) == 0 {
		return
	}
	gid := enterworld.ObjectIDForCharacter(c)
	cast := slices.ContainsFunc(result.Broadcast, func(frame wire.Frame) bool {
		return frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) > 2 && frame.Payload[0] == 1
	})
	if cast {
		stopped := false
		for key := range game.caravanMoving {
			if strings.HasSuffix(key, "|"+c.Name) && game.caravanMoving[key] {
				delete(game.caravanMoving, key)
				delete(game.caravanMovePub, key)
				stopped = true
			}
		}
		if stopped {
			// The caravan's projected peer path lives outside the native movement segment.
			at := game.items.LiveSpawnFor(game.divisionID, c)
			stop := wire.ObjectSourceCorrection{Gid: gid, Position: wire.Position{
				RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z), Heading: at.Angle,
			}}
			action.BroadcastObservedFrames(game.hub, game.divisionID, 0, gid, []wire.Frame{{Opcode: wire.OpObjectSourceCorrection, Payload: stop.Encode()}})
		}
	}
	action.BroadcastObservedFrames(game.hub, game.divisionID, 0, gid, result.Broadcast)
	for _, around := range result.Around {
		action.BroadcastObservedFrames(game.hub, game.divisionID, 0, around.SourceGID, around.Frames)
	}
	for _, recipient := range result.Recipients {
		for _, session := range game.hub.SessionsInDivision(game.divisionID) {
			peer, _, ok := enterworld.SessionCharacter(game.deps, session)
			if ok && peer.ID == recipient.CharacterID && session.WorldReady() {
				for _, frame := range recipient.Frames {
					_ = session.Send(frame.Opcode, frame.Payload)
				}
			}
		}
	}
}
