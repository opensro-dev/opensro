/*
===========================================================================

skillfield.go - buff fields: efr kind 3 skill objects that hold recipients

A field skill (Harmony therapy) does not install on its caster. The release
plants a stationary skill object; every pass of the native skill object tick hands each eligible
character standing in it an instance of the same skill and retires the
instance of one that has left. The registry (world/skillobject) owns the
object's lifetime and its tracked set; this file owns recipient selection
and the effect writes. Trap fields (hostile selector, puls) are not here.

===========================================================================
*/
package action

import (
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/skillobject"
)

/*
================
plantSkillField

The release half of a field cast (the native persistent cast reads
+0x294): the object stands where the caster stands. Runs inside
the caster's door; the first recipient pass follows one scan period later.
================
*/
func (rt *Runtime) plantSkillField(division string, c *enterworld.Character, skill enterworld.SkillRow, now int64) bool {
	at := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
	_, ok := rt.plantSkillFieldAt(division, c, skill, at, 0, now)
	return ok
}

/*
================
plantSkillFieldAt

plantSkillField anchored on a named point: the Magic POP summons stand
where the player clicked, not where the player stands (port-only, not
native). The field belongs to the same owner and population lease.
================
*/
func (rt *Runtime) plantSkillFieldAt(division string, c *enterworld.Character, skill enterworld.SkillRow, at simulation.Spawn, anchorGID uint32, now int64) (uint32, bool) {
	field := skill.TimedEffect.Field
	lease, present := rt.EntryPopulationLease(division, c.Name)
	if !present || !field.Present {
		return 0, false
	}
	object, err := rt.SkillObjects.Create(skillobject.Object{
		Division: division, Population: lease, OwnerGID: enterworld.ObjectIDForCharacter(c), OwnerName: c.Name, CreatedMs: now,
		AnchorGID: anchorGID,
		Program: skillobject.Program{SkillID: skill.ID, DurationMs: skill.EffectDurationMs, ScanMs: enterworld.SkillFieldScanMs,
			Radius: field.Radius, Field: true, Select: field.Select, MaxTargets: field.MaxTargets,
			// A field anchored to a monster is that monster's effect: the
			// summon flower is the visible object and the field itself is
			// not replicated (port-only, not native).
			Hidden: anchorGID != 0},
		Spawn: wire.SkillObjectSpawn{Region: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z), Heading: at.Angle},
	})
	if err != nil {
		return 0, false
	}
	return object.Spawn.GID, true
}

