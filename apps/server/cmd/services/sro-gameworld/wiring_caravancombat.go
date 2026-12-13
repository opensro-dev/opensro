/*
===========================================================================
wiring_caravancombat.go - port-only caravan combat through native action owners
===========================================================================
*/
package main

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"slices"
)

const caravanThreatScanIntervalMs int64 = 300

type caravanThreatMemo struct {
	monsters *simulation.MonsterState
	lease    instance.Lease
	gid      uint32
	priority bool
	dueAtMs  int64
}

/*
================
caravanCast
================
*/
func (game *gameplayPlane) caravanCast(c *enterworld.Character, target uint32, nowMs int64) action.OpResult {
	if game.items.ServerActorCasting(game.divisionID, c.Name) {
		return action.OpResult{}
	}
	if game.caravanAttackAt == nil {
		game.caravanAttackAt = map[string]int64{}
	}
	if nowMs < game.caravanAttackAt[c.Name] {
		return action.OpResult{}
	}
	game.caravanAttackAt[c.Name] = nowMs + 500
	skills := game.caravanSkills[c.Name]
	basicSkill := game.caravanAttackSkill(c)
	skill := basicSkill
	if len(skills) > 0 {
		var cooldowns []enterworld.EntrySkillCooldown
		game.deps.Read(game.divisionID, func() { cooldowns = enterworld.RemainingSkillCooldowns(game.deps.Skills, c, nowMs) })
		for offset := range len(skills) {
			candidate := skills[(int(nowMs/500)+offset)%len(skills)]
			if !slices.ContainsFunc(cooldowns, func(row enterworld.EntrySkillCooldown) bool { return row.Skill == candidate }) {
				skill = candidate
				break
			}
		}
	}
	// An imbue is instant and never queues: it goes up ahead of the blow,
	// when the mana holds both, so it never starves the skill itself.
	var imbued action.OpResult
	if imbue := game.caravanImbueSkill[c.Name]; imbue != 0 && !game.items.ServerActorImbued(game.divisionID, c.Name, nowMs) {
		imbueRow, _ := game.deps.Skills.SkillByID(imbue)
		skillRow, _ := game.deps.Skills.SkillByID(skill)
		if _, mp := game.items.ServerActorFastVitals(game.divisionID, c, enterworld.DerivedMaxHP(c), enterworld.DerivedMaxMP(c)); mp >= int64(imbueRow.Consumption.MP)+int64(skillRow.Consumption.MP) {
			imbued = game.items.HandleTargetInteract(game.divisionID, c, (wire.SkillAction{ActionId: imbue}).Encode())
		}
	}
	cast := wire.SkillAction{ActionId: skill}
	if row, ok := game.deps.Skills.SkillByID(skill); !ok || row.TargetRequired {
		cast.HasTarget, cast.TargetGid = true, target
	}
	result := game.items.HandleTargetInteract(game.divisionID, c, cast.Encode())

	// Native B245 insufficient-MP refusal 0x3004 carries only its low error byte.
	insufficientMP := slices.ContainsFunc(result.Frames, func(frame wire.Frame) bool {
		return frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) == 2 && frame.Payload[0] == 2 && frame.Payload[1] == 4
	})
	if insufficientMP && game.caravanAgents != nil {
		game.caravanAgents.RequestManaRecovery(game.divisionID, c.Name)
	}
	if (insufficientMP || (len(result.Frames) == 0 && len(result.Broadcast) == 0)) && skill != basicSkill && basicSkill != 0 {
		result = game.items.HandleTargetInteract(game.divisionID, c, (wire.SkillAction{ActionId: basicSkill, HasTarget: true, TargetGid: target}).Encode())
	}
	result.Frames = append(imbued.Frames, result.Frames...)
	result.Broadcast = append(imbued.Broadcast, result.Broadcast...)
	return result
}

