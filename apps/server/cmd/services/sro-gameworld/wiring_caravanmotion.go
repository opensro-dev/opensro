/*
===========================================================================

wiring_caravanmotion.go - publish a caravan actor's actual travel to one viewer

Keep the native movement frames. Reuse an accepted straight leg until its
end or a course change. A dynamic pursuit with no leg gets only a short lead.

===========================================================================
*/
package main

import (
	"math"

	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// A scheduled tick rounded to integer milliseconds can be one ms early.
	caravanClockSlopMs      int64 = 1
	caravanPruneIntervalMs  int64 = 10000
	caravanTeleportStep           = 32
	caravanStepEpsilon            = 0.01
	caravanDynamicLeadMs          = 300
	caravanDynamicRefreshMs       = 200
	caravanLegRefreshMs           = 1000
	caravanCourseCosine           = 0.999
	caravanSpeedBytes             = 12
)

type caravanView struct {
	session string
	gid     uint32
}

type caravanSpeed struct {
	walk, run float32
}

type caravanPublication struct {
	speed  caravanSpeed
	mover  uint32
	mode   uint8
	nextMs int64
	goal   worldgeom.RegionXZ
}

/*
================
advance

Movement is attached to the current rider or mount. A change of mover,
gait or speed starts a new leg even on the same heading. A stopped agent
must not coast for a second tick and then jump back to its resting place.
================
*/
func (p *caravanPublication) advance(frames []simulation.Frame, prev *caravanai.AgentUnit, at simulation.Spawn, chord *caravanChord, appearance simulation.PeerAppearance, mover, gid uint32, mode uint8, nowMs int64) ([]simulation.Frame, bool) {
	speed := caravanSpeed{appearance.Walk, appearance.Run}
	cur := worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z}
	dx, dz := worldgeom.Delta(worldgeom.RegionXZ{RegionID: prev.RegionID, X: float64(prev.X), Z: float64(prev.Z)}, cur)
	step := math.Hypot(dx, dz)
	if step > caravanTeleportStep {
		*p = caravanPublication{speed: speed}
		return append(frames,
			simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid},
			simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: simulation.BuildPeerSpawnRow(appearance, gid, at), ScopeGID: gid, ScopeVisible: true}), true
	}
	changed := p.speed != speed
	if changed {
		p.speed = speed
		frames = append(frames, simulation.Frame{Opcode: caravanMovementSpeedOpcode, Payload: wire.NewWriter(caravanSpeedBytes).U32(gid).F32(speed.walk).F32(speed.run).Payload()})
	}
	if step <= caravanStepEpsilon {
		if p.mover != 0 {
			frames = append(frames, caravanGait(p.mover, wire.MoveStateStand), caravanLeg(p.mover, at, cur))
			*p = caravanPublication{speed: speed}
		}
		return frames, false
	}
	if p.mover != mover || p.mode != mode {
		frames = append(frames, caravanGait(mover, mode))
		p.mover, p.mode = mover, mode
		changed = true
	}
	rx, rz := worldgeom.Delta(cur, p.goal)
	remaining := math.Hypot(rx, rz)
	aligned := dx*rx+dz*rz >= caravanCourseCosine*step*remaining
	if !changed && nowMs < p.nextMs && remaining > step && aligned {
		return frames, false
	}
	p.goal, p.nextMs = caravanDestination(cur, dx, dz, step, chord, mode, nowMs)
	return append(frames, caravanLeg(mover, at, p.goal)), false
}

/*
================
caravanDestination

Only use the remainder of a chord that still belongs to this position.
The town wanderer rests short of its goal. Never send it past a clipped
wall, or through that resting point, for the sake of interpolation.
================
*/
func caravanDestination(cur worldgeom.RegionXZ, dx, dz, step float64, chord *caravanChord, mode uint8, nowMs int64) (worldgeom.RegionXZ, int64) {
	lead := step * caravanDynamicLeadMs / float64(caravanStepIntervalMs)
	refresh := nowMs + caravanDynamicRefreshMs
	if chord != nil && chord.at.RegionID == cur.RegionID && float64(chord.at.X) == cur.X && float64(chord.at.Z) == cur.Z {
		left := chord.length - chord.walked
		if mode == simulation.WalkMode && chord.reachesEnd {
			left -= caravanai.TownStopRadius
		}
		lead = min(max(0, left), step*float64(caravanLegRefreshMs+caravanDynamicLeadMs)/float64(caravanStepIntervalMs))
		refresh = nowMs + caravanLegRefreshMs
	}
	return worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: cur.RegionID, X: cur.X + dx*lead/step, Z: cur.Z + dz*lead/step}), refresh
}

/*
================
caravanGait
================
*/
func caravanGait(gid uint32, mode uint8) simulation.Frame {
	return simulation.Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelMove, Value: mode}).Encode()}
}

/*
================
caravanLeg
================
*/
func caravanLeg(gid uint32, at simulation.Spawn, goal worldgeom.RegionXZ) simulation.Frame {
	from := simulation.MovementSourceFromSpawn(at)
	to := simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode, RegionID: goal.RegionID, X: goal.X, Y: at.Y, Z: goal.Z}
	return simulation.Frame{Opcode: simulation.OpMovementAck, Payload: simulation.BuildMovementAckPayload(gid, to, &from)}
}

/*
================
caravanStepDue

Anchor to the scheduled step instead of shifting the deadline on every
rounding error. Do not replay missed ticks after a long pause.
================
*/
func (game *gameplayPlane) caravanStepDue(nowMs int64) bool {
	due := game.caravanNextStepMs
	if nowMs+caravanClockSlopMs < due {
		return false
	}
	if due == 0 || nowMs >= due+caravanStepIntervalMs {
		due = nowMs
	}
	game.caravanNextStepMs = due + caravanStepIntervalMs
	return true
}

/*
================
pruneCaravanMotion

A disconnect has no final despawn for its viewer. Retire that viewer's
prediction state without polling all session pairs on every tick.
================
*/
func (game *gameplayPlane) pruneCaravanMotion(views []simulation.SessionView, nowMs int64) {
	if len(game.caravanMotion) == 0 || nowMs < game.caravanPruneAtMs {
		return
	}
	game.caravanPruneAtMs = nowMs + caravanPruneIntervalMs
	live := make(map[string]bool, len(views))
	for _, view := range views {
		live[view.SessionID] = true
	}
	for key := range game.caravanMotion {
		if !live[key.session] {
			delete(game.caravanMotion, key)
		}
	}
}

// The initial spawn already includes the transport pose. Do not send the
// identical correction ten times a second while waiting for a hire.
func caravanPetMoved(prev, at *caravanai.AgentUnit) bool {
	if prev == nil || prev.State != at.State || at.State != caravanai.StateIdleInTown && at.State != caravanai.StateRecruiting {
		return true
	}
	return prev.RegionID != at.RegionID || prev.X != at.X || prev.Y != at.Y || prev.Z != at.Z
}
