/*
===========================================================================

follow.go - player Trace admission and persistent pursuit

Native command family 3 follows a living player. Its navigator
shares normal movement collision and publication, but never owns
a combat skill. The existing command slot provides cancellation ordering.

===========================================================================
*/
package action

import (
	"math"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	followInnerGap        = 50
	followOuterGap        = 80
	followMaximumDistance = 1000
	followOverlapInset    = 4
	followTurnThreshold   = math.Pi / 12
)

/*
================
stopFollowMovement

Command replacement must settle the issued leg as well as retire the
continuation. Other action families retain their own movement lifecycle.
The caller holds the division lock while checking and settling the command.
================
*/
func (rt *Runtime) stopFollowMovement(division string, character, snapshot *enterworld.Character) OpResult {
	key := simulation.WorldKey(division, character.Name)
	rt.basicAttackIntentsMu.Lock()
	intent := rt.basicAttackIntents[key]
	rt.basicAttackIntentsMu.Unlock()
	if !intent.FollowTarget {
		return OpResult{}
	}
	nowMs := rt.Now().UnixMilli()
	from := rt.liveSpawn(key, snapshot, nowMs)
	stopped, _ := rt.enterBasicAttackRange(character, snapshot, key, from, nowMs, rt.handlerDoors())
	return stopped
}

/*
================
beginFollow

Keep both actors in the same admitted world lifetime. Persisted characters
are not live native objects and cannot be followed while offline.
================
*/
func (rt *Runtime) beginFollow(division string, character *enterworld.Character, request wire.FollowTarget, nowMs int64) OpResult {
	snapshot := rt.characterSnapshot(division, character)
	if snapshot == nil || snapshot.DeletePending || !enterworld.CharacterAlive(snapshot) || teleportBlocks(snapshot.NativeTeleportMode) {
		return OpResult{DiagnosticRefusal: "follow-character-unavailable"}
	}
	// A rider may Trace: natively only attack (1) and skill (4) commands
	// are refused while mounted, never this family (3).
	if stand, seated := rt.standForSeatedCommand(division, character, nowMs); seated {
		return stand
	}
	if rt.hasOpenSkillCast(division, snapshot.Name) || rt.skillCastPostureBlocked(division, snapshot, nowMs) {
		return OpResult{DiagnosticRefusal: "follow-character-busy"}
	}
	intent := basicAttackIntent{
		FollowTarget: true, DivisionID: division, CharacterName: snapshot.Name, TargetGid: request.TargetGid,
	}
	if target, _, ok := rt.followActors(snapshot, intent, nowMs); ok {
		admission, exists := rt.characterAdmissions.Load(simulation.WorldKey(division, target.Name))
		if !exists {
			return OpResult{DiagnosticRefusal: "follow-target-unavailable"}
		}
		intent.FollowSession = admission.(populationAdmission).session
	} else {
		intent.FollowCaravan = true
		if _, _, valid := rt.followDestination(snapshot, intent, nowMs); !valid {
			return OpResult{DiagnosticRefusal: "follow-target-unavailable"}
		}
	}
	rt.Pending.Clear(grounditem.PendingKey(division, snapshot.Name))
	rt.setCombatIntent(intent)
	// beginFollow answers the 0x7045 handler: its commits are immediate.
	return rt.advanceFollowIntent(character, intent, nowMs, rt.handlerDoors())
}