/*
================
caravanCastSkill

Casts a specific trained skill (such as Force Resurrection) at a target GID
through the native HandleTargetInteract path.
================
*/
func (game *gameplayPlane) caravanCastSkill(c *enterworld.Character, skillID, target uint32, nowMs int64) action.OpResult {
	if skillID == 0 || game.items.ServerActorCasting(game.divisionID, c.Name) {
		return action.OpResult{}
	}
	if game.caravanAttackAt == nil {
		game.caravanAttackAt = map[string]int64{}
	}
	if nowMs < game.caravanAttackAt[c.Name] {
		return action.OpResult{}
	}
	game.caravanAttackAt[c.Name] = nowMs + 1000
	return game.items.HandleTargetInteract(game.divisionID, c, (wire.SkillAction{ActionId: skillID, HasTarget: true, TargetGid: target}).Encode())
}

/*
================
caravanNPCThreat
================
*/
func (game *gameplayPlane) caravanNPCThreat(unit *caravanai.AgentUnit, nowMs int64) (uint32, caravanai.Waypoint) {
	if game.items.Monsters == nil || unit.Role == caravanai.RoleTrader {
		return 0, caravanai.Waypoint{}
	}
	lease, ok := game.items.EntryPopulationLease(game.divisionID, unit.Name)
	if !ok {
		return 0, caravanai.Waypoint{}
	}
	from := caravanai.Waypoint{RegionID: unit.RegionID, X: unit.X, Y: unit.Y, Z: unit.Z}
	var leaderGID, leaderCOSGID uint32
	leaderFrom := from
	hasLeader := false
	leaderName := ""
	if unit.Role == caravanai.RoleHunter && unit.EscortingTrader != "" {
		leaderName = unit.EscortingTrader
	} else if unit.HiredBy != "" {
		leaderName = unit.HiredBy
	}
	if leaderName != "" {
		if leader := game.deps.CharacterByName(game.divisionID, leaderName); leader != nil {
			hasLeader = true
			leaderGID = enterworld.ObjectIDForCharacter(leader)
			game.deps.Read(game.divisionID, func() {
				if leader.ActiveCOS != nil {
					leaderCOSGID = leader.ActiveCOS.GID
				}
			})
			at := game.items.LiveSpawnFor(game.divisionID, leader)
			leaderFrom = caravanai.Waypoint{RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z)}
		}
	}
	memo, hasMemo := game.caravanThreatCache[unit.Name]
	if hasMemo && memo.monsters == game.items.Monsters && memo.lease == lease && nowMs < memo.dueAtMs && (!hasLeader || memo.priority) {
		if memo.gid == 0 {
			return 0, caravanai.Waypoint{}
		}
		if !game.isCaravanThreatIgnored(unit.Name, memo.gid, nowMs) {
			if npc, exists := game.items.Monsters.GetInPopulation(game.divisionID, lease, memo.gid); exists && npc.CurrentHP > 0 {
				if mover, mExists := game.items.Monsters.Mover(game.divisionID, memo.gid); mExists {
					pose := mover.LivePoseAt(nowMs, nil)
					target := caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
					if caravanai.WaypointDistance(from, target) < 350 || (hasLeader && caravanai.WaypointDistance(leaderFrom, target) < 450) {
						return memo.gid, target
					}
				}
			}
		}
	}

	var bestGID uint32
	var bestAt caravanai.Waypoint
	bestDist := float64(260)
	var priorityGID uint32
	var priorityAt caravanai.Waypoint
	priorityDist := float64(450)
	roleJob := caravanJob(unit.Role)

	visit := func(npc monster.Instance, pose monster.Pose, targetGID uint32) {
		if npc.JobAttackerRefused(roleJob) || game.isCaravanThreatIgnored(unit.Name, npc.Gid, nowMs) {
			return
		}
		target := caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
		if hasLeader && (targetGID == leaderGID || (leaderCOSGID != 0 && targetGID == leaderCOSGID)) {
			if d := caravanai.WaypointDistance(leaderFrom, target); d < priorityDist {
				priorityDist, priorityGID, priorityAt = d, npc.Gid, target
			}
		}
		if d := caravanai.WaypointDistance(from, target); d < bestDist {
			bestDist, bestGID, bestAt = d, npc.Gid, target
		}
	}

	game.items.Monsters.VisitJobMonstersInRing(game.divisionID, lease, from.RegionID, nowMs, visit)
	if hasLeader && leaderFrom.RegionID != from.RegionID && caravanai.WaypointDistance(from, leaderFrom) > 20 {
		game.items.Monsters.VisitJobMonstersInRing(game.divisionID, lease, leaderFrom.RegionID, nowMs, visit)
	}
	chosenGID, chosenAt, isPriority := bestGID, bestAt, false
	if priorityGID != 0 {
		chosenGID, chosenAt, isPriority = priorityGID, priorityAt, true
	}
	if game.caravanThreatCache == nil {
		game.caravanThreatCache = make(map[string]caravanThreatMemo)
	}
	stagger := int64(0)
	if !hasMemo {
		stagger = int64(len(unit.Name)%3) * 100
	}
	game.caravanThreatCache[unit.Name] = caravanThreatMemo{
		monsters: game.items.Monsters,
		lease:    lease,
		gid:      chosenGID,
		priority: isPriority,
		dueAtMs:  nowMs + caravanThreatScanIntervalMs + stagger,
	}
	return chosenGID, chosenAt
}

