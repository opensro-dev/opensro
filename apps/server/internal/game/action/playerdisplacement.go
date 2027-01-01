/*
===========================================================================

playerdisplacement.go - a struck player knocked down or back

The reference server's hit outcome rolls a hit's displacement on any victim,
a player as much as a monster. A knockdown needs
its displacement admission: the model's RefObjChar
flag bit 0, not already down (motion 8) or in motion 0x12, not seated
(motion 4), not riding (state +0xE), no standing wall (+0xC0C). Its chance
is the status-effect probability formula (combat.KnockdownChance)
on the attacker's history key 0x44000000 | skill; it displaces twenty units
and holds motion 8 for KORecover + action duration + 0.5 s. A
knockback needs only the flag's bit 1 and no knockdown on the same record,
rolls the row's chance on key 0x45000000 | skill and pushes the authored
distance.

While a player is down, the native move command drops its
ground commands and its commands wait (skillCastPostureBlocked); a hit on
it reads motion 8 (reqc). The object command itself is not refused in motion
8: a pickup within reach is taken lying down, and one that must walk first
waits for the player to stand (holdApproach). This file owns the state; the
strike owners plan and commit it.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// knockdownRollKey and knockbackRollKey are the native rolls'
	// probability history keys.
	knockdownRollKey uint32 = 0x44000000
	knockbackRollKey uint32 = 0x45000000
	// knockbackHoldMs is the knockback's displacement hold, as the monster
	// owner's (natively two seconds).
	knockbackHoldMs = 2000
	// displacementFlagKnockdown and displacementFlagKnockback are the
	// RefObjChar column 87 bits.
	displacementFlagKnockdown = 1
	displacementFlagKnockback = 2
	// motionKnockedDown is the motion state a knockdown holds.
	motionKnockedDown uint8 = 8
)

/*
================
playerDisplacement

A struck player's displacement: where it ends and until when it holds.
down is a knockdown (motion 8), else a knockback.
================
*/
type playerDisplacement struct {
	pose    simulation.Spawn
	untilMs int64
	down    bool
}

/*
================
displacementRoll

What one strike's displacement planning reads: the attacker's position
and roll history, the row, the victim and its pose.
================
*/
type displacementRoll struct {
	division string
	actor    criticalActor
	from     simulation.Spawn
	skill    enterworld.SkillRow
	victim   *enterworld.Character
	at       simulation.Spawn
	now      int64
}

/*
================
planPlayerDisplacement

The native knockdown and knockback for one surviving player impact. Nil when the row
displaces nothing or the rolls fail.
================
*/
func (rt *Runtime) planPlayerDisplacement(r displacementRoll) (*playerDisplacement, error) {
	if !r.skill.Knockdown.Present && !r.skill.Knockback.Present {
		return nil, nil
	}
	flags, recovery, ok := rt.deps.CharacterKnockdown(r.victim)
	if !ok {
		return nil, nil
	}
	return rt.planActorDisplacement(r, displacementTarget{flags: flags, recovery: recovery, level: levelByte(r.victim),
		allowed: rt.playerDisplaceable(r.division, r.victim, r.now),
		walled:  !r.skill.WallBypass && rt.wallStanding(r.division, r.victim.Name)})
}

/*
================
displacementTarget

A creature uses its own authored flags and level, never its owner's model.
walled says a standing Force wall takes the hit: the native hit pushes
nobody behind one, down or back.
================
*/
type displacementTarget struct {
	flags    uint32
	recovery uint32
	level    uint8
	allowed  bool
	walled   bool
}

/*
================
planActorDisplacement

The native admission, roll and displacement are shared for every actor class.
================
*/
func (rt *Runtime) planActorDisplacement(r displacementRoll, target displacementTarget) (*playerDisplacement, error) {
	if target.walled {
		return nil, nil
	}
	to := monster.Pose{RegionID: r.at.RegionID, X: r.at.X, Y: r.at.Y, Z: r.at.Z}
	if r.skill.Knockdown.Present && target.flags&displacementFlagKnockdown != 0 && target.allowed {
		chance := uint32(combat.KnockdownChance(r.skill.Knockdown.Rank, r.skill.Knockdown.Chance, target.level))
		proc, err := rt.effectOutcome(r.actor, knockdownRollKey|(r.skill.ID&0xffffff), chance)
		if err != nil {
			return nil, err
		}
		if proc {
			plan := knockdownConsequence(r.from, to, target.recovery, r.skill.ActionDurationMs, r.now)
			pose := simulation.Spawn{RegionID: plan.Pose.RegionID, X: plan.Pose.X, Y: plan.Pose.Y, Z: plan.Pose.Z}
			return &playerDisplacement{pose: pose, untilMs: plan.UntilMs, down: true}, nil
		}
	}
	if r.skill.Knockback.Present && int32(r.skill.Knockback.Chance) > 0 && target.flags&displacementFlagKnockback != 0 {
		proc, err := rt.effectOutcome(r.actor, knockbackRollKey|(r.skill.ID&0xffffff), r.skill.Knockback.Chance)
		if err != nil {
			return nil, err
		}
		if proc {
			point := displaceImpactPose(r.from, to, r.skill.Knockback.Distance)
			pose := simulation.Spawn{RegionID: point.RegionID, X: point.X, Y: point.Y, Z: point.Z}
			return &playerDisplacement{pose: pose, untilMs: r.now + knockbackHoldMs}, nil
		}
	}
	return nil, nil
}

/*
================
playerDisplaceable

The native displacement admission for a player victim.
================
*/
func (rt *Runtime) playerDisplaceable(division string, victim *enterworld.Character, now int64) bool {
	if rt.PlayerKnockedDown(division, victim.Name, now) {
		return false
	}
	if victim.MountedCOS() != nil {
		return false
	}
	if rt.casterSitting(division, victim) {
		return false
	}
	return !rt.wallStanding(division, victim.Name)
}

