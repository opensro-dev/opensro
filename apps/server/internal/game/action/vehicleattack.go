/*
===========================================================================

vehicleattack.go - a ridden vehicle that owns an attack fights on order

The rider's COS attack order (client 0x769E tag 2) reaches the vehicle's own
controller on the reference server as AI event 0x19, the order an attack pet
gets. Most vehicles own no attack and nothing strikes. The Dark Lizard and
the Behemoth do: characterdata gives each one default skill (22927, 22928),
and their scrolls say the transport can attack while it is ridden.

The fight itself is the companion's BATTLE (petcombat.go): the same target
rules, damage, rewards and frames. This file owns what differs in the
saddle. The two siege engines fight this way too (siege_engine.go). The vehicle moves in its rider's world, through the one movement
owner a rider's own move uses, and the monster's anger goes to the rider
(skillhostility.go). The rider never swings their own weapon.

The rider keeps the reins: a move, steer, stop or Trace of theirs ends the
fight, and so does stepping off. The wait for the next attack belongs to the
vehicle and outlives the fight, or an order repeated after every hit would
skip it.

INFERENCE: the vehicle closes in on a target out of its reach, as an attack
pet does with the same event; the original's walk under a rider was not
traced.

===========================================================================
*/

package action

import (
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// vehicleResteerMs is how often a vehicle walking to its target may take a
// new leg toward it.
const vehicleResteerMs = 500

/*
================
vehicleFights

A ride, transport or siege engine with an attack skill of its own.
================
*/
func vehicleFights(ref *enterworld.CharacterRef) bool {
	if band := ref.TidWord >> 11; band != cosBandRiding && band != cosBandTransport && !domain.SiegeEngineBand(band) {
		return false
	}
	for _, id := range ref.Parameters.DefaultSkillIDs {
		if id != 0 {
			return true
		}
	}
	return false
}

/*
================
orderVehicleAttack

The rider's order. It passes the attack pet's admission, asking for the
vehicle under its rider instead of a pet on foot. One command steers the
vehicle at a time, so a Trace the rider had running ends.
================
*/
func (rt *Runtime) orderVehicleAttack(division string, character, snapshot *enterworld.Character, command wire.CosCommand) OpResult {
	rt.ClearCombatIntent(division, character.Name)
	return rt.admitPetAttack(petAttackRequest{division: division, character: character, snapshot: snapshot,
		cosGID: command.CosGid, targetGID: command.TargetGid, nowMs: rt.Now().UnixMilli(), doors: rt.handlerDoors(), ridden: true})
}

/*
================
endVehicleAttack

The rider took the reins: the vehicle goes where it is steered.
================
*/
func (rt *Runtime) endVehicleAttack(division string, character *enterworld.Character, gid uint32) {
	key := petOwnerKey{division: division, name: strings.ToLower(character.Name), gid: gid}
	rt.cancelPetCombat(key, rt.petSessionFor(division, character.Name, gid), rt.Now().UnixMilli())
}

/*
================
vehicleAttackStep

This tick's view of a ridden vehicle's fight, or false when the vehicle,
its rider or the ride is gone.
================
*/
func (rt *Runtime) vehicleAttackStep(key petOwnerKey, state *petSession, nowMs int64) (petCombatStep, bool) {
	snapshot := rt.characterSnapshotCompanionAdmitted(key.division, state.character, func(live *enterworld.Character) bool {
		pet := live.CompanionByGID(key.gid)
		return pet != nil && pet.Summoned && pet.Mounted && pet.CurrentHP != 0 &&
			!live.DeletePending && enterworld.CharacterAlive(live) && !teleportBlocks(live.NativeTeleportMode)
	})
	if snapshot == nil {
		return petCombatStep{}, false
	}
	pet := snapshot.CompanionByGID(key.gid)
	ref, found := rt.cosReference(pet, snapshot)
	if !found {
		return petCombatStep{}, false
	}
	return petCombatStep{key: key, state: state, snapshot: snapshot, pet: pet, ref: ref, nowMs: nowMs}, true
}

/*
================
advanceVehicleAttack

One tick of a ridden vehicle's fight. handled is false when this companion
has none, and the ordinary companion tick runs.
================
*/
func (rt *Runtime) advanceVehicleAttack(key petOwnerKey, state *petSession, nowMs int64) (frames []simulation.Frame, handled bool) {
	if state.combat == nil || !state.combat.ridden {
		return nil, false
	}
	step, ok := rt.vehicleAttackStep(key, state, nowMs)
	if !ok {
		rt.cancelPetCombat(key, state, nowMs)
		return nil, false
	}
	if rt.companionMovementBlocked(key.division, step.snapshot, step.pet) {
		rt.pausePetCombat(key, state, nowMs)
		return nil, true
	}
	intent := state.combat
	at := rt.petStepPose(step)
	target, ok := rt.resolvePetCombatTarget(step, intent.target)
	if !ok || !samePlaneAdjacent(at, target.at) || rt.petTargetRefusal(step, target) != "" {
		rt.cancelPetCombat(key, state, nowMs)
		return nil, true
	}
	radius := rt.petTargetRadius(target)
	skill, ok := rt.petAttackSkill(step, intent, simulation.AttackTarget{Distance: float32(areaDistance(at, target.at)), BodyRadius: radius}, target.monster != nil)
	spacing := simulation.CombatSpacing{
		ActorBodyRadius:  simulation.BodyRadius(step.ref.Parameters.BodyRadius),
		TargetBodyRadius: simulation.BodyRadius(radius),
		ActionReach: reducedActionReach(float32(skill.ActionRange),
			cosParameter(step.ref, step.pet, rt.cosAbnormal(key.division, step.snapshot.Name, step.pet.GID), actionRangeCutParameter)),
	}
	if !ok || !spacing.Valid() {
		rt.cancelPetCombat(key, state, nowMs)
		return nil, true
	}
	if intent.castToken == 0 && (!spacing.Contains(at, target.at) || rt.riddenLineBlocked(step, target.at)) {
		return rt.approachRidden(step, target, spacing, at), true
	}
	return rt.strikeRidden(step, target, skill), true
}

/*
================
riddenLineBlocked

A wall between the vehicle and its target. Every cast asks before it
starts; one already started finishes, as every other caster's does.
================
*/
func (rt *Runtime) riddenLineBlocked(step petCombatStep, target simulation.Spawn) bool {
	if rt.LineOfSight == nil {
		return false
	}
	from, owner := rt.liveNav(simulation.WorldKey(step.key.division, step.snapshot.Name), step.snapshot, step.nowMs)
	return !rt.LineOfSight(from, owner, target)
}

/*
================
approachRidden

Walks the vehicle toward its target through the movement owner of the
rider's own moves, so walls, gates and the town's rules apply alike. A
vehicle that gets no closer, or stands in reach behind a wall, gives up and
tells its rider why.
================
*/
func (rt *Runtime) approachRidden(step petCombatStep, target petCombatTarget, spacing simulation.CombatSpacing, at simulation.Spawn) []simulation.Frame {
	intent := step.state.combat
	if !intent.pursuing {
		intent.pursuing = true
		intent.progress.reset()
	}
	distance := simulation.WorldDistance2D(at, target.at)
	if intent.progress.stalled(distance, at, false, step.nowMs) {
		rt.yieldPetBattle(step, petYield{kind: petRecoveryBattleStall, at: at,
			fields: log.Fields{"target": intent.target, "distance": distance, "region": at.RegionID}})
		return nil
	}
	if rt.MoveCOS == nil || step.nowMs-intent.approachAtMs < vehicleResteerMs {
		return nil
	}
	goal, disposition := spacing.ApproachGoal(at, target.at)
	if disposition == simulation.CombatApproachInvalid || disposition == simulation.CombatApproachHold {
		return nil
	}
	intent.approachAtMs = step.nowMs
	rt.bindResidentRegion(simulation.WorldKey(step.key.division, step.snapshot.Name), step.nowMs)
	request := simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode,
		RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z}
	return simFrames(rt.MoveCOS(step.key.division, step.state.character, step.pet.GID, simulation.EncodeClientMovementRequest(request)))
}