func (game *gameplayPlane) ignoreCaravanThreat(name string, gid uint32, untilMs int64) {
	if game.caravanIgnoredThreats == nil {
		game.caravanIgnoredThreats = make(map[string]map[uint32]int64)
	}
	byGID := game.caravanIgnoredThreats[name]
	if byGID == nil {
		byGID = make(map[uint32]int64)
		game.caravanIgnoredThreats[name] = byGID
	}
	byGID[gid] = untilMs
}

func (game *gameplayPlane) isCaravanThreatIgnored(name string, gid uint32, nowMs int64) bool {
	if game.caravanIgnoredThreats == nil {
		return false
	}
	byGID := game.caravanIgnoredThreats[name]
	if byGID == nil {
		return false
	}
	until, ok := byGID[gid]
	if !ok {
		return false
	}
	if nowMs >= until {
		delete(byGID, gid)
		return false
	}
	return true
}

/*
================
caravanObject

Whether gid is a caravan actor or its transport (Ticker.RuntimeObject).
The set is written once at boot, before the ticker starts, and only read
after.
================
*/
func (game *gameplayPlane) caravanObject(gid uint32) bool {
	return game.caravanObjects[gid] || (game.jobWar != nil && game.jobWar.debug != nil && debugActorGID(gid))
}

