/*
===========================================================================

combatlead.go - where a pursuer aims to meet a moving target

Port-only, not native. The reference server's pursuit tick aims each
approach leg at the target's live pose. Against a running target, that
leg ends where the target already was: close in, the leg is shorter than
the 100 ms re-steer tick, so the pursuer arrives, stands until the next
leg, and runs again. The pursuer flickers between run and stand at every
tick (the owner's chase capture, 2026-12-06). LeadTarget aims instead at
the point where the pursuer, at its own speed, comes within its stand-off
radius of the target on the target's present course, so a leg outlasts
the tick and the chase runs without stopping. A target that stands
still is aimed at as before.

===========================================================================
*/
package simulation

import (
	"math"

	worldgeom "opensro.online/server/internal/game/world"
)

const (
	// A target sample older than this is no velocity: the target may have
	// turned or stopped since (a monster's chase re-aims every few ticks).
	leadSampleMaxMs = 500
	// The farthest ahead a leg is led. Past it the target's course is a
	// guess, and a pursuer that cannot catch up runs at where the target
	// will be then.
	leadMaxSeconds = 1.0
	// An implied target speed above this is a teleport or a respawn, not
	// a run (RunSpeed is 50; the fastest buffed runner stays under it).
	leadMaxTargetSpeed = 200.0
	// A quadratic coefficient under this is zero: equal speeds.
	leadEpsilon = 1e-9
)

/*
================
LeadSample

The target pose a pursuit leg was last aimed from, and when (the
pursuit intent's ApproachTargetSample and ApproachIssuedAtMs).
================
*/
type LeadSample struct {
	At     Spawn
	AtMs   int64
	Exists bool
}

/*
================
LeadTarget

The pose to aim a pursuit leg at: target moved on along its velocity
(the change since previous) for the time the pursuer, at speed, takes to
come within standOff of it. target itself when there is no velocity: no
or a stale previous sample, another plane, or a jump no run makes.
================
*/
func LeadTarget(actor, target Spawn, previous LeadSample, nowMs int64, speed, standOff float64) Spawn {
	velocityX, velocityZ, ok := leadVelocity(actor, target, previous, nowMs)
	if !ok || !finitePositive(speed) {
		return target
	}
	targetLocal := RegionLocalToSeedLocal(actor.RegionID, target.RegionID,
		Vec3{X: target.X, Y: target.Y, Z: target.Z}, NativeRegionSize)
	seconds := interceptSeconds(targetLocal.X-actor.X, targetLocal.Z-actor.Z, velocityX, velocityZ, speed, standOff)
	seed := Vec3{X: targetLocal.X + velocityX*seconds, Y: targetLocal.Y, Z: targetLocal.Z + velocityZ*seconds}
	regionID := RegionIDFromSeedLocal(actor.RegionID, seed.X, seed.Z, NativeRegionSize)
	local := SeedLocalToRegionLocal(actor.RegionID, regionID, seed, NativeRegionSize)
	return NormalizeSpawnFrame(Spawn{RegionID: regionID, X: local.X, Y: local.Y, Z: local.Z, Angle: target.Angle})
}

/*
================
leadVelocity

The target's velocity in the actor's seed frame, in units per second,
from previous to target.
================
*/
func leadVelocity(actor, target Spawn, previous LeadSample, nowMs int64) (float64, float64, bool) {
	elapsedMs := nowMs - previous.AtMs
	if !previous.Exists || elapsedMs <= 0 || elapsedMs > leadSampleMaxMs {
		return 0, 0, false
	}
	if !worldgeom.SamePlane(actor.RegionID, target.RegionID) ||
		!worldgeom.SamePlane(actor.RegionID, previous.At.RegionID) {
		return 0, 0, false
	}
	now := RegionLocalToSeedLocal(actor.RegionID, target.RegionID, Vec3{X: target.X, Z: target.Z}, NativeRegionSize)
	then := RegionLocalToSeedLocal(actor.RegionID, previous.At.RegionID,
		Vec3{X: previous.At.X, Z: previous.At.Z}, NativeRegionSize)
	seconds := float64(elapsedMs) / 1000
	velocityX, velocityZ := (now.X-then.X)/seconds, (now.Z-then.Z)/seconds
	if math.Hypot(velocityX, velocityZ) > leadMaxTargetSpeed {
		return 0, 0, false
	}
	return velocityX, velocityZ, true
}

/*
================
interceptSeconds

The earliest t in [0, leadMaxSeconds] at which a pursuer at the origin
running at speed comes within standOff of a target at (dx, dz) moving at
(vx, vz): the least root of |d + v t| = speed t + standOff. A pursuer that
never closes (the target is as fast and running away) leads by the most.
================
*/
func interceptSeconds(dx, dz, vx, vz, speed, standOff float64) float64 {
	a := vx*vx + vz*vz - speed*speed
	b := 2*(dx*vx+dz*vz) - 2*speed*standOff
	c := dx*dx + dz*dz - standOff*standOff
	if c <= 0 {
		return 0
	}
	if math.Abs(a) < leadEpsilon {
		if b >= 0 {
			return leadMaxSeconds
		}
		return math.Min(-c/b, leadMaxSeconds)
	}
	discriminant := b*b - 4*a*c
	if discriminant < 0 {
		return leadMaxSeconds
	}
	root := math.Sqrt(discriminant)
	best := math.Inf(1)
	for _, t := range [2]float64{(-b - root) / (2 * a), (-b + root) / (2 * a)} {
		if t > 0 && t < best {
			best = t
		}
	}
	return math.Min(best, leadMaxSeconds)
}
