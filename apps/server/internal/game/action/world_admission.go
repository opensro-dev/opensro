/*
===========================================================================

world_admission.go - population session admission and transfers

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
populationAdmission

The authenticated transport owns a membership in one allocated lifetime.
A persisted packed ID is only an admission request, never a live lease.
================
*/
type populationAdmission struct {
	session uint64
	// displaced holds the sessions this admission replaced while they were
	// still open (a second tab, a reload racing the first), oldest first:
	// the newest one still open owns the character again if the current
	// session retires first (#4780). A stack, not one slot: a third
	// overlapping attach must not forget the live session underneath.
	displaced      []uint64
	gid            uint32
	lease          instance.Lease
	division, name string
	region         uint16
	regionBound    bool
	runtimeOnly    bool
}

/*
================
admitPopulationSession
================
*/
func (rt *Runtime) admitPopulationSession(division, name string, session uint64) error {
	// A login that replaces a live session keeps its arena run, as a resumed
	// socket does. Sent home here, the record named the town while the
	// membership stayed in the arena, and every later entry was refused.
	if _, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, name)); !admitted {
		rt.recoverSookArena(division, rt.findCharacter(division, name))
	}
	rt.recoverBattleArena(division, rt.findCharacter(division, name))
	rt.clearStrandedInstanceReturn(division, rt.findCharacter(division, name))
	rt.recoverSiegeWorldLogin(division, rt.findCharacter(division, name), session)
	if !rt.recoverClosedSanctum(division, rt.findCharacter(division, name)) {
		return fmt.Errorf("the move out of a closed temple sanctum was not saved")
	}
	c := rt.characterSnapshot(division, rt.findCharacter(division, name))
	if c == nil || session == 0 || rt.Monsters == nil {
		return fmt.Errorf("missing actor, session or population authority")
	}
	rt.Monsters.StartDivision(division)
	id := instance.ID(domain.CharacterWorldInstance(c))
	lease, exists := rt.Monsters.PopulationLease(division, id)
	// The keeper identifies an allocation, not just a reusable wire slot
	// (port choice, finding claim 6). Login cannot silently adopt a newly
	// opened temple allocation with the old character's packed ID.
	if keeper, held := c.InstanceGroupCooldowns[temple.Group]; exists && held && keeper.Layer == uint32(id) &&
		keeper.Allocation != rt.instanceAllocation(division, lease) {
		exists = false
	}
	if !exists {
		actor := rt.findCharacter(division, name)
		if !rt.recoverClosedInstance(division, actor) {
			return fmt.Errorf("world %08x is not allocated", uint32(id))
		}
		c = rt.characterSnapshot(division, actor)
		id = instance.ID(domain.CharacterWorldInstance(c))
		lease, exists = rt.Monsters.PopulationLease(division, id)
		if !exists {
			return fmt.Errorf("return world %08x is not allocated", uint32(id))
		}
	}
	key := simulation.WorldKey(division, name)
	gid := enterworld.ObjectIDForCharacter(c)
	if previous, exists := rt.characterAdmissions.Load(key); exists {
		owner := previous.(populationAdmission)
		if owner.lease != lease || owner.gid != gid {
			return fmt.Errorf("world transfer requires retiring the previous membership")
		}
		// Replacing the socket does not insert a second PC or recheck capacity.
		if owner.session != session {
			owner.displaced = append(withoutSession(owner.displaced, session), owner.session)
		}
		owner.session = session
		rt.characterAdmissions.Store(key, owner)
		return nil
	}
	if status := rt.Monsters.AdmitPopulationPC(division, lease, gid, c.GMPrivilege); status != instance.Success {
		return fmt.Errorf("world %08x refused membership (native status %d)", uint32(id), status)
	}
	rt.characterAdmissions.Store(key, populationAdmission{session: session, gid: gid, lease: lease, division: division, name: name, runtimeOnly: c.RuntimeOnly})
	rt.noteInstanceOccupancy(division, lease)
	rt.bindResidentRegion(key, rt.Now().UnixMilli())
	return nil
}

/*
================
transferPopulationSession

Moves an admitted session's membership into another world's live layer:
the population half of the PC world teleport (player vtable +0x378, called
by the teleport use handler). The new membership is taken first so a full layer refuses
without leaving the old one. Returns the previous admission for rollback.
The caller holds the division lock.
================
*/
func (rt *Runtime) transferPopulationSession(division, name string, destination instance.ID, capacityBypass bool) (populationAdmission, instance.Status) {
	key := simulation.WorldKey(division, name)
	value, exists := rt.characterAdmissions.Load(key)
	if !exists || rt.Monsters == nil {
		return populationAdmission{}, instance.NotMember
	}
	owner := value.(populationAdmission)
	if owner.lease.ID == destination {
		return owner, instance.Success
	}
	lease, open := rt.Monsters.PopulationLease(division, destination)
	if !open {
		return owner, instance.MissingLayer
	}
	if status := rt.Monsters.AdmitPopulationPC(division, lease, owner.gid, capacityBypass); status != instance.Success {
		return owner, status
	}
	rt.Monsters.LeavePopulationPC(division, owner.lease, owner.gid)
	moved := owner
	moved.lease, moved.regionBound = lease, false
	rt.characterAdmissions.Store(key, moved)
	rt.noteInstanceOccupancy(division, owner.lease)
	rt.noteInstanceOccupancy(division, lease)
	return owner, instance.Success
}

