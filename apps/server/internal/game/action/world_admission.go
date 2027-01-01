/*
===========================================================================

world_admission.go - population session admission and transfers

===========================================================================
*/
package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"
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

Gives a login its membership. Any world it was saved in can close, fill up or
be switched off while it is away, so only a failed save may refuse it: every
other case ends at the return point. The caller holds the division lock.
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
	c := rt.findCharacter(division, name)
	if c == nil || session == 0 || rt.Monsters == nil {
		return fmt.Errorf("missing actor, session or population authority")
	}
	rt.Monsters.StartDivision(division)
	refusal := "the saved world is not open"
	if lease, open := rt.savedWorldLease(division, c); open {
		status := rt.joinPopulation(division, c, session, lease, rt.characterSnapshot(division, c).GMPrivilege)
		if status == instance.Success {
			return nil
		}
		refusal = fmt.Sprintf("the saved world refused the membership (native status %d)", status)
	}
	return rt.admitAtReturnPoint(division, c, session, refusal)
}

/*
================
savedWorldLease

The live layer the character's record names, or false when that layer is
gone: never allocated since the restart, released, or handed to another
group under the same packed ID. The keeper identifies an allocation, not
just a reusable wire slot (port choice, finding claim 6), and a member still
admitted under an older generation outlived its layer.
================
*/
func (rt *Runtime) savedWorldLease(division string, actor *enterworld.Character) (instance.Lease, bool) {
	c := rt.characterSnapshot(division, actor)
	id := instance.ID(domain.CharacterWorldInstance(c))
	lease, open := rt.Monsters.PopulationLease(division, id)
	if !open {
		return instance.Lease{}, false
	}
	keeper, held := c.InstanceGroupCooldowns[temple.Group]
	if held && keeper.Layer == uint32(id) && keeper.Allocation != rt.instanceAllocation(division, lease) {
		return instance.Lease{}, false
	}
	if value, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, c.Name)); admitted {
		owner := value.(populationAdmission)
		return lease, owner.lease.ID != id || owner.lease == lease
	}
	return lease, true
}

/*
================
admitAtReturnPoint

The saved world cannot take the character: it closed, its switch is off, or
it is full. Refusing the login there would lock the character out for as long
as that lasts, so it enters at its return point instead. That world is
permanent and takes a returning PC past its player limit, as every other
return does (moveWorldMembership).
================
*/
func (rt *Runtime) admitAtReturnPoint(division string, c *enterworld.Character, session uint64, refusal string) error {
	from := domain.CharacterWorldInstance(rt.characterSnapshot(division, c))
	if !rt.returnForEntry(division, c) {
		return fmt.Errorf("world %08x: %s, and the move to the return point was not saved", from, refusal)
	}
	to := instance.ID(domain.CharacterWorldInstance(rt.characterSnapshot(division, c)))
	log.WithFields(log.Fields{"character": c.Name, "from": from, "to": uint32(to), "reason": refusal}).
		Info("world admission: entered at the return point")
	lease, open := rt.Monsters.PopulationLease(division, to)
	if !open {
		return fmt.Errorf("return world %08x is not allocated", uint32(to))
	}
	if status := rt.joinPopulation(division, c, session, lease, true); status != instance.Success {
		return fmt.Errorf("return world %08x refused membership (native status %d)", uint32(to), status)
	}
	return nil
}

/*
================
joinPopulation

Gives the character's membership in lease to session. A socket that replaces
another one in the same world takes the membership over: no second PC is
inserted and no capacity rechecked. A membership that stands in another world
than the record is stale, whatever left it there. The record is the authority
the scene is built from, so the membership follows it; refusing the entry kept
the character out until the server stopped. The new layer is joined before the
old one is left, so a refusal changes nothing.
================
*/
func (rt *Runtime) joinPopulation(division string, actor *enterworld.Character, session uint64, lease instance.Lease, capacityBypass bool) instance.Status {
	c := rt.characterSnapshot(division, actor)
	key, gid := simulation.WorldKey(division, c.Name), enterworld.ObjectIDForCharacter(c)
	admission := populationAdmission{session: session, gid: gid, lease: lease, division: division, name: c.Name, runtimeOnly: c.RuntimeOnly}
	value, admitted := rt.characterAdmissions.Load(key)
	owner, _ := value.(populationAdmission)
	resident := admitted && owner.lease == lease && owner.gid == gid
	if resident {
		admission = owner
		admission.session = session
	}
	// A predecessor of another identity (a deleted character whose name was
	// taken again) is no session of this one.
	if admitted && owner.gid == gid && owner.session != session {
		admission.displaced = append(withoutSession(owner.displaced, session), owner.session)
	}
	if resident {
		rt.characterAdmissions.Store(key, admission)
		return instance.Success
	}
	// Nothing else removes a member, so one without an admission is a
	// leftover of this character and its slot is its own. Asked first: a full
	// layer answers with its limit, not with the membership.
	if !rt.Monsters.PopulationHoldsPC(division, lease, gid) {
		if status := rt.Monsters.AdmitPopulationPC(division, lease, gid, capacityBypass); status != instance.Success {
			return status
		}
	}
	rt.characterAdmissions.Store(key, admission)
	if admitted {
		log.WithFields(log.Fields{"character": c.Name, "held": uint32(owner.lease.ID), "saved": uint32(lease.ID), "session": owner.session}).
			Warn("world admission: the held membership was in another world than the record; moved")
		rt.Monsters.LeavePopulationPC(division, owner.lease, owner.gid)
		rt.noteInstanceOccupancy(division, owner.lease)
	}
	rt.noteInstanceOccupancy(division, lease)
	rt.bindResidentRegion(key, rt.Now().UnixMilli())
	return instance.Success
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
