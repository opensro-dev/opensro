/*
===========================================================================

transportfollow.go - a dismounted trade transport follows its trader
(port-only, not native)

Natively a trade transport the trader steps off stays where it stands and
holds the trader within 1000 units of it (the reference server's owner
movement tethers, the vehicle COS test; petai.go's
tether). The owner approved the balance advisor's ask as a server setting
(2026-10-15): with SRO_TRANSPORT_FOLLOW on, the dismounted transport walks
after its owner, a trader or a thief alike (the rule keys on the transport,
never on the owner's job) on the same PetFollower path as a captured quest monster
(advancePet's plain Advance), and no tether holds the trader.

With SRO_TRANSPORT_FOLLOW_TETHER also on (owner, 2026-10-24), the
following transport keeps the native 100 m tether: the trader may not walk
more than 1000 units from where the transport walks, refused with the
same notice as the original parked tether, so a trader cannot outrun a
transport held back by a fight or a wall. It acts only while the transport
follows.

Our shard turns SRO_TRANSPORT_FOLLOW on in config/shard-settings.json
(owner, 2026-11-26, #4541: the transport should follow the trader); the
tether default keeps it within 100 m. Any other shard stays native.

Once near its trader the transport takes the native random spot about him
(vehiclespacing.go), 11 to 15 units off: the pets' follow stops up to 60
away, where every mount is refused.

Everything else stays native: mounting still needs the trader within
cosMountRange of the transport, thieves and bandits still target it at its
own pose (companionTargets reads the follower's presentation), and its
cargo still drops where it dies. Unset or "off" is native.

===========================================================================
*/
package action