/*
================
commitPlayerDisplacementInDoor

Inside the victim's door: the victim stops where the displacement ends,
its preparing casts and command end, and the hold starts. Returns the
impact's wire point and the victim's withdrawn casts.

The push walks as a move (the reference server's step move for a
dismounted player, then the object move): the move query runs
from the victim's own cell, a refused walk leaves it where it stood, and an
admitted one ends where the walk came to rest, short of a blocked edge.
A ranked duel's push ends inside its arena (port-only, pvpDuelPushEnd).
================
*/
func (rt *Runtime) commitPlayerDisplacementInDoor(division string, victim *enterworld.Character, d *playerDisplacement) (wire.SkillCastFacingPoint, []wire.Frame, bool) {
	key := simulation.WorldKey(division, victim.Name)
	from, fromOwner := rt.liveNav(key, victim, rt.Now().UnixMilli())
	landed, owner := rt.walkDisplacement(victim.Name, from, fromOwner, rt.pvpDuelPushEnd(victim, from, d.pose))
	d.pose = simulation.Spawn{RegionID: landed.RegionID, X: landed.X, Y: landed.Y, Z: landed.Z}
	point, valid := wire.NewSkillCastFacingPoint(d.pose.RegionID, d.pose.X, d.pose.Y, d.pose.Z)
	if !valid {
		return wire.SkillCastFacingPoint{}, nil, false
	}
	state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(victim) }, func(w *simulation.WorldState) {
		w.Spawn = simulation.Spawn{RegionID: d.pose.RegionID, X: d.pose.X, Y: d.pose.Y, Z: d.pose.Z, Angle: w.Spawn.Angle}
		w.MoveSegment = nil
		w.SetGoalOwner(owner)
		w.SpawnSet = true
		w.MovementSourceSeeded = true
	})
	writeBackWorld(victim, state)
	rt.notePlacement(victim, "knockback")
	victim.World.MoveSegment = nil
	rt.ClearCombatIntent(division, victim.Name)
	rt.retirePickupApproach(division, victim.Name)
	withdrawn := rt.cancelPreparingProjectile(division, victim.Name)
	rt.playerDisplacements.Store(key, *d)
	return point, withdrawn, true
}

/*
================
walkDisplacement

The point and surface owner a pushed character's walk from its own cell
reaches. A refused walk (the native move's blocked result) keeps the live
point and owner.
================
*/
func (rt *Runtime) walkDisplacement(name string, from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavOwner) {
	rest, walk, refused := rt.constrainWalk(name, from, fromOwner, to)
	if refused != nil {
		return from, fromOwner
	}
	owner := walk.Rest
	if rt.ResolveNavOwner != nil {
		if resolved, y, ok := rt.ResolveNavOwner(rest, walk.Rest); ok {
			owner, rest.Y = resolved, y
		}
	}
	return rest, owner
}

/*
================
PlayerKnockedDown

A knocked-down player's motion 8, until its hold ends.
================
*/
func (rt *Runtime) PlayerKnockedDown(division, name string, now int64) bool {
	return rt.playerDownUntil(division, name, now) != 0
}

/*
================
playerDownUntil

When a knocked-down player's hold ends, 0 for a player who is not down.
================
*/
func (rt *Runtime) playerDownUntil(division, name string, now int64) int64 {
	value, ok := rt.playerDisplacements.Load(simulation.WorldKey(division, name))
	if !ok {
		return 0
	}
	d := value.(playerDisplacement)
	if now >= d.untilMs {
		rt.playerDisplacements.Delete(simulation.WorldKey(division, name))
		return 0
	}
	if !d.down {
		return 0
	}
	return d.untilMs
}

/*
================
PlayerMotionLocked

The native move command's motion gate for the movement lane: a knocked-down player's
ground command is dropped.
================
*/
func (rt *Runtime) PlayerMotionLocked(division, name string) bool {
	return rt.PlayerKnockedDown(division, name, rt.Now().UnixMilli())
}

/*
================
PlayerMotionChangeLocked

The motion-change lock the 0x7017 handler weighs (audit U8-17): while
the casting instance is held - a cast preparing or casting, a chain -
every motion-state request is ignored. The native getter also reads
the item-cycle latch and the auto-command actor's committed front
action; the port's item lane never holds its latch across a packet, and
the front action has no port state yet.
================
*/
func (rt *Runtime) PlayerMotionChangeLocked(division, name string) bool {
	return rt.chainStageBlocked(division, name)
}

/*
================
playerTargetMotion

The motion a player target presents to a hit's reqc test: 8 while down.
================
*/
func (rt *Runtime) playerTargetMotion(division string, c *enterworld.Character, now int64) uint8 {
	if rt.PlayerKnockedDown(division, c.Name, now) {
		return motionKnockedDown
	}
	return 0
}

/*
================
downedTargetRefused

The last test of the reference server's skill target permission check,
run for every character target, a monster as much as a player: a target
in motion 8 (knocked down) takes only a skill whose parameters carry a
da block (the record's down-attack pointer, +0x240). Basic attacks and
ordinary skills have none; the down attacks (the blade's stabs, the
Europe strikes) do.

The check refuses with 0x3006. Port inference, recorded here: a new cast
or a repeating attack aimed at a downed target waits for it to stand
(skillCastDeferred) instead of ending the attack, the way the client
holds its command; a linked stage or a prepared release is refused as
the native execution check refuses it.
================
*/
func downedTargetRefused(skill enterworld.SkillRow, motion uint8) bool {
	return motion == motionKnockedDown && !skill.Attack.DownAttack.Present
}
