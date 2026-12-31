/*
===========================================================================

groundapproach.go - retire only the action whose ground approach collided

Movement queues terminal revisions without taking the action lock. The action
tick retires matching commands and enqueues their release before admitting a
later command, preserving both lock order and the native command-count lifetime.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
groundApproachStop
================
*/
type groundApproachStop struct {
	division, name string
	revision       uint64
}

// maxGroundApproachLaneRun bounds how many stops one division-lane hold
// retires before the lane is released and re-taken (#1820 D): the cached
// lane keeps a backed-up drain from re-queuing behind request work, and
// the cap keeps the worst-case lane hold at a run of stops (~200 ns each
// on the plain path) instead of the whole backed-up queue.
const maxGroundApproachLaneRun = 64

// heldApproachBit marks the revision of a held pickup (holdApproach). No walk's
// revision counts that far, so neither can retire the other.
const heldApproachBit = uint64(1) << 63

/*
================
RetireGroundApproach

Called under the movement owner lock. Coalescing retains the latest terminal
motion revision; only the current action can still own that revision.
================
*/
func (rt *Runtime) RetireGroundApproach(divisionID, characterName string, revision uint64) {
	if revision != 0 {
		rt.groundApproachStops.Store(simulation.WorldKey(divisionID, characterName), groundApproachStop{divisionID, characterName, revision})
	}
}

/*
================
approachStopQueued

Whether a pickup's walk was already stopped (a blocked step, a knockdown) and
only waits for the next drain to release it. One maturing in the same tick
must not start the walk again.
================
*/
func (rt *Runtime) approachStopQueued(pending grounditem.Pending) bool {
	value, queued := rt.groundApproachStops.Load(simulation.WorldKey(pending.DivisionID, pending.CharacterName))
	return queued && value.(groundApproachStop).revision == pending.MovementRevision
}

/*
================
retireGroundApproaches

The division lane is cached across consecutive stops of one division
(#1820 D): after a stalled tick the queue can hold thousands of stops,
and re-taking the lane (and the maintenance read gate inside it) for each
one multiplied both the lock churn and the chances to be descheduled
mid-drain. Range order is untouched, so stops retire in exactly the old
sequence; only the redundant lane acquisitions between neighbours of
the same division are gone. The run is capped
(maxGroundApproachLaneRun) so request work in the division waits at
most one bounded run, never the whole queue.
================
*/
func (rt *Runtime) retireGroundApproaches() {
	division := ""
	run := 0
	var unlock func()
	release := func() {
		if unlock != nil {
			unlock()
			unlock = nil
		}
	}
	defer release()
	rt.groundApproachStops.Range(func(key, value any) bool {
		stop := value.(groundApproachStop)
		if stop.division != division || run >= maxGroundApproachLaneRun {
			release()
			unlock = rt.lockDivision(stop.division)
			division = stop.division
			run = 0
		}
		run++
		// Forget and a newer terminal event may replace the queued owner while
		// this drain waits for the action door. Never consume their replacement.
		if !rt.groundApproachStops.CompareAndDelete(key, value) {
			return true
		}
		pickup := rt.Pending.ClearGroundRevision(grounditem.PendingKey(stop.division, stop.name), stop.revision)
		rt.basicAttackIntentsMu.Lock()
		intent, ok := rt.basicAttackIntents[key.(string)]
		combat := ok && intent.HasApproach && intent.ApproachMovementRevision == stop.revision
		if combat && rt.approachesStructure(stop.division, intent) {
			// Against the structure's footing: in contact, not released.
			intent.HasApproach, intent.StructureContact = false, true
			rt.basicAttackIntents[key.(string)] = intent
			combat = false
		} else if combat {
			delete(rt.basicAttackIntents, key.(string))
		}
		rt.basicAttackIntentsMu.Unlock()
		var frames []wire.Frame
		if pickup {
			// Inference: retiring the blocked pickup completes its command. The
			// client 75BAA0 count consumer needs the same release as other endings.
			state := wire.ReleaseActionState()
			state.State = rt.actionQueueCount(stop.division, stop.name)
			frames = append(frames, wire.Frame{Opcode: wire.OpActionState, Payload: state.Encode()})
		}
		if combat {
			if value, exists := rt.actionSessions.Load(key); exists {
				if frame := rt.retireActionSession(value.(actionSessionPublication)); frame != nil {
					frames = append(frames, *frame)
				}
			}
		}
		if len(frames) > 0 && rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(stop.division, stop.name, frames)
		}
		return true
	})
}

/*
================
approachesStructure

Whether a combat approach walks toward a fortress structure. A structure's
record body radius is zero, and the reference server measures a normal
attack's range centre to centre from both actors' record radii plus the
reach, with no structure branch; its pursuit walks through the ordinary
move handler. The structure's footing event zone (eventzonedata type 1
for the fort stone and the towers) stops that walk at the model's edge,
outside the range. Neither binary shows the step between, and retail
melee players do break fort stones, so the original must take the footing
contact as reach. Inference: a walk stopped against the targeted
structure is contact, held while the attacker stands within reach of
that structure's own footing (structureFootingReached).
================
*/
func (rt *Runtime) approachesStructure(division string, intent basicAttackIntent) bool {
	if intent.FollowTarget || rt.Monsters == nil {
		return false
	}
	target, ok := rt.Monsters.Get(division, intent.TargetGid)
	return ok && target.Ref.Structure
}

/*
================
structureAttackReach

Whether an attack intent's attacker stands in reach of its target, a
structure's footing counting as reach (structureFootingReached), and
whether its approach ended blocked out of that reach: the walk met
something else, and the command ends as any blocked approach does (its
release follows through the action-session retirement).
================
*/
func (rt *Runtime) structureAttackReach(intent basicAttackIntent, target *monster.Instance, spacing simulation.CombatSpacing, actor, targetAt simulation.Spawn) (inReach, blocked bool) {
	inReach = spacing.Contains(actor, targetAt) ||
		target != nil && rt.structureFootingReached(*target, spacing, actor, targetAt)
	return inReach, !inReach && intent.StructureContact
}

/*
================
structureFootingReached

Whether an attacker stands within its action's range of a structure's
footing, the zone's nav cells the movement owner reads
(StructureFootingDistance): attacker body plus reach from the footing's
edge, as the range is from a body's centre for every other target.
================
*/
func (rt *Runtime) structureFootingReached(target monster.Instance, spacing simulation.CombatSpacing, actor, targetAt simulation.Spawn) bool {
	if !target.Ref.Structure || rt.StructureFootingDistance == nil || !spacing.Valid() {
		return false
	}
	distance, ok := rt.StructureFootingDistance(targetAt, actor, rt.structureZoneName(target.Nest.EventStructID))
	return ok && distance <= spacing.AdmissionRadius()
}

/*
================
structureZoneName

The event-zone codename a structure's nest names by id (eventzonedata),
or "" for none.
================
*/
func (rt *Runtime) structureZoneName(id uint32) string {
	if id == 0 {
		return ""
	}
	for name, zone := range rt.gateZones {
		if zone.id == id {
			return name
		}
	}
	return ""
}