import (
	"os"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvTransportFollow turns the following trade transport on ("on", "1",
// "true").
const EnvTransportFollow = "SRO_TRANSPORT_FOLLOW"

// EnvTransportFollowTether keeps the 100 m tether on a following transport
// ("on", "1", "true"). It acts only with EnvTransportFollow on.
const EnvTransportFollowTether = "SRO_TRANSPORT_FOLLOW_TETHER"

// Port-only, custom. An operator opts into free movement after a town revival.
const EnvTransportReviveRecovery = "SRO_TRANSPORT_REVIVE_RECOVERY"

const separatedTransportNotice = "UIIT_MSG_TRANSPORT_REVIVE_RECOVERY"

// transportFollowReach is how far a trader may stand from its following
// transport before the transport parks instead (world units): twice the
// tether, since the tether lets a walking trader overshoot by one step and
// no more, so a trader past this jumped (a town revive) rather than walked.
const transportFollowReach = 2 * simulation.TradeTransportTetherRange

/*
================
TransportFollowFromEnv
================
*/
func TransportFollowFromEnv() bool {
	return transportSwitch(EnvTransportFollow)
}

/*
================
TransportFollowTetherFromEnv
================
*/
func TransportFollowTetherFromEnv() bool {
	return transportSwitch(EnvTransportFollowTether)
}

/*
================
TransportReviveRecoveryFromEnv
================
*/
func TransportReviveRecoveryFromEnv() bool {
	return transportSwitch(EnvTransportReviveRecovery)
}

/*
================
transportSwitch
================
*/
func transportSwitch(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
Runtime.companionFollows

Whether a summoned, unmounted companion of this TID walks after its owner:
the native following bands (followingCOSBand), plus the trade transport
while the port-only SRO_TRANSPORT_FOLLOW is on.
================
*/
func (rt *Runtime) companionFollows(tid uint16) bool {
	return followingCOSBand(tid>>11) || rt.TransportFollow && isVehicleCOS(tid)
}

/*
================
advanceFollower

One follow step. A transport within the native spacing reach walks to its spot
beside its trader; a farther one, and every other follower, walks after him.
================
*/
func advanceFollower(state *petSession, tid uint16, owner simulation.Spawn, speed float64, nowMs int64, constrain func(simulation.Spawn, simulation.Spawn) (simulation.Spawn, *simulation.MoveError)) []simulation.Frame {
	follower := state.mover.AnyFollower()
	if !isVehicleCOS(tid) || !vehicleSpacingEngaged(follower.Position(nowMs), owner) {
		// A spot kept from the last stop would draw it back on its way in.
		state.spacingSet = false
		return follower.Advance(owner, speed, nowMs, constrain)
	}
	kept, anchor := state.spacingSet, state.spacingAnchor
	spot := vehicleSpot(state, follower, owner, nowMs)
	if !kept || state.spacingAnchor != anchor {
		spot = spotInSight(owner, spot, constrain)
		state.spacingSpot = spot
	}
	return follower.AdvanceTo(owner, spot, speed, nowMs, vehicleSpotArrival, constrain)
}

/*
================
spotInSight

A fresh spot on its trader's side of a wall: where his own straight walk to it
ends, or his own place when he cannot set out that way.
================
*/
func spotInSight(owner, spot simulation.Spawn, constrain func(simulation.Spawn, simulation.Spawn) (simulation.Spawn, *simulation.MoveError)) simulation.Spawn {
	if constrain == nil {
		return spot
	}
	reached, fault := constrain(owner, spot)
	if fault != nil {
		return owner
	}
	return reached
}

/*
================
transportStand

Only following transports need the port's rock escape. Native parked
vehicles, ordinary wall detours and remote Clean keep their own anchor.
================
*/
func (rt *Runtime) transportStand(at simulation.Spawn) (simulation.Spawn, bool) {
	if !rt.TransportFollow || rt.TransportStand == nil {
		return at, true
	}
	return rt.TransportStand(at)
}

/*
================
Runtime.tetherFollowingTransport

The following transport's tether for this tick (SRO_TRANSPORT_FOLLOW_TETHER),
held from where it walks now, as a parked transport holds its trader. Both
pet tick paths (advancePetSession and advancePetJudged) set it here. Returns
true for an ordinary jump out of reach. Town revival handles separation
before either tick path so that the transport stays put without a tether.
================
*/
func (rt *Runtime) tetherFollowingTransport(state *petSession, tid uint16, trader simulation.Spawn, nowMs int64) (parked bool) {
	if !rt.TransportFollowTether || !isVehicleCOS(tid) {
		return false
	}
	at := state.mover.AnyFollower().Position(nowMs)
	state.tether = &simulation.Tether{Anchor: at, Range: simulation.TradeTransportTetherRange, Reason: simulation.TetherTradeTransport}
	return !transportWithinFollowReach(at, trader)
}

/*
================
transportWithinFollowReach

Whether a trader stands close enough for its following transport to walk
after it (transportFollowReach). Another plane (a dungeon against the
field) is always out of reach: the transport does not path across worlds.
================
*/
func transportWithinFollowReach(transport, trader simulation.Spawn) bool {
	return transportWithinRange(transport, trader, transportFollowReach)
}

/*
================
transportWithinRange
================
*/
func transportWithinRange(transport, trader simulation.Spawn, limit float64) bool {
	return simulation.PlaneKindOf(transport.RegionID) == simulation.PlaneKindOf(trader.RegionID) &&
		simulation.WorldDistance2D(transport, trader) <= limit
}

/*
================
parkAfterRevival

Port-only. Freeze the actual cart, including an in-flight follower, without
moving goods. A nearby revival does not bypass the tether.
================
*/
func (state *petSession) parkAfterRevival(gid uint32, destination simulation.Spawn, nowMs int64, recovery bool) {
	at, ok := state.mover.Pose(gid, nowMs)
	state.awaitingTrader = ok && !transportInTetherRange(at, destination)
	if state.awaitingTrader && recovery {
		state.mover.Park(gid, at)
		state.tether = nil
	}
}

/*
================
transportStillSeparated

The first tick back in range resumes normal rules, including follow when
enabled. No route planning or movement toward the town while separated.
================
*/
func (rt *Runtime) transportStillSeparated(key petOwnerKey, state *petSession, nowMs int64) bool {
	world := &state.judgedOwnerWorld
	if !rt.Worlds.SnapshotExistingInto(simulation.WorldKey(key.division, state.character.Name), world, nowMs) {
		return true
	}
	at, ok := state.mover.Pose(key.gid, nowMs)
	state.awaitingTrader = ok && !transportInTetherRange(at, world.LiveSpawnAt(nowMs))
	return state.awaitingTrader
}

/*
================
transportInTetherRange
================
*/
func transportInTetherRange(at, owner simulation.Spawn) bool {
	return transportWithinRange(at, owner, simulation.TradeTransportTetherRange)
}

/*
================
rememberSeparatedCart

The session close runs after disconnect cargo settlement. A replacement
keeps the existing cart. Without its position, re-entry would summon the
loaded vehicle beside its trader in town. Called inside the character door.
================
*/
func (rt *Runtime) rememberSeparatedCart(division string, c *enterworld.Character) bool {
	cart := c.ActiveCOS
	if cart == nil {
		return false
	}
	key := petOwnerKey{division: division, name: strings.ToLower(c.Name), gid: cart.GID}
	rt.petMu.Lock()
	defer rt.petMu.Unlock()
	state := rt.petSessions[key]
	if state == nil || state.boundCOS != cart {
		return false
	}
	if state.awaitingTrader && cart.Summoned && !cart.Mounted && cart.CurrentHP > 0 {
		if at, ok := state.mover.Pose(cart.GID, rt.Now().UnixMilli()); ok {
			cart.TransportStand = worldSpawnFromMission(at)
			return true
		}
	}
	changed := cart.TransportStand != nil
	cart.TransportStand = nil
	return changed
}
