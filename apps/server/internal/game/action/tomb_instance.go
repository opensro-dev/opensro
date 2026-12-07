/*
===========================================================================

tomb_instance.go - Qin-Shi Floors 5 and 6 as instance worlds (#5720)

Natively the two floors are timed instance worlds (INS_QINSHI_FLOOR_5
and INS_QINSHI_FLOOR_6): a party entering the Gate of the Sarin Tribe
gets its own Floor 5 layer, and the portal the floor's trigger setup
raises on the Flame Master's death (walkin.go's Floor 5 exits) stands
in one of three places, drawn per floor setup (U16-10), leading into
that party's Floor 6 layer. The port first shipped the floors as
permanent regions of the ordinary world (#1013's permanently-open
tomb); this file is the entry programme that replaces that: the Sarin
gate's teleport opens a Floor 5 layer and transfers the party in, and
the Floor 5 exits allocate (once, per Floor 5 layer) and transfer
into the paired Floor 6 layer.

Each layer runs its own trigger chain (simulation/tomb_chain.go keys
its state, gates and portal draw per population now), and the
instance lane (instance_world.go) owns the lifetime: residents return
to the pose they entered from - the gate's foot on Floor 4 - when a
layer closes, and a death inside resolves through the ordinary
rebirth to the appointed town, which clears the return anchor like
any other exit (#5678).

The native layer lifetime is not in the repository (the world-group
config rows are placeholders), so the lifetime and the empty-remain
below are port-chosen constants, named as such.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The shipped instance definitions of the two floors (instance
	// catalogue rows 14 and 15, INS_QINSHI_FLOOR_5 / INS_QINSHI_FLOOR_6).
	tombFloor5Definition = instance.DefinitionID(14)
	tombFloor6Definition = instance.DefinitionID(15)

	// tombFloor5EntryTeleportID is the teleportdata row the Sarin
	// gate's link (teleportlink 125, tombgate.go) leads to: the Floor
	// 5 entry spawn at the gate's foot.
	tombFloor5EntryTeleportID = uint32(130)

	// The layer lifetime and the time an emptied layer stands before
	// it closes. Port-chosen: the native rows are placeholders (see
	// the header), picked generously against the gate's twice-daily
	// ten-minute openings so a party is never hurried out mid-floor.
	tombInstanceLifetimeMs  = 2 * 60 * 60 * 1000
	tombInstanceEmptyRemain = 5 * 60 * 1000
)

/*
================
enterTombFloor5Gate

The Sarin gate used inside its schedule window: opens a Floor 5
layer and transfers the user's party into it at the entry spawn.
The link's own admission (its level band, its item costs, the
murderer refusal) runs first, in the generic handler's order, so the
gate refuses exactly as it did when it led into the permanent floor;
the layer opens only for a party that may travel. The caller holds
the division lock (HandlePortal).
================
*/
func (rt *Runtime) enterTombFloor5Gate(division string, c *enterworld.Character, gid uint32, npc simulation.NpcDef, source portalDestination, link portalLink, arrival portalDestination) OpResult {
	mask := uint32(0)
	if rt.QuestTravelBlocks != nil {
		mask = rt.QuestTravelBlocks(c)
	}
	fee, valid := commerce.AdjustPrice(uint64(link.fee), rt.commerceTax(division, npc, c), true)
	if !valid || fee != 0 {
		// The native link is free; a fare here is a data change this
		// programme has no collection path for, so it refuses.
		return portalFailure(2)
	}
	transport := rt.hasSummonedTransportCOS(c)
	traveller := portalTraveller{questMask: mask, intoDen: false, transportCOS: transport, transportFar: transport && rt.transportBeyond(division, c, gateTransportRange),
		transportAdmitted: rt.JobGoodsTeleport}
	if failure := portalAdmission(c, source, link, traveller); failure != 0 {
		return portalFailure(failure)
	}
	if c.NativeTeleportMode != 0 || rt.hasOpenSkillCast(division, c.Name) {
		return portalFailure(0x14)
	}
	if gateMurdererRefused(c, source, arrival) {
		return portalFailure(errCodeMurdererGate)
	}
	if failure := portalSpendItems(c, link); failure != 0 {
		return portalFailure(failure)
	}
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{
		Division:      division,
		Definition:    tombFloor5Definition,
		DeadlineMs:    rt.Now().UnixMilli() + tombInstanceLifetimeMs,
		EmptyRemainMs: tombInstanceEmptyRemain,
	})
	if status != instance.Success {
		return portalFailure(portalTransferError(status))
	}
	results := rt.transferPartyToInstance(division, c, lease, arrival.spawn)
	entered := false
	for _, result := range results {
		if result.Status == instance.Success {
			entered = true
		}
	}
	if !entered {
		// Nobody could go (the leader already stands inside a
		// programme, most likely): the fresh layer has no residents
		// and closes again instead of standing empty.
		rt.closeInstanceWorld(division, lease)
		return portalFailure(portalTransferError(results[0].Status))
	}
	return OpResult{Frames: rt.questTeleportFrames(c, 2, gid)}
}

/*
================
tombFloor6Layer

The Floor 6 layer a Floor 5 layer's exits lead to: the one its setup
already allocated, or a fresh layer opened now and paired. A pairing
whose layer has closed (or whose slot a new generation holds) is
dropped and re-opened, so an exit never leads into a world that is
not there. The caller holds the division lock.
================
*/
func (rt *Runtime) tombFloor6Layer(division string, floor5 instance.Lease) (instance.Lease, bool) {
	key := instanceWorldKey{division: division, id: floor5.ID}
	if value, paired := rt.tombFloor6Layers.Load(key); paired {
		stored := value.(instance.Lease)
		if live, open := rt.Monsters.PopulationLease(division, stored.ID); open && live == stored {
			return stored, true
		}
		rt.tombFloor6Layers.Delete(key)
	}
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{
		Division:      division,
		Definition:    tombFloor6Definition,
		DeadlineMs:    rt.Now().UnixMilli() + tombInstanceLifetimeMs,
		EmptyRemainMs: tombInstanceEmptyRemain,
	})
	if status != instance.Success {
		return instance.Lease{}, false
	}
	rt.tombFloor6Layers.Store(key, lease)
	return lease, true
}
