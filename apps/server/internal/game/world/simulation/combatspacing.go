package simulation

import (
	"math"

	worldgeom "opensro.online/server/internal/game/world"
)

const (
	// combatApproachQuantizationInset is the wire-quantization inset of a
	// short reach's stand-off radius (StandOffRadius).
	combatApproachQuantizationInset = 1.0

	// spatialApproachMinTravel is the shortest approach leg a spatial
	// spacing plans: a monster closer than this to the only spot that could
	// admit (straight above or below its target) holds instead of
	// re-planning a zero-length chase every tick.
	spatialApproachMinTravel = 1.0
)

// BodyRadius is the RefObjChar BCRadius contribution to actor contact
// spacing. It is deliberately distinct from ActionReach: retail combines the
// two, while the old server accidentally treated weapon/skill reach as the
// complete center-to-center radius.
type BodyRadius float64

// ActionReach is the authored weapon or skill reach beyond the two actors'
// body radii.
type ActionReach float64

// CombatSpacing is the complete geometry contract for one directed combat
// interaction. It is a value snapshot: callers resolve mutable equipment and
// target identity first, then use this one value for admission and movement.
type CombatSpacing struct {
	ActorBodyRadius  BodyRadius
	TargetBodyRadius BodyRadius
	ActionReach      ActionReach
	// Spatial measures the reach in 3D: a monster's AI range test
	// (CAISkill_CheckIntegerAttackRange 0x561E50) compares the actor
	// distance 0x53D7A0, which counts the height. Without it a monster on
	// a stacked cave floor reached the player below (#6327). A player's
	// spacing leaves it off and keeps the planar test.
	Spatial bool
}

// CombatApproachDisposition classifies a spacing request without making the
// caller infer lifecycle state from an unchanged coordinate.
type CombatApproachDisposition uint8

const (
	CombatApproachInvalid CombatApproachDisposition = iota
	CombatApproachHold
	CombatApproachMove
)

// Valid rejects missing or corrupt authority data. The actor's body radius
// must be positive because a zero silently recreates the root-overlap
// defect; reach may be zero for a body-contact action. The target's may be
// zero: a fortress structure's record radius is zero (its body is its
// model's collision), and the reference server's structure object answers
// the +0x560 BCRadius with that record value unchanged, so its attack range
// is the attacker's body plus the reach (#5386). Every other target's
// loader already refuses a zero radius.
func (spacing CombatSpacing) Valid() bool {
	actor := float64(spacing.ActorBodyRadius)
	target := float64(spacing.TargetBodyRadius)
	reach := float64(spacing.ActionReach)
	return finitePositive(actor) && finiteNonNegative(target) && finiteNonNegative(reach)
}

// AdmissionRadius returns the center-to-center radius at which the action is
// legal. Retail's AutoCommand action setup starts with both actors' vtable
// +0x560 BCRadius values and then applies action-specific reach/modifiers.
func (spacing CombatSpacing) AdmissionRadius() float64 {
	if !spacing.Valid() {
		return 0
	}
	return float64(spacing.ActorBodyRadius) +
		float64(spacing.TargetBodyRadius) +
		float64(spacing.ActionReach)
}

// StandOffRadius is the inner approach radius, not the outer attack radius.
// The retail server: reach >4 and <=10 subtracts 2;
// reach >10 uses 0.7 of reach for the inner radius, retaining full outer reach.
// Both still include both bodies. Collapsing the two radii to a one-unit inset
// makes walking targets outrun the margin between navigation ticks forever.
// For reach <=4 retain our wire-quantization inset (explicit compatibility
// policy); the adjacent-version server alone cannot certify v1.150 constants.
func (spacing CombatSpacing) StandOffRadius() float64 {
	if !spacing.Valid() {
		return 0
	}
	reach := float64(spacing.ActionReach)
	if reach > 4 {
		inner := reach - 2
		if reach > 10 {
			inner = reach * 0.7
		}
		return float64(spacing.ActorBodyRadius) + float64(spacing.TargetBodyRadius) + inner
	}
	return math.Max(0, spacing.AdmissionRadius()-combatApproachQuantizationInset)
}

// Contains reports whether two live poses are already within the action's
// complete center-to-center radius, in space when the spacing is Spatial.
func (spacing CombatSpacing) Contains(actor, target Spawn) bool {
	if !spacing.Valid() || !worldgeom.SamePlane(actor.RegionID, target.RegionID) {
		return false
	}
	return spacing.planarReach(spacing.AdmissionRadius(), actor, target) >= WorldDistance2D(actor, target)
}

/*
================
planarReach

The planar distance a radius covers between two poses: the radius itself
for a planar spacing; for a Spatial one, what is left of it over the
height gap (Pythagoras), and -1 when the gap alone exceeds it, so no
planar distance is ever within reach.
================
*/
func (spacing CombatSpacing) planarReach(radius float64, actor, target Spawn) float64 {
	if !spacing.Spatial {
		return radius
	}
	gap := math.Abs(target.Y - actor.Y)
	if gap > radius {
		return -1
	}
	return math.Sqrt(radius*radius - gap*gap)
}

// ApproachGoal derives the only movement destination allowed for a combat
// approach. It consumes the same CombatSpacing value as Contains, preventing
// admission and pursuit from drifting into independent formulas.
func (spacing CombatSpacing) ApproachGoal(actor, target Spawn) (Spawn, CombatApproachDisposition) {
	if !spacing.Valid() || !worldgeom.SamePlane(actor.RegionID, target.RegionID) {
		return actor, CombatApproachInvalid
	}

	targetLocal := RegionLocalToSeedLocal(actor.RegionID, target.RegionID,
		Vec3{X: target.X, Y: target.Y, Z: target.Z}, NativeRegionSize)
	dx, dz := targetLocal.X-actor.X, targetLocal.Z-actor.Z
	distance := math.Hypot(dx, dz)
	if distance <= spacing.planarReach(spacing.AdmissionRadius(), actor, target) {
		return actor, CombatApproachHold
	}

	travelDistance := math.Max(0, distance-math.Max(0, spacing.planarReach(spacing.StandOffRadius(), actor, target)))
	if spacing.Spatial && travelDistance < spatialApproachMinTravel {
		return actor, CombatApproachHold
	}
	seed := Vec3{
		X: actor.X + dx/distance*travelDistance,
		Y: target.Y,
		Z: actor.Z + dz/distance*travelDistance,
	}
	regionID := RegionIDFromSeedLocal(actor.RegionID, seed.X, seed.Z, NativeRegionSize)
	local := SeedLocalToRegionLocal(actor.RegionID, regionID, seed, NativeRegionSize)
	local.X = math.Round(local.X)
	local.Z = math.Round(local.Z)
	goal := NormalizeSpawnFrame(Spawn{
		RegionID: regionID,
		X:        local.X,
		Y:        local.Y,
		Z:        local.Z,
		Angle:    actor.Angle,
	})
	return goal, CombatApproachMove
}

func finitePositive(value float64) bool {
	return finiteNonNegative(value) && value > 0
}

func finiteNonNegative(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= 0
}