/*
================
advanceSkillField

One pass of the native skill object tick for object mode 2. The caller holds the division lock.

Tracked recipients first: one that no longer exists is dropped; one outside
the radius has its instance of the skill retired and is dropped; one inside
whose instance has ended is dropped so the scan below admits it again.
Then the admission scan: while the set is under MaxTargets, an
eligible character in the radius that holds no instance of the skill gets
one with the row's own duration, and joins the set.

Inferred: retiring the field retires its recipients' instances. The native
retirement goes through a virtual call this port has not traced, and a buff
that outlived its field would contradict the pass that takes the buff from
anyone who steps out.
================
*/
func (rt *Runtime) advanceSkillField(object skillobject.Object, owner *enterworld.Character, ownerPresent bool, nowMs int64) []simulation.DivisionFrames {
	object, due, retired := rt.SkillObjects.Advance(object.Spawn.GID, nowMs, ownerPresent)
	if retired {
		out := rt.retireMonsterFieldRecipients(object)
		rt.retireFieldRecipients(object, object.Tracked, nowMs)
		rt.retireSummonFlower(object, nowMs)
		return out
	}
	if !due {
		return nil
	}
	skill, known := rt.deps.SkillData().SkillByID(object.Program.SkillID)
	if !known || !skill.TimedEffect.Pinned || !skill.TimedEffect.Field.Present {
		return nil
	}
	// The Magic POP taunt flower's field draws monsters onto the flower
	// (summonflowertaunt.go, port-only, later-native v1.696).
	if skill.TimedEffect.FieldTaunt != 0 {
		rt.advanceTauntField(object, skill, nowMs)
		return nil
	}
	// The Magic POP slow flower's field selects monsters, not characters
	// (port-only, not native: no v1.150 field authors selector 16).
	if skill.TimedEffect.Field.Select == enterworld.SelectMonster {
		return rt.advanceMonsterField(object, owner, skill, nowMs)
	}
	center := fieldCenter(object)
	var kept, left []skillobject.FieldRecipient
	for _, r := range object.Tracked {
		if r.Monster {
			continue
		}
		c := rt.findCharacter(object.Division, r.Name)
		if c == nil || enterworld.ObjectIDForCharacter(c) != r.GID {
			continue
		}
		if !partyAreaReach(center, rt.liveSpawn(simulation.WorldKey(object.Division, c.Name), c, nowMs), object.Program.Radius) {
			left = append(left, r)
			continue
		}
		if _, holds := rt.fieldInstance(object.Division, c.Name, skill.ID); holds {
			kept = append(kept, r)
		}
	}
	rt.retireFieldRecipients(object, left, nowMs)
	admitted := rt.fieldAdmissions(object, owner, nowMs, len(kept))
	rider, _ := rt.skillDurationRider(object.Division, owner, skill)
	if fieldHeals(skill) {
		// The Magic POP life flower's field heals each recipient once per
		// puls (port-only, not native). Its heal(0,3,0,3) is a percent of
		// the recipient's maximum, so the field installs with healAura. The
		// heal owner installs the instance the field would, publishes its
		// install frames to the recipient and its observers, and returns the
		// recipients it actually admitted.
		heal := skill
		heal.Recovery.PulseMs = skill.TimedEffect.Field.PulseMs
		_, installed := rt.installHealsOverTime(object.Division, owner, heal, admitted, healAura, true, nowMs, rt.tickDoors())
		for _, c := range installed {
			kept = append(kept, skillobject.FieldRecipient{Name: c.Name, GID: enterworld.ObjectIDForCharacter(c)})
		}
	} else {
		for _, c := range rt.installTickRecipientEffects(object.Division, admitted, skill, rider, nowMs) {
			kept = append(kept, skillobject.FieldRecipient{Name: c.Name, GID: enterworld.ObjectIDForCharacter(c)})
		}
	}
	if !rt.SkillObjects.Track(object.Spawn.GID, kept) {
		rt.retireFieldRecipients(object, kept, nowMs)
	}
	return nil
}

/*
================
fieldHeals

Whether a field's own puls heals its recipients (the Magic POP life
flower): the row authors heal, and its field names a period. Port-only, not
native.
================
*/
func fieldHeals(skill enterworld.SkillRow) bool {
	return skill.Heal.Present && skill.TimedEffect.Field.PulseMs != 0
}

/*
================
advanceMonsterField

One pass of a monster-selecting field (the Magic POP slow flower, port-only,
not native): every tracked monster still inside is restamped once (a slot
that ended is re-applied), one that left or died loses only the slow this
field object placed, and the nearest living non-structure monsters up to
MaxTargets take the row's status. A monster counts as a recipient only when
the field's source actually holds the slot, and each monster is applied to
at most once per pass. The status changes publish through the ordinary
abnormal frames, as any hit's do.
================
*/
func (rt *Runtime) advanceMonsterField(object skillobject.Object, owner *enterworld.Character, skill enterworld.SkillRow, nowMs int64) []simulation.DivisionFrames {
	if rt.Monsters == nil || owner == nil {
		return nil
	}
	records := fieldStatusRecords(object, skill, owner)
	if len(records) == 0 {
		return nil
	}
	source := records[0]
	center := fieldCenter(object)
	candidates := rt.Monsters.CombatCandidatesInPopulation(object.Division, object.Population, center,
		float64(skill.TimedEffect.Field.Radius), nowMs, true)
	inside := make(map[uint32]monster.Instance, len(candidates))
	var order []uint32
	for _, m := range candidates {
		// A build-locked unique refuses the field of an owner of the
		// other build, as it refuses the owner's hits (uniquevariant.go).
		if m.CurrentHP == 0 || m.InertScenery || uniqueVariantRefused(owner, m) {
			continue
		}
		inside[m.Gid] = m
		order = append(order, m.Gid)
	}
	var out []simulation.DivisionFrames
	var kept, left []skillobject.FieldRecipient
	attempted := make(map[uint32]bool, len(object.Tracked))
	for _, r := range object.Tracked {
		if !r.Monster {
			continue
		}
		if _, present := inside[r.GID]; !present {
			left = append(left, r)
			continue
		}
		// Restamp: the slot may have ended. A monster another caster holds
		// stays untracked, and this pass never applies to it twice.
		attempted[r.GID] = true
		if instance, effects, held := rt.Monsters.ApplyFieldStatus(object.Division, r.GID, source); held {
			out = append(out, rt.fieldStatusFrames(object.Division, instance, effects)...)
			kept = append(kept, r)
		}
	}
	for _, r := range left {
		if instance, effects, cleared := rt.Monsters.ClearFieldStatus(object.Division, r.GID, source.Status,
			source.SourceGID); cleared {
			out = append(out, rt.fieldStatusFrames(object.Division, instance, effects)...)
		}
	}
	limit := int(skill.TimedEffect.Field.MaxTargets)
	for _, gid := range order {
		if limit != 0 && len(kept) >= limit {
			break
		}
		if attempted[gid] {
			continue
		}
		if instance, effects, held := rt.Monsters.ApplyFieldStatus(object.Division, gid, source); held {
			out = append(out, rt.fieldStatusFrames(object.Division, instance, effects)...)
			kept = append(kept, skillobject.FieldRecipient{GID: gid, Monster: true})
		}
	}
	if !rt.SkillObjects.Track(object.Spawn.GID, kept) {
		for _, r := range kept {
			if instance, effects, cleared := rt.Monsters.ClearFieldStatus(object.Division, r.GID, source.Status,
				source.SourceGID); cleared {
				out = append(out, rt.fieldStatusFrames(object.Division, instance, effects)...)
			}
		}
	}
	return out
}

