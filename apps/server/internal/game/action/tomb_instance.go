/*
===========================================================================

tomb_instance.go - Qin-Shi Floors 5 and 6 as shared instance worlds (#5720, #6281)

Natively the two floors are timed instance worlds (INS_QINSHI_FLOOR_5
and INS_QINSHI_FLOOR_6) that one opening shares server-wide (#6281):
the reference server's Chin's tomb schedule job opens ONE layer of
each world when it starts and announces both (its OpenGameWorlds), and
the game server binds them as public instances and points the Sarin
gate's teleport (STORE_TQ_SNAKEGATE) at that one Floor 5 layer (its
0x3C92 tomb gate handler). Every player who
takes the gate in that opening, alone or in a party, lands on the same
floor; the next opening opens fresh layers. Each world row admits 500
players per layer (_RefGame_World WorldMaxUserCount).

The port opens the opening's Floor 5 layer on its first entrant and
keeps it on the gate's runtime (tombgate.go); the Floor 5 exits pair it
with one Floor 6 layer (walkin.go's Floor 5 exits, the portal drawn per
floor setup, U16-10). Each layer runs its own trigger chain
(simulation/tomb_chain.go), and the instance lane (instance_world.go)
owns the lifetime: residents return to the pose they entered from - the
gate's foot on Floor 4 - when a layer closes, and a death inside
resolves through the ordinary rebirth to the appointed town, which
clears the return anchor like any other exit (#5678).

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

	// The layer lifetime and the time an emptied layer stands before it
	// closes: the schedule job's own layer parameters (the reference server's
	// SetScheduledLayerParam(param, 18000000, 21600000)), five hours, and
	// six, so an emptied floor stands until its lifetime ends.
	tombInstanceLifetimeMs  = 18_000_000
	tombInstanceEmptyRemain = 21_600_000
)

/*
================
enterTombFloor5Gate

The Sarin gate used inside its schedule window: transfers the user
into the opening's shared Floor 5 layer at the entry spawn. The gate
is an ordinary teleport natively, so only its user travels; a party
follows by taking the gate too. The link's own admission (its level
band, its item costs, the murderer refusal) runs first, in the generic
handler's order. The caller holds the division lock (HandlePortal).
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
	lease, status := rt.tombFloor5Layer(division)
	if status != instance.Success {
		return portalFailure(portalTransferError(status))
	}
	if status := rt.Monsters.CheckPopulationTransfer(division, lease.ID, false); status != instance.Success {
		return portalFailure(portalTransferError(status))
	}
	if failure := portalSpendItems(c, link); failure != 0 {
		return portalFailure(failure)
	}
	if status := rt.transferCharacterToInstance(division, c, lease, arrival.spawn); status != instance.Success {
		return portalFailure(portalTransferError(status))
	}
	return OpResult{Frames: rt.questTeleportFrames(c, 2, gid)}
}

/*
================
tombFloor5Layer

The current opening's shared Floor 5 layer: the one its first entrant
opened, or a fresh layer when this opening has none yet or its layer
has closed. The gate runs only with its schedule (ConfigureTombGate),
so no schedule refuses as a missing layer. The caller holds the
division lock.
================
*/
func (rt *Runtime) tombFloor5Layer(division string) (instance.Lease, instance.Status) {
	g := rt.tombGate
	if g == nil || rt.Monsters == nil {
		return instance.Lease{}, instance.MissingLayer
	}
	startMs, open := tombGateOpeningAt(rt.Now(), g.loc)
	if !open {
		return instance.Lease{}, instance.MissingLayer
	}
	g.mu.Lock()
	current, known := g.floor5[division]
	g.mu.Unlock()
	if known && current.startMs == startMs {
		if live, alive := rt.Monsters.PopulationLease(division, current.lease.ID); alive && live == current.lease {
			return current.lease, instance.Success
		}
	}
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{
		Division:      division,
		Definition:    tombFloor5Definition,
		DeadlineMs:    startMs + tombInstanceLifetimeMs,
		EmptyRemainMs: tombInstanceEmptyRemain,
	})
	if status != instance.Success {
		return instance.Lease{}, status
	}
	g.mu.Lock()
	if g.floor5 == nil {
		g.floor5 = make(map[string]tombOpening)
	}
	g.floor5[division] = tombOpening{startMs: startMs, lease: lease}
	g.mu.Unlock()
	return lease, instance.Success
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
	// Both layers belong to the same scheduled opening. Lazy creation
	// must not buy another five hours or reuse a previous generation.
	parent, exists := rt.instanceWorlds.Load(key)
	if !exists {
		return instance.Lease{}, false
	}
	tracked := parent.(*trackedInstanceWorld)
	if tracked.lease != floor5 || (tracked.deadlineMs != 0 && rt.Now().UnixMilli() >= tracked.deadlineMs) {
		return instance.Lease{}, false
	}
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
		DeadlineMs:    tracked.deadlineMs,
		EmptyRemainMs: tombInstanceEmptyRemain,
	})
	if status != instance.Success {
		return instance.Lease{}, false
	}
	rt.tombFloor6Layers.Store(key, lease)
	return lease, true
}