/*
================
followActors

Native family 3 checks player type, life and adjacent sectors. The navigator
also retires at more than 1,000 units. Lease equality adds the
port's explicit world-instance boundary to those native object checks.
================
*/
func (rt *Runtime) followActors(actor *enterworld.Character, intent basicAttackIntent, nowMs int64) (*enterworld.Character, simulation.CombatSpacing, bool) {
	var spacing simulation.CombatSpacing
	if actor == nil || actor.DeletePending || !enterworld.CharacterAlive(actor) || teleportBlocks(actor.NativeTeleportMode) {
		return nil, spacing, false
	}
	target := rt.characterSnapshot(intent.DivisionID, rt.findCharacterByGid(intent.DivisionID, intent.TargetGid))
	if target == nil || target.ID == actor.ID || target.DeletePending || !enterworld.CharacterAlive(target) || teleportBlocks(target.NativeTeleportMode) {
		return nil, spacing, false
	}
	actorLease, actorOnline := rt.EntryPopulationLease(intent.DivisionID, actor.Name)
	targetLease, targetOnline := rt.EntryPopulationLease(intent.DivisionID, target.Name)
	if !actorOnline || !targetOnline || actorLease != targetLease {
		return nil, spacing, false
	}
	if intent.FollowSession != 0 {
		if _, current := rt.CharacterPopulationLease(intent.DivisionID, target.Name, intent.FollowSession); !current {
			return nil, spacing, false
		}
	}
	from := rt.liveSpawn(simulation.WorldKey(intent.DivisionID, actor.Name), actor, nowMs)
	to := rt.liveSpawn(simulation.WorldKey(intent.DivisionID, target.Name), target, nowMs)
	if !samePlaneAdjacent(from, to) || relative(from, to).length() > followMaximumDistance {
		return nil, spacing, false
	}
	spacing, ok := rt.playerToPlayerCombatSpacing(actor, target, followInnerGap)
	return target, spacing, ok
}

/*
================
followGoal

The native pursuit holds inside the outer band and aims for the inner band. Overlapping
bodies back away by the sum of their radii. The native direction is 3D,
but movement keeps the actor's height until navigation resolves the floor.
================
*/
func followGoal(from, target simulation.Spawn, spacing simulation.CombatSpacing) (simulation.Spawn, bool) {
	delta := relative(from, target)
	distance := delta.length()
	bodies := float32(int32(spacing.ActorBodyRadius) + int32(spacing.TargetBodyRadius))
	travel := distance - bodies - followInnerGap
	if distance < bodies-followOverlapInset {
		travel = -bodies
	} else if distance <= bodies+followOuterGap {
		return from, false
	}
	if distance == 0 || !spacing.Valid() {
		return from, false
	}
	// The native navigator stores the normalized vector, displacement and
	// translated goal as float32 before truncating packet coordinates.
	direction := delta.normalized()
	x := float32(float64(from.X) + float64(direction.x*travel))
	z := float32(float64(from.Z) + float64(direction.z*travel))
	point := simulation.Vec3{X: float64(x), Y: from.Y, Z: float64(z)}
	region := simulation.RegionIDFromSeedLocal(from.RegionID, point.X, point.Z, simulation.NativeRegionSize)
	point = simulation.SeedLocalToRegionLocal(from.RegionID, region, point, simulation.NativeRegionSize)
	return simulation.NormalizeSpawnFrame(simulation.Spawn{
		RegionID: region, X: math.Trunc(point.X), Y: math.Trunc(point.Y), Z: math.Trunc(point.Z), Angle: from.Angle,
	}), true
}

/*
================
advanceFollowIntent

No cast lookup, cooldown or damage path can run for this command. Retain
the intent while waiting in range so a moving target can lead again.
================
*/
func (rt *Runtime) advanceFollowIntent(character *enterworld.Character, intent basicAttackIntent, nowMs int64, doors characterDoors) OpResult {
	snapshot := rt.characterSnapshot(intent.DivisionID, character)
	to, spacing, ok := rt.followDestination(snapshot, intent, nowMs)
	if !ok || rt.skillCastPostureBlocked(intent.DivisionID, snapshot, nowMs) {
		rt.ClearCombatIntent(intent.DivisionID, intent.CharacterName)
		if snapshot != nil && !teleportBlocks(snapshot.NativeTeleportMode) && enterworld.CharacterAlive(snapshot) {
			key := simulation.WorldKey(intent.DivisionID, snapshot.Name)
			from := rt.liveSpawn(key, snapshot, nowMs)
			stopped, _ := rt.enterBasicAttackRange(character, snapshot, key, from, nowMs, doors)
			return stopped
		}
		return OpResult{}
	}
	key := simulation.WorldKey(intent.DivisionID, snapshot.Name)
	from := rt.liveSpawn(key, snapshot, nowMs)
	goal, move := followGoal(from, to, spacing)
	if !move || !rt.pursuitSteerDue(intent, key, snapshot, to, nowMs) {
		return OpResult{}
	}
	world := rt.liveWorld(key, snapshot, nowMs)
	if world.MovingAt(nowMs) {
		heading, valid := simulation.HeadingFromMovement(from, goal)
		turn := float64(int16(heading-from.Angle)) * 2 * math.Pi / 65536
		if valid && math.Abs(turn) <= followTurnThreshold {
			return OpResult{}
		}
	}
	return rt.commitIntentMovement(character, snapshot, intentMovement{
		intent: intent, from: from, target: to, goal: goal, nowMs: nowMs,
	}, doors)
}