/*
================
fieldStatusFrames

The frames a field's status change publishes: the ordinary monster abnormal
run (the 376F speed pair and the public 33A6 mask) for the whole division,
as every hit's statuses do. An empty effects value publishes nothing.
================
*/
func (rt *Runtime) fieldStatusFrames(division string, instance monster.Instance, effects simulation.MonsterAbnormalEffects) []simulation.DivisionFrames {
	frames := rt.monsterAbnormalFrames(division, instance, effects)
	if len(frames) == 0 {
		return nil
	}
	return []simulation.DivisionFrames{{DivisionID: division, SourceGID: instance.Gid, Frames: simFrames(frames)}}
}

/*
================
fieldStatusRecords

The field's status records for one monster: the authored slow block, stamped
with the field object itself as its source (the object's GID and an empty
SourceName, not the owner's character GID or name). Field object GIDs are
disjoint from character GIDs, so GID alone identifies the field and
ForgetAbnormalSource(ownerName) on logout never zeroes the field's slot,
while an owner's own skill slow on the same monster never matches it.
Port-only, not native: no v1.150 field selects monsters.
================
*/
func fieldStatusRecords(object skillobject.Object, skill enterworld.SkillRow, owner *enterworld.Character) []abnormal.Record {
	param, present := skill.Abnormal.Param(abnormal.Slow)
	if !present || owner == nil {
		return nil
	}
	return []abnormal.Record{{
		Status: abnormal.Slow, DurationMs: param.Args[0], Chance: param.Args[1],
		Grade: uint8(param.Args[2]), SourceGID: object.Spawn.GID, SourceName: "",
	}}
}

// fieldAdmissions skips the division scan when all slots remain occupied.
// The caller still advances healing and tracking for the retained recipients.
func (rt *Runtime) fieldAdmissions(object skillobject.Object, owner *enterworld.Character, nowMs int64, occupied int) []*enterworld.Character {
	limit := int(object.Program.MaxTargets)
	if limit != 0 && occupied >= limit {
		return nil
	}
	var admitted []*enterworld.Character
	for _, c := range rt.fieldCandidates(object, owner, nowMs) {
		if limit != 0 && occupied+len(admitted) >= limit {
			break
		}
		if _, holds := rt.fieldInstance(object.Division, c.Name, object.Program.SkillID); holds {
			continue
		}
		admitted = append(admitted, c)
	}
	return admitted
}

