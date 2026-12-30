/*
===========================================================================

jobgeartransfer.go - putting job gear on and taking it off

Port-only, later-native (v1.696), behind SRO_JOB_EQUIPMENT (#4575). The later
client moves a piece between the bag and the worn gear by movement types of
its own; its server's rules are not known. The port's: a piece is worn by a
member of its job with the job level it asks for, in or out of the job suit,
and a worn piece in the way changes places with it. Taking one off needs no
switch, so nobody is stuck with gear on a server that turned it off.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/jobgear"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
Runtime.applyJobGearTransfer
================
*/
func (rt *Runtime) applyJobGearTransfer(division string, c *enterworld.Character, q wire.ItemMoveRequest) OpResult {
	result := failureResult(wire.ErrCodeInvalidRequest)
	rt.deps.Update(c, "job-gear-transfer", func() bool {
		if c.DeletePending {
			return false
		}
		bag := bagOf(c)
		worn, fault := inventory.NewContainer(invItemsFromRowsWithin(c.WornJobGear(), int64(jobgear.Slots)), jobgear.Slots)
		if fault == nil {
			fault = rt.moveJobGear(c, bag, worn, &q)
		}
		if fault != nil {
			result = failureResult(fault.Code)
			return false
		}
		next := c.Snapshot()
		next.MissionInventory = rowsFromInvItems(bag.Items())
		next.WearJobGear(rowsFromInvItems(worn.Items()))
		display, err := rt.PlayerBaseStats(division, next)
		if err != nil {
			log.Warnf("action: job gear move %d->%d refused - %v", q.SourceSlot, q.DestSlot, err)
			return false
		}
		c.MissionInventory, c.JobGear = next.MissionInventory, next.JobGear
		moved := wire.NewWriter(7).U8(1).U8(q.MovementType).U8(q.SourceSlot).U8(q.DestSlot).U16(1).U8(0).Payload()
		result = OpResult{Frames: []wire.Frame{
			{Opcode: wire.OpItemMoveResponse, Payload: moved},
			{Opcode: wire.OpBaseStats, Payload: enterworld.BuildLoginStatBlock(next, display)},
		}}
		return true
	})
	return result
}

/*
================
Runtime.moveJobGear

The move on private containers. A piece taken off lands in the first free
place of the bag, as other equipment does, and q then names that place.
================
*/
func (rt *Runtime) moveJobGear(c *enterworld.Character, bag, worn *inventory.Inventory, q *wire.ItemMoveRequest) *inventory.Fault {
	if q.MovementType == wire.MoveTypeJobGearToPlayer {
		free, ok := bag.FirstFreeBagSlot()
		if !ok {
			return inventory.NewFault(wire.ErrCodeStorageFull, "bagFull")
		}
		q.DestSlot = free
		return worn.TransferWholeTo(bag, q.SourceSlot, q.DestSlot, 1)
	}
	item, ok := bag.At(q.SourceSlot)
	if !ok || !rt.JobGear {
		return inventory.NewFault(wire.ErrCodeInvalidRequest, "noJobGear")
	}
	if fault := rt.jobGearRefusal(c, item, q.DestSlot); fault != nil {
		return fault
	}
	return bag.TransferWholeTo(worn, q.SourceSlot, q.DestSlot, 1)
}

/*
================
Runtime.jobGearRefusal

Why c cannot wear item in slot, or nil. The job suit's refusals fit both.
================
*/
func (rt *Runtime) jobGearRefusal(c *enterworld.Character, item inventory.Item, slot uint8) *inventory.Fault {
	piece, ok := jobgear.Of(item.TypeFlags)
	ref, known := rt.deps.ItemReferences().ItemRefByCodename(item.Codename)
	switch {
	case !ok || !known || ref == nil || !piece.Fits(slot):
		return inventory.NewFault(wire.ErrCodeInvalidRequest, "noJobGear")
	case piece.Job != c.Job.Type:
		return inventory.NewFault(jobWearErrNoJob, "otherJob")
	case jobgear.RequiredLevel(ref) > int64(c.Job.Grade):
		return inventory.NewFault(jobWearErrGradeLimit, "jobLevel")
	}
	return EquipRefusal(rt.deps.ItemReferences(), c, item)
}
