/*
===========================================================================

basicattack_pursuit.go - an attack's pursuit and its entry into range

The movement half of the attack intent loop (basicattack.go): when to
re-steer toward a moving target, where an approach leg aims, committing
the leg, and the ownership transfer from movement to combat once the
target is in reach.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// Reference server: target-range navigation has a 100 ms floor.
// Waiting 500 ms (or for a reach-relative drift threshold) lets short legs
// expire and repeatedly strands the actor outside live attack range.
// The simulation owns scheduling; this owner only gates goal publication.
const attackPursuitResteerMinMs = 100

const attackPursuitPositionEpsilon = 0.01

// EnvCastFinishesWalk turns on the walk finish at range entry ("on", "1",
// "true"). Port-only, custom: the port's client walks its own ground moves
// at once and leads the server by one round trip, which the v1.150 client
// never does, so a cast pressed on arrival met a server copy still short of
// the goal and the range entry's stop pulled the client back (#6419).
const EnvCastFinishesWalk = "SRO_CAST_FINISHES_WALK"

// castFinishWalkMaxMs is the most of a ground walk the range entry finishes
// ahead of the server's clock: the client's lead of one round trip, measured
// at 330 to 352 ms in #6419. A longer remainder is a cast pressed mid-walk
// and keeps the native stop where the caster is.
const castFinishWalkMaxMs = 400

/*
==================
pursuitSteerDue

Whether a pursuing intent may publish a new approach goal. Never replace a
young goal. Once the packet floor expires, an in-flight leg is replaced
only for changed target geometry. A leg that has already settled may be
replaced from the current sample even for smaller drift: live range already
proved the actor is out of reach, so suppressing it forever would strand
the engage.
==================
*/
func (rt *Runtime) pursuitSteerDue(intent basicAttackIntent, worldKey string, snapshot *enterworld.Character, target simulation.Spawn, nowMs int64) bool {
	if !intent.HasApproach {
		return true
	}
	world := rt.liveWorld(worldKey, snapshot, nowMs)
	approachInFlight := world.MovingAt(nowMs)
	targetMoved := simulation.WorldDistance2D(intent.ApproachTargetSample, target) > 0.01
	young := nowMs-intent.ApproachIssuedAtMs < attackPursuitResteerMinMs
	return !young && (!approachInFlight || targetMoved)
}

/*
==================
approachIntentTarget

Publishes one approach leg toward the intent's target, a monster or a
player, and records the sample it was authored from. The leg is aimed
where the pursuer meets a moving target (simulation.LeadTarget,
port-only), so it outlasts the re-steer tick instead of stopping short.
==================
*/
func (rt *Runtime) approachIntentTarget(character, snapshot *enterworld.Character, intent basicAttackIntent, spacing simulation.CombatSpacing, from, target simulation.Spawn, nowMs int64, doors characterDoors) OpResult {
	aim := rt.pursuitAim(snapshot, intent, spacing, from, target, nowMs)
	goal, disposition := spacing.ApproachGoal(from, aim)
	if disposition == simulation.CombatApproachInvalid {
		rt.ClearCombatIntent(intent.DivisionID, intent.CharacterName)
		return OpResult{}
	}
	if disposition == simulation.CombatApproachHold {
		// Range admission and goal derivation consume the same live sample, so
		// this is only a quantisation/coordinate-boundary no-op. Keep the
		// identity latch; the next authoritative tick will sample again.
		return OpResult{}
	}
	return rt.commitIntentMovement(character, snapshot, intentMovement{
		intent: intent, from: from, target: target, goal: goal, nowMs: nowMs,
	}, doors)
}