/*
================
restorePopulationSession

Undoes transferPopulationSession when the re-entry that follows it fails.
================
*/
func (rt *Runtime) restorePopulationSession(previous populationAdmission) {
	key := simulation.WorldKey(previous.division, previous.name)
	value, exists := rt.characterAdmissions.Load(key)
	if !exists {
		return
	}
	current := value.(populationAdmission)
	if current.lease == previous.lease {
		return
	}
	// The old layer is permanent or still holds the departing PC's slot
	// request; readmission bypasses capacity because the PC never left it
	// from the player's point of view.
	if rt.Monsters.AdmitPopulationPC(previous.division, previous.lease, previous.gid, true) != instance.Success {
		return
	}
	rt.Monsters.LeavePopulationPC(current.division, current.lease, current.gid)
	rt.characterAdmissions.Store(key, previous)
	rt.noteInstanceOccupancy(current.division, current.lease)
	rt.noteInstanceOccupancy(previous.division, previous.lease)
}

/*
================
leavePopulationSession
================
*/
func (rt *Runtime) leavePopulationSession(division, name string) {
	previous, exists := rt.characterAdmissions.LoadAndDelete(simulation.WorldKey(division, name))
	if !exists || rt.Monsters == nil {
		return
	}
	owner := previous.(populationAdmission)
	rt.Monsters.LeavePopulationPC(division, owner.lease, owner.gid)
	rt.noteInstanceOccupancy(division, owner.lease)
}

/*
================
settleDisplacedClose

A close from a session that no longer owns the character's admission. A
displaced session that closes leaves the stack, so nothing hands back to it;
the other displaced sessions keep their places. Any other stale close
changes nothing.
================
*/
func (rt *Runtime) settleDisplacedClose(key string, owner populationAdmission, session uint64) {
	kept := withoutSession(owner.displaced, session)
	if len(kept) == len(owner.displaced) {
		return
	}
	owner.displaced = kept
	rt.characterAdmissions.Store(key, owner)
}

/*
================
withoutSession

A fresh copy of sessions without one session. Admissions are stored by value
in a sync.Map, so a stored stack is never appended to or cut in place.
================
*/
func withoutSession(sessions []uint64, session uint64) []uint64 {
	kept := make([]uint64, 0, len(sessions)+1)
	for _, open := range sessions {
		if open != session {
			kept = append(kept, open)
		}
	}
	return kept
}

/*
================
handBackAdmission

The owner retires while a session it displaced is still open: it never went
live, or failed before evicting that session (#4780). The newest open one
takes the character; older ones stay displaced under it. The displaced
session's scene is the live one, so the character, its membership and its
pets go back to it instead of being torn down under it. Torn down, the live
session kept its socket but lost its population lease, and the tick dropped
it from every scope leg: no NPC, peer or monster reached it until a refresh.
================
*/
func (rt *Runtime) handBackAdmission(division, name string, owner populationAdmission) {
	last := len(owner.displaced) - 1
	owner.session = owner.displaced[last]
	owner.displaced = append([]uint64(nil), owner.displaced[:last]...)
	rt.characterAdmissions.Store(simulation.WorldKey(division, name), owner)
	if c := rt.findCharacter(division, name); c != nil {
		rt.bindPetSession(division, c, owner.session, true)
	}
}

/*
================
CharacterPopulationLease
================
*/
func (rt *Runtime) CharacterPopulationLease(division, name string, session uint64) (instance.Lease, bool) {
	value, exists := rt.characterAdmissions.Load(simulation.WorldKey(division, name))
	if !exists {
		return instance.Lease{}, false
	}
	owner := value.(populationAdmission)
	if owner.session != session || rt.Monsters == nil {
		return instance.Lease{}, false
	}
	current, exists := rt.Monsters.PopulationLease(division, owner.lease.ID)
	return owner.lease, exists && current == owner.lease
}

/*
================
EntryPopulationLease
================
*/
func (rt *Runtime) EntryPopulationLease(division, name string) (instance.Lease, bool) {
	value, exists := rt.characterAdmissions.Load(simulation.WorldKey(division, name))
	if !exists {
		return instance.Lease{}, false
	}
	owner := value.(populationAdmission)
	return rt.CharacterPopulationLease(division, name, owner.session)
}
