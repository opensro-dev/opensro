/*
===========================================================================
petwolfhunt.go - port-only Blood Hunt and credited companion bonus hits.
===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	wolfHuntReuseMs     = 8000
	wolfHuntSlowMs      = 3000
	wolfHuntSlowPercent = 30
	wolfHuntShieldMs    = 10000
	wolfHuntRange       = 8 * petAreaPerMeter
	wolfHuntMaxRange    = 12 * petAreaPerMeter
)

/*
================
wolfHuntState
================
*/
type wolfHuntState struct {
	reuseAt int64
	ready   bool
}

/*
================
refreshWolfHunt

The kill settlement already holds the character door. Use the live
actor and the pet's division-owned session without taking another copy.
================
*/
func (rt *Runtime) refreshWolfHunt(division string, owner *enterworld.Character) {
	if !rt.AttackPetExpansion || !enterworld.CharacterAlive(owner) || rt.inTown(division, owner) {
		return
	}
	for _, pet := range owner.Companions() {
		if !pet.Summoned || pet.CurrentHP == 0 || pet.BroodStage != 0 ||
			companion.PetKind(pet.Codename) != "Wolf" || !rt.petExpansionAllowed(owner, pet) {
			continue
		}
		state := rt.petSessionFor(division, owner.Name, pet.GID)
		if state == nil || !state.ready || state.mover.AnyFollower() == nil {
			continue
		}
		skill, _, ok := companion.Passive(pet, "Blood Hunt", companion.ModifiersFor(pet))
		if ok && skill.Option >= 2 {
			state.wolf.hunt = wolfHuntState{ready: true}
		}
	}
}

/*
================
beginWolfHunt

The automatic lunge is a PvE bite, seated by the existing
navigation path. An obstructed attack order can still approach normally.
================
*/
func (rt *Runtime) beginWolfHunt(step *petCombatStep, target petCombatTarget, spacing simulation.CombatSpacing, from simulation.Spawn) []wire.Frame {
	hunt := &step.state.wolf.hunt
	if hunt.reuseAt > step.nowMs || step.pet.Training.Queued != 0 ||
		target.monster == nil || target.monster.Ref.Structure ||
		!rt.petExpansionAllowed(step.snapshot, step.pet) || rt.inTownAt(step.key.division, step.snapshot, step.nowMs) ||
		townRegion(from.RegionID) || townRegion(target.at.RegionID) || !samePlaneAdjacent(from, target.at) {
		return nil
	}
	skill, _, ok := companion.Passive(step.pet, "Blood Hunt", companion.ModifiersFor(step.pet))
	if !ok {
		return nil
	}
	reach := uint32(wolfHuntRange)
	if skill.Option == 3 {
		reach = wolfHuntMaxRange
	}
	if math.Hypot(areaDistance(from, target.at), target.at.Y-from.Y) > float64(reach) {
		return nil
	}
	follower := step.state.mover.AnyFollower()
	world, _ := follower.Presentation()
	nav := world.LiveOwnerAt(step.nowMs)
	if rt.LineOfSight != nil && !rt.LineOfSight(from, nav, target.at) {
		return nil
	}
	var frames []wire.Frame
	contact := float64(spacing.ActorBodyRadius + spacing.TargetBodyRadius)
	if areaDistance(from, target.at) > contact+1 {
		goal, ok := chargeSkillGoal(from, target.at, reach, contact)
		if !ok {
			return nil
		}
		travel, ok := rt.planSkillTravel(step.snapshot.Name, from, nav, goal)
		if !ok || !spacing.Contains(travel.to, target.at) ||
			rt.LineOfSight != nil && !rt.LineOfSight(travel.to, travel.owner, target.at) {
			return nil
		}
		to := travel.to
		to.Angle, _ = simulation.HeadingFromMovement(to, target.at)
		frames = append(frames, wire.Frame{Opcode: wire.OpObjectSourceCorrection, Payload: wire.ObjectSourceCorrection{
			Gid: step.pet.GID, Position: wire.Position{RegionID: to.RegionID, X: float32(to.X), Y: float32(to.Y), Z: float32(to.Z), Heading: to.Angle},
		}.Encode()})
		follower.Displace(to, step.nowMs)
	}
	*hunt = wolfHuntState{reuseAt: step.nowMs + wolfHuntReuseMs}
	step.huntTier = skill.Option
	return frames
}