/*
================
commitRiddenIntentMovement

A rider's pursuit step is the vehicle's move. Natively Trace is admitted
mounted (it tests the mount only for attack and skill commands), and a
ridden step belongs to the vehicle's movement owner as the client's own
0x769E move does: the acknowledgement names the COS GID and the vehicle
keeps its own speeds and mode, so the rider's run switch is not sent. A
refused step is transient, as a walker's is, and is retried next tick.
================
*/
func (rt *Runtime) commitRiddenIntentMovement(character, snapshot *enterworld.Character, move intentMovement) OpResult {
	intent, nowMs := move.intent, move.nowMs
	ride := snapshot.MountedCOS()
	if rt.MoveCOS == nil || ride == nil || ride.CurrentHP == 0 || rt.cosMovementBlocked(intent.DivisionID, snapshot) {
		return OpResult{}
	}
	rt.endVehicleAttack(intent.DivisionID, character, ride.GID)
	key := simulation.WorldKey(intent.DivisionID, character.Name)
	rt.bindResidentRegion(key, nowMs)
	request := simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode,
		RegionID: move.goal.RegionID, X: move.goal.X, Y: move.goal.Y, Z: move.goal.Z}
	frames := rt.MoveCOS(intent.DivisionID, character, ride.GID, simulation.EncodeClientMovementRequest(request))
	acknowledged := false
	for _, frame := range frames {
		acknowledged = acknowledged || frame.Opcode == simulation.OpMovementAck
	}
	if !acknowledged {
		return OpResult{}
	}
	world := rt.liveWorld(key, snapshot, nowMs)
	intent.ApproachTargetSample = move.target
	intent.ApproachIssuedAtMs = nowMs
	intent.HasApproach = true
	intent.ApproachMovementRevision = world.GroundRevision()
	rt.setCombatIntent(intent)
	return OpResult{Frames: frames}
}

// followDestination pins Trace to its original target kind. Only the live
// event animal in the follower's population may use the non-player path.
func (rt *Runtime) followDestination(actor *enterworld.Character, intent basicAttackIntent, nowMs int64) (simulation.Spawn, simulation.CombatSpacing, bool) {
	var to simulation.Spawn
	var spacing simulation.CombatSpacing
	if !intent.FollowCaravan {
		target, space, ok := rt.followActors(actor, intent, nowMs)
		if !ok {
			return to, spacing, false
		}
		return rt.liveSpawn(simulation.WorldKey(intent.DivisionID, target.Name), target, nowMs), space, true
	}
	if rt.Monsters == nil || actor == nil || actor.DeletePending || !enterworld.CharacterAlive(actor) || teleportBlocks(actor.NativeTeleportMode) {
		return to, spacing, false
	}
	lease, online := rt.EntryPopulationLease(intent.DivisionID, actor.Name)
	if !online {
		return to, spacing, false
	}
	target, ok := rt.Monsters.GetInPopulation(intent.DivisionID, lease, intent.TargetGid)
	if !ok || !target.Ref.EventActor || target.CurrentHP == 0 {
		return to, spacing, false
	}
	mover, ok := rt.Monsters.Mover(intent.DivisionID, intent.TargetGid)
	if !ok {
		return to, spacing, false
	}
	pose := mover.LivePoseAt(nowMs, nil)
	to = simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
	from := rt.liveSpawn(simulation.WorldKey(intent.DivisionID, actor.Name), actor, nowMs)
	if !samePlaneAdjacent(from, to) || relative(from, to).length() > followMaximumDistance {
		return to, spacing, false
	}
	spacing, ok = rt.playerToMonsterCombatSpacing(actor, target, followInnerGap)
	return to, spacing, ok
}