/*
================
caravanCombatants

Detached AI target/census inputs. They have no socket or visibility recipient.
================
*/
func (game *gameplayPlane) caravanCombatants() []simulation.SessionSnapshot {
	if len(game.caravanActors) == 0 {
		return nil
	}
	filterActive := game.caravanAgents != nil
	if filterActive {
		game.caravanRoadActive = game.caravanAgents.ActiveRoadActors(game.divisionID, game.items.Now().UnixMilli(), game.caravanRoadActive)
	}
	var out []simulation.SessionSnapshot
	for _, c := range game.caravanActors {
		if filterActive && !game.caravanRoadActive[c.Name] {
			continue
		}
		lease, ok := game.items.EntryPopulationLease(game.divisionID, c.Name)
		if !ok {
			continue
		}
		snap := simulation.SessionSnapshot{DivisionID: game.divisionID, CharacterID: c.ID, WorldInstance: 0, Population: lease, BodyRadius: 6, Appearance: &simulation.PeerAppearance{JobType: enterworld.DressedJob(c)}}
		game.deps.Read(game.divisionID, func() { snap.CombatEligible = enterworld.CharacterAlive(c) })
		snap.COS = game.items.PetPresentation(game.divisionID, c.Name)
		snap.World = game.items.Worlds.Snapshot(simulation.WorldKey(game.divisionID, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
		out = append(out, snap)
	}
	return out
}

/*
================
keepCaravanFit

Twice a second: an agent frozen, burnt, shocked or poisoned drinks a
universal pill (the native item, cooldown and all); one resting in town
has its gear repaired, so it leaves on every run whole.
================
*/
func (game *gameplayPlane) keepCaravanFit(c *enterworld.Character, unit *caravanai.AgentUnit, nowMs int64) {
	inTown := unit.State == caravanai.StateIdleInTown || unit.State == caravanai.StateRecruiting
	if !inTown && game.caravanRepaired != nil {
		delete(game.caravanRepaired, c.Name)
	}
	if unit.RespawnPending || unit.HP <= 0 || nowMs < game.caravanUpkeepAtMs[c.Name] {
		return
	}
	if game.caravanUpkeepAtMs == nil {
		game.caravanUpkeepAtMs = make(map[string]int64)
	}
	lead := int64(0)
	if game.caravanUpkeepAtMs[c.Name] == 0 && c.ID >= caravanActorIDBase {
		lead = ((c.ID - caravanActorIDBase) % 5) * 100
	}
	game.caravanUpkeepAtMs[c.Name] = nowMs + 500 - lead
	if game.items.ServerActorNeedsCure(game.divisionID, c.Name) {
		game.caravanUseItem(game.divisionID, c.Name, caravanai.UniversalPillItem)
	}
	if inTown && !game.caravanRepaired[c.Name] {
		game.publishCaravanAction(c, game.items.ServerActorRepair(game.divisionID, c.Name))
		if game.caravanRepaired == nil {
			game.caravanRepaired = make(map[string]bool)
		}
		game.caravanRepaired[c.Name] = true
	}
}

/*
================
caravanPrey / caravanStrikeable

A player out of a job suit is no party to the job war. caravanPrey is
what an agent observes: an online, living player in a suit.
caravanStrikeable re-reads the worn suit at the blow, so a target from a
grudge or a last attacker, or a suit taken off mid-fight, is never struck.
================
*/
func (game *gameplayPlane) caravanPrey(name string) (caravanai.PlayerPosition, bool) {
	p, ok := game.caravanPlayer(game.divisionID, name)
	return p, ok && p.HPPercent > 0 && p.JobType != domain.JobNone
}

func (game *gameplayPlane) caravanStrikeable(target *enterworld.Character) bool {
	strikeable := false
	game.deps.Read(game.divisionID, func() {
		strikeable = enterworld.CharacterAlive(target) && enterworld.DressedJob(target) != domain.JobNone
	})
	return strikeable
}

// caravanAmbushProximity marks any Thief within 14m of an escorted Trader as
// actively threatening the caravan so escorting Hunters peel immediately.
const caravanAmbushProximity = 140

/*
================
caravanLeaderWaypoint

Resolves the live position of the Trader or hirer an AI Hunter is protecting.
================
*/
func (game *gameplayPlane) caravanLeaderWaypoint(unit *caravanai.AgentUnit, roster []caravanai.AgentUnit) (caravanai.Waypoint, bool) {
	if unit.Role != caravanai.RoleHunter {
		return caravanai.Waypoint{}, false
	}
	leaderName := unit.EscortingTrader
	if leaderName == "" {
		leaderName = unit.HiredBy
	}
	if leaderName == "" {
		return caravanai.Waypoint{}, false
	}
	for i := range roster {
		if roster[i].Name == leaderName && !roster[i].RespawnPending && roster[i].HP > 0 {
			return caravanai.Waypoint{RegionID: roster[i].RegionID, X: roster[i].X, Y: roster[i].Y, Z: roster[i].Z}, true
		}
	}
	if p, ok := game.caravanPlayer(game.divisionID, leaderName); ok && p.HPPercent > 0 {
		return p.At, true
	}
	return caravanai.Waypoint{}, false
}