/*
================
grantWolfHuntShield

Only the committed killing hit contributes. Its damage is the
HP removed by that hit, excluding overkill.
================
*/
func (rt *Runtime) grantWolfHuntShield(step petCombatStep, damage uint32) {
	if damage == 0 {
		return
	}
	maxHP, _, _, _ := rt.playerKeeperVitals(step.key.division, step.snapshot)
	if maxHP <= 0 {
		return
	}
	gid := enterworld.ObjectIDForCharacter(step.snapshot)
	key := petShieldKey{step.key.division, gid}
	shield := petShield{key: key, source: step.key, name: step.snapshot.Name,
		amount: damage, maxHP: uint32(maxHP), until: step.nowMs + wolfHuntShieldMs, publishAt: step.nowMs + 500, hunt: true}
	rt.petShields.Lock()
	if rt.petShields.huntRows == nil {
		rt.petShields.huntRows = make(map[petShieldKey]petShield)
	}
	if old := rt.petShields.huntRows[key]; old.until > step.nowMs && old.source == shield.source {
		shield.amount = uint32(min(uint64(math.MaxUint32), uint64(old.amount)+uint64(damage)))
	}
	rt.petShields.huntRows[key] = shield
	rt.petShields.Unlock()
	rt.queueMonsterLegFrames([]simulation.DivisionFrames{{DivisionID: step.key.division, SourceGID: gid,
		Frames: simFrames([]wire.Frame{petShieldFrame(shield, step.nowMs, false)})}})
}

/*
================
grantRendKillShield
================
*/
func (rt *Runtime) grantRendKillShield(step petCombatStep, damage uint32) {
	skill, _, ok := companion.Passive(step.pet, "Blood Hunt", companion.ModifiersFor(step.pet))
	if ok && skill.Option == 3 {
		rt.grantWolfHuntShield(step, damage)
	}
}

/*
================
wolfBonusHit

Use the normal expected-HP, rewards and audience doors. No raw HP mutation,
recursive cast, attack charge or duplicate reward settlement. The HP the
hit took reaches the monster's holders with the tick's other changes
(monstervitals.go); only the damage label and the kill ride this hit.
================
*/
func (rt *Runtime) wolfBonusHit(step petCombatStep, mob monster.Instance, damage uint32, reason string) {
	if damage == 0 || mob.CurrentHP == 0 {
		return
	}
	// The population selectors that feed this sink skip the owner's attack
	// validation; a bandit of the owner's own side takes no bonus (#2080).
	if rt.companionMonsterRefusal(step.key.division, step.snapshot, step.pet, mob, step.nowMs) != 0 {
		return
	}
	hit, committed := rt.commitCompanionCreditedMonsterHit(step.key.division, step.state.character, step.snapshot, step.pet.GID, enterworld.SkillRow{}, mob, combat.Result{Damage: damage}, reason, step.nowMs)
	if !committed {
		return
	}
	if action := wolfBonusEmote(reason); action != 0 {
		rt.wolfEmote(step.key.division, mob.Gid, action)
	}
	result := rt.creditedHitResult(step.key.division, mob, hit, nil, step.nowMs)
	if reason == "pet-gear-element" || reason == "pet-gear-proc" {
		result.ActorPrivate = append(result.ActorPrivate, abnormalDamageFrame(mob.Gid, hit.impacts[0].Damage))
	}
	var batches []simulation.DivisionFrames
	if len(result.Broadcast) > 0 {
		batches = append(batches, simulation.DivisionFrames{DivisionID: step.key.division, SourceGID: mob.Gid, Frames: simFrames(result.Broadcast)})
	}
	if len(result.ActorPrivate) > 0 {
		batches = append(batches, simulation.DivisionFrames{DivisionID: step.key.division, OnlyCharacterID: step.state.character.ID, Frames: simFrames(result.ActorPrivate)})
	}
	batches = append(batches, recipientDivisionFrames(step.key.division, result.Recipients)...)
	rt.queueMonsterLegFrames(rt.sealTickPrivate(batches))
}
