/*
===========================================================================

questescort.go - a capture-escort quest's captured monster, raised and retired

The captured monster is a companion of its own band (domain.CapturedCOSBand):
one per owner, runtime-only, following its captor until the quest dismisses
it, it dies (cosdeath.go tells the quest through CapturedFollowerDied), or
its owner dies and the quest releases the capture. The raise is the
mercenary raise's shape - record, session bind, spawn - with the captured
identity the entity bands reserve. The caller holds the division operation
lock and the character door, as on the mercenary and item lanes.

===========================================================================
*/
package action

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
RaiseCapturedFollower

Raise codename's captured follower beside its captor: the COS record
(c.CapturedCOS), its record-create and spawn frames, and the companion
session that walks it after the owner. A captor already escorted by a
living follower, a reference that is not a captured-band COS, or a
missing owner session refuses (nil), and nothing is written.
================
*/
func (rt *Runtime) RaiseCapturedFollower(division string, c *enterworld.Character, codename string) []wire.Frame {
	if rt == nil || c == nil || c.DeletePending {
		return nil
	}
	if c.CapturedCOS != nil && c.CapturedCOS.Summoned && c.CapturedCOS.CurrentHP > 0 {
		return nil
	}
	refs, ok := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
	if !ok {
		return nil
	}
	ref, ok := refs.CharacterRefByCodename(codename)
	if !ok || ref == nil || ref.TidWord>>11 != domain.CapturedCOSBand {
		return nil
	}
	gid, ok := enterworld.PersistentCOSObjectID(c, domain.CapturedCOSBand)
	if !ok {
		return nil
	}
	rt.petMu.Lock()
	owner := rt.petSessions[petOwnerKey{division: division, name: strings.ToLower(c.Name)}]
	rt.petMu.Unlock()
	if owner == nil {
		return nil
	}
	nowMs := rt.Now().UnixMilli()
	pet := &domain.CharacterCOS{GID: gid, RefObjID: ref.RefObjID, Codename: ref.Codename,
		Level: ref.Level, CurrentHP: ref.MaxHP, CurrentMP: ref.MaxMP, StateFlags: 3,
		Summoned: true, SummonGeneration: 1, Satiety: initialCompanionSatiety,
		NativeBodyStatus: domain.InitialCOSBodyStatus(c.NativeBodyStatus)}
	record, err := enterworld.BuildCOSRecord(pet, ref, rt.deps.ItemReferences())
	if err != nil {
		return nil
	}
	c.CapturedCOS = pet
	rt.bindCompanionSession(division, owner, pet).summonedAtMs = nowMs
	pose := rt.companionLiveSpawn(division, c, pet, nowMs)
	return []wire.Frame{
		{Opcode: wire.OpCosRecordCreate, Payload: record},
		{Opcode: wire.OpSingleObjectSpawn, Payload: wire.EncodeCosSpawnBand2(wire.CosSpawnBand2{
			Band: domain.CapturedCOSBand, RefObjID: ref.RefObjID, Gid: pet.GID, BodyStatus: pet.NativeBodyStatus,
			Position: wire.Position{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z), Heading: pose.Angle},
			Walk:     ref.WalkSpeed, Run: ref.RunSpeed, Scale: ref.Scale, OwnerName: c.Name, HoldType: enterworld.DressedJob(c), PvpState: c.PVPState(),
			OwnerGid: enterworld.ObjectIDForCharacter(c), State: cosSpawnFresh,
		})},
	}
}

/*
================
CharacterPosition

The character's live world pose, read off its movement owner (the
escort programme's cave probes ask it). A missing runtime answers
not-found; a character not yet moving answers its entry pose.
================
*/
func (rt *Runtime) CharacterPosition(division string, c *enterworld.Character) (simulation.Spawn, bool) {
	if rt == nil || c == nil {
		return simulation.Spawn{}, false
	}
	return rt.liveSpawn(simulation.WorldKey(division, c.Name), c, rt.Now().UnixMilli()), true
}

/*
================
DismissCapturedFollower

Retire the captured follower for good (the quest completed, or the
capture was released): the removal notice and the despawn for the
owner, the broadcast despawn for peers - the mercenary dismissal's
frames. Nothing to dismiss answers nil.
================
*/
func (rt *Runtime) DismissCapturedFollower(division string, c *enterworld.Character) []wire.Frame {
	if rt == nil || c == nil {
		return nil
	}
	pet := c.CapturedCOS
	if pet == nil || !pet.Summoned {
		return nil
	}
	c.CapturedCOS = nil
	frames := rt.retireCosRuntime(division, c, pet.GID)
	despawn := wire.Frame{Opcode: wire.OpObjectDespawn, Payload: wire.ObjectDespawn{Gid: pet.GID}.Encode()}
	return append(frames, cosRemovalNotice(pet.GID), despawn)
}

/*
================
RetireSelectedMonster

Retire the monster the character has selected, the item-side twin of
the trap capture's retire: the selection the SelectedMonster door
reads, defeated where it stands (no loot, no kill credit - the
monster is taken, not killed). No live selection refuses.
================
*/
func (rt *Runtime) RetireSelectedMonster(division string, c *enterworld.Character) bool {
	if rt == nil || c == nil || rt.Selected == nil || rt.Monsters == nil {
		return false
	}
	gid, selected := rt.Selected.Get(division, c.Name)
	if !selected {
		return false
	}
	target, exists := rt.Monsters.Get(division, gid)
	if lease, present := rt.EntryPopulationLease(division, c.Name); present {
		// An entered character's selection must name a monster of its
		// own population; the bare read above covers the rest.
		target, exists = rt.Monsters.GetInPopulation(division, lease, gid)
	}
	if !exists || target.CurrentHP == 0 {
		return false
	}
	return rt.Monsters.Defeat(division, gid, rt.Now())
}