/*
================
fieldCandidates

The characters the native tick hands to admission, in identity order. Selector bits
(efr +0x14): 1 admits the owner, 4 the owner's party, and
2 every other entity the skill may not strike
(the native hostile-target check refuses it); a hostile one needs bit
8, which a buff field never sets. worldPlayerEnemy stands in for the
hostility check. Inferred: only characters are candidates; the native
collector also returns monsters, but no monster holds a player buff in this
port.
================
*/
func (rt *Runtime) fieldCandidates(object skillobject.Object, owner *enterworld.Character, nowMs int64) []*enterworld.Character {
	if owner == nil || rt.deps == nil {
		return nil
	}
	party := rt.auraParty(object.Division, owner)
	world := domain.CharacterWorldInstance(owner)
	center := fieldCenter(object)
	sel := object.Program.Select
	var out []*enterworld.Character
	for _, c := range rt.buffFieldRoster(object.Division, sel) {
		if c == nil || c.DeletePending || c.NativeTeleportMode != 0 || domain.CharacterWorldInstance(c) != world {
			continue
		}
		// Avoid looking up live movement for actors excluded by the selector.
		// Keep the enemy check after range and presence for public fields.
		gid := enterworld.ObjectIDForCharacter(c)
		kind := enterworld.SelectCharacter
		switch {
		case gid == object.OwnerGID:
			kind = enterworld.SelectCaster
		case party[gid]:
			kind = enterworld.SelectParty
		}
		if sel&kind == 0 {
			continue
		}
		if !partyAreaReach(center, rt.liveSpawn(simulation.WorldKey(object.Division, c.Name), c, nowMs), object.Program.Radius) {
			continue
		}
		if !enterworld.CharacterAlive(c) || !rt.buffRecipientPresent(object.Division, c) {
			continue
		}
		if kind == enterworld.SelectCharacter && rt.worldPlayerEnemy(object.Division, owner, c) {
			continue
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool {
		return enterworld.ObjectIDForCharacter(out[i]) < enterworld.ObjectIDForCharacter(out[j])
	})
	return out
}

/*
================
fieldInstance

The native active-buff lookup: the recipient's live instance of the
field's skill, whoever installed it.
================
*/
func (rt *Runtime) fieldInstance(division, name string, skillID uint32) (uint32, bool) {
	for _, e := range rt.effects.Snapshot(division, name) {
		if e.SkillID == skillID && e.State == statuseffect.StateActive {
			return e.InstanceToken, true
		}
	}
	return 0, false
}

/*
================
retireFieldRecipients

The skill instance's retirement for each recipient that still holds
the field's skill. The teardown writes the saved record (skill jobs, body
status, transform, stored HP/MP), so it runs in the leaver's tick door
(endEffectsInTickDoor, #1836).
================
*/
func (rt *Runtime) retireFieldRecipients(object skillobject.Object, recipients []skillobject.FieldRecipient, nowMs int64) {
	for _, r := range recipients {
		c := rt.findCharacter(object.Division, r.Name)
		if c == nil || enterworld.ObjectIDForCharacter(c) != r.GID {
			continue
		}
		token, holds := rt.fieldInstance(object.Division, c.Name, object.Program.SkillID)
		if !holds {
			continue
		}
		rt.endEffectsInTickDoor(object.Division, c, rt.effects.RetireInstances(object.Division, c.Name, []uint32{token}), "skill-field-retire", nowMs)
	}
}

/*
================
retireMonsterFieldRecipients

A monster-selecting field's retirement takes its status from every tracked
monster still standing (port-only, not native).
================
*/
func (rt *Runtime) retireMonsterFieldRecipients(object skillobject.Object) []simulation.DivisionFrames {
	if rt.Monsters == nil {
		return nil
	}
	var out []simulation.DivisionFrames
	for _, r := range object.Tracked {
		if !r.Monster {
			continue
		}
		if instance, effects, cleared := rt.Monsters.ClearFieldStatus(object.Division, r.GID, abnormal.Slow,
			object.Spawn.GID); cleared {
			out = append(out, rt.fieldStatusFrames(object.Division, instance, effects)...)
		}
	}
	return out
}

/*
================
fieldCenter
================
*/
func fieldCenter(object skillobject.Object) simulation.Spawn {
	return simulation.Spawn{RegionID: object.Spawn.Region, X: float64(object.Spawn.X), Y: float64(object.Spawn.Y), Z: float64(object.Spawn.Z)}
}