/*
==================
pursuitAim

Where an approach leg aims: the target led along its velocity since the
last leg, at the speed the pursuer will run the leg (a follow always
runs, commitIntentMovement).
==================
*/
func (rt *Runtime) pursuitAim(snapshot *enterworld.Character, intent basicAttackIntent, spacing simulation.CombatSpacing, from, target simulation.Spawn, nowMs int64) simulation.Spawn {
	world := rt.liveWorld(simulation.WorldKey(intent.DivisionID, snapshot.Name), snapshot, nowMs)
	walk, run := world.MovementSpeeds()
	speed := run
	if world.MovementMode == simulation.WalkMode && !intent.FollowTarget {
		speed = walk
	}
	previous := simulation.LeadSample{
		At: intent.ApproachTargetSample, AtMs: intent.ApproachIssuedAtMs, Exists: intent.HasApproach,
	}
	return simulation.LeadTarget(from, target, previous, nowMs, float64(speed), spacing.StandOffRadius())
}

/*
================
intentMovement

Combat and follow derive different goals but share navigation admission,
authoritative movement commits and actor/peer publication.
================
*/
type intentMovement struct {
	intent             basicAttackIntent
	from, target, goal simulation.Spawn
	nowMs              int64
}

/*
================
commitIntentMovement
================
*/
func (rt *Runtime) commitIntentMovement(character, snapshot *enterworld.Character, move intentMovement, doors characterDoors) OpResult {
	// The reference server's pursuit tick dispatches
	// its pursuit walk through the character's move command handler, which
	// drops the move when vt+0x5A0 (the motion-change lock, which asks
	// the attack lock) is true.
	if rt.PlayerAttackLocked(move.intent.DivisionID, character.Name) {
		return OpResult{}
	}
	// The same handler drops the move of a held player (playerhold.go): it
	// keeps its command and walks once it is free.
	if rt.walkHeldUntil(move.intent.DivisionID, character.Name, move.nowMs) != 0 {
		return OpResult{}
	}
	if mountedOnCOS(snapshot) {
		return rt.commitRiddenIntentMovement(character, snapshot, move)
	}
	intent, from, target, goal, nowMs := move.intent, move.from, move.target, move.goal, move.nowMs
	worldKey := simulation.WorldKey(intent.DivisionID, character.Name)
	_, fromOwner := rt.liveNav(worldKey, snapshot, nowMs)
	goal, walk, refusal := rt.admitGroundWalk(snapshot.Name, from, fromOwner, goal)
	if refusal != nil || simulation.WorldDistance2D(from, goal) < attackPursuitPositionEpsilon {
		// Collision/path ownership can be transient (the target may move
		// back into reach or open a route). It is not a terminal command
		// refusal, so preserve the engage state and re-evaluate next tick.
		return OpResult{}
	}
	var ack []byte
	var runChanged bool
	var movementRevision uint64
	var movementState simulation.WorldState
	rt.bindResidentRegion(worldKey, nowMs)
	if !doors.update(character, "basic-attack-approach", func() bool {
		if character.DeletePending {
			return false
		}
		state := rt.Worlds.Update(simulation.WorldKey(intent.DivisionID, character.Name),
			func() simulation.WorldState { return simulation.SeedWorldState(character) },
			func(world *simulation.WorldState) {
				request := simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode,
					RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z}
				mode := world.MovementMode
				if intent.FollowTarget && mode != simulation.RunMode {
					mode = simulation.RunMode
					runChanged = true
				}
				result := simulation.ApplyMove(world, enterworld.ObjectIDForCharacter(character), request, mode, nowMs)
				if result.LiveBefore == from {
					world.CommitWalk(walk.Spans, walk.Rest)
				}
				ack = result.AckPayload
			})
		writeBackWorld(character, state)
		movementRevision = state.GroundRevision()
		movementState = state
		return true
	}) || len(ack) == 0 {
		rt.ClearCombatIntent(intent.DivisionID, intent.CharacterName)
		return OpResult{}
	}
	intent.ApproachTargetSample = target
	intent.ApproachIssuedAtMs = nowMs
	intent.HasApproach = true
	intent.StructureContact = false
	intent.ApproachMovementRevision = movementRevision
	rt.setCombatIntent(intent)
	frames := []wire.Frame{{Opcode: simulation.OpMovementAck, Payload: ack,
		Current: func() bool { return rt.Worlds.GroundPathCurrent(worldKey, movementState) }}}
	if runChanged {
		// The reference server switches a pursuing walker to run after issuing its goal.
		frames = append(frames, wire.Frame{Opcode: wire.OpObjectStateRefresh, Payload: wire.ObjectStateRefresh{
			Gid: enterworld.ObjectIDForCharacter(character), StateType: wire.StateChannelMove, Value: simulation.RunMode,
		}.Encode()})
	}
	return OpResult{Frames: frames, Broadcast: frames}
}