/*
================
strikeRidden

In reach: the vehicle stops, faces its target and attacks each time its
skill is ready.
================
*/
func (rt *Runtime) strikeRidden(step petCombatStep, target petCombatTarget, skill enterworld.SkillRow) []simulation.Frame {
	intent, state := step.state.combat, step.state
	intent.pursuing = false
	if step.nowMs < intent.releaseAtMs || intent.castToken == 0 && step.nowMs < intent.nextAttackMs {
		return nil
	}
	var frames []simulation.Frame
	if intent.castToken == 0 {
		key := simulation.WorldKey(step.key.division, step.snapshot.Name)
		stop, _ := rt.enterBasicAttackRange(state.character, step.snapshot, key, target.at, step.nowMs, rt.tickDoors())
		state.public = append(state.public, stop.Broadcast...)
		frames = simFrames(stop.Frames)
	}
	if intent.castToken == 0 && skill.ActionCastingTimeMs != 0 {
		cast := []wire.Frame{rt.openPetCast(step, intent, skill, target.gid)}
		state.vehicleReadyAtMs = intent.nextAttackMs
		state.public = append(state.public, cast...)
		return append(frames, simFrames(cast)...)
	}
	strike, ok := rt.strikePetTargets(step, target, skill)
	if !ok {
		rt.cancelPetCombat(step.key, state, step.nowMs)
		return frames
	}
	if intent.castToken == 0 {
		intent.nextAttackMs = step.nowMs + int64(intent.intervalMs)
		state.vehicleReadyAtMs = intent.nextAttackMs
	}
	intent.skillID, intent.castToken, intent.releaseAtMs = 0, 0, 0
	if strike.fatal {
		rt.cancelPetCombat(step.key, state, step.nowMs)
	}
	return append(frames, strike.frames...)
}