/*
==================
enterBasicAttackRange

enterBasicAttackRange is the movement-to-combat ownership transfer. It
samples no clock and consumes the same live target pose used by range
admission. In one character-authority update it settles any pursuit leg,
derives the region-aware target bearing, commits that yaw, then publishes
B2F5 before B245. B2F5 owns path halt and peer correction, but the v1.150
client deliberately skips its yaw write for the locally controlled actor.
The stationary B245 that follows omits bit 3 because that bit starts actor
movement. The new client consumes the authoritative heading from B2F5;
original-client local facing requires a separate native-equivalence review.
==================
*/
func (rt *Runtime) enterBasicAttackRange(
	character, snapshot *enterworld.Character,
	worldKey string,
	target simulation.Spawn,
	nowMs int64,
	doors characterDoors,
) (OpResult, bool) {
	world := rt.liveWorld(worldKey, snapshot, nowMs)
	live := world.LiveSpawnAt(nowMs)
	heading, hasHeading := simulation.HeadingFromMovement(live, target)
	needsCorrection := world.MoveSegment.Valid() || (hasHeading && live.Angle != heading)
	if !needsCorrection {
		return OpResult{}, true
	}
	var committed simulation.Spawn
	accepted := doors.update(character, "basic-attack-enter-range", func() bool {
		if character.DeletePending {
			return false
		}
		state := rt.Worlds.Update(worldKey,
			func() simulation.WorldState { return simulation.SeedWorldState(character) },
			func(current *simulation.WorldState) {
				// CTF actors must spend the entire walk at their actual run speed.
				settle := nowMs
				if !snapshot.RuntimeOnly || current.Spawn.RegionID != flagWarArenaRegionID {
					settle = rt.rangeEntrySettleMs(*current, target, nowMs)
				}
				current.SettleLive(settle)
				if nextHeading, ok := simulation.HeadingFromMovement(current.Spawn, target); ok {
					current.Spawn.Angle = nextHeading
				}
				committed = current.Spawn
			})
		writeBackWorld(character, state)
		return true
	})
	if !accepted {
		return OpResult{}, false
	}
	rt.bindResidentRegion(worldKey, nowMs)
	correction := sourceCorrectionFrame(snapshot, committed)
	return OpResult{Frames: []wire.Frame{correction}, Broadcast: []wire.Frame{correction}}, true
}

/*
================
CastFinishesWalkFromEnv
================
*/
func CastFinishesWalkFromEnv() bool {
	return transportSwitch(EnvCastFinishesWalk)
}

/*
================
rangeEntrySettleMs

When the range entry settles the caster: now, natively. With
CastFinishesWalk on, a ground walk that arrives within castFinishWalkMaxMs
settles at its goal instead, when the goal is no farther from the target
than the live point, so the reach admitted at the live point still holds.
The goal is one the movement lane already admitted.
================
*/
func (rt *Runtime) rangeEntrySettleMs(world simulation.WorldState, target simulation.Spawn, nowMs int64) int64 {
	segment := world.MoveSegment
	if !rt.CastFinishesWalk || !segment.Valid() || !segment.Ground {
		return nowMs
	}
	remaining := segment.ArrivesAtMs - nowMs
	if remaining <= 0 || remaining > castFinishWalkMaxMs {
		return nowMs
	}
	live, goal := world.LiveSpawnAt(nowMs), world.LiveSpawnAt(segment.ArrivesAtMs)
	if simulation.WorldDistance2D(goal, target) > simulation.WorldDistance2D(live, target) {
		return nowMs
	}
	return segment.ArrivesAtMs
}
