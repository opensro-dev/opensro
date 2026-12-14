/*
===========================================================================

monsterstate_fieldstatus.go - statuses a standing field places on monsters

The Magic POP slow flower's field selects living monsters and restamps its
slow on them for as long as they stand in it (port-only, not native: no
v1.150 buff field selects monsters). The field's action owner decides who is
inside; this file owns the population mutation. Its source is the field
object's own GID with an empty SourceName, resolved by construction: the
field exists only while the action owner's pass runs it, so no character
lookup is needed, ForgetAbnormalSource(ownerName) on logout cannot zero the
field's slot, and the slot never matches the owner's own skill slow.

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
fieldStatusHeld

Whether the named source holds the active slot. A zero sourceGID never
matches (a forgotten slot is never treated as a field's). The field tracks
only monsters its own slot holds, so another caster's slow (the owner's
included) is never counted as one of its recipients and never cleared by
its retirement.
================
*/
func fieldStatusHeld(instance monster.Instance, status abnormal.Status, sourceGID uint32, sourceName string) bool {
	if instance.Abnormal == nil || sourceGID == 0 {
		return false
	}
	slot := instance.Abnormal.Slots[status]
	return slot.Active && slot.SourceGID == sourceGID && slot.SourceName == sourceName
}

/*
================
ApplyFieldStatus

Applies one standing field's status record to a living monster and reports
whether the record's source now holds the status. The source is the field
object: the record itself names it, and the field's life is the action
owner's pass, so the source is resolved by construction rather than through
the abnormal context. No population lock surrounds any character read.
================
*/
func (s *MonsterState) ApplyFieldStatus(division string, gid uint32, record abnormal.Record) (monster.Instance, MonsterAbnormalEffects, bool) {
	records := []abnormal.Record{record}
	sources := map[uint32]MonsterAbnormalSource{
		record.SourceGID: {Name: record.SourceName, Exists: true},
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state, slot := s.locateObject(division, gid)
	if state == nil {
		return monster.Instance{}, MonsterAbnormalEffects{}, false
	}
	instance := state.instances.slotValue(gid, &slot)
	if instance.CurrentHP == 0 || instance.InertScenery || s.enragedUntouchableLocked(gid) {
		return monster.Instance{}, MonsterAbnormalEffects{}, false
	}
	ctx := s.abnormalContext
	effects := s.applyAbnormalLocked(monsterAbnormalInput{division: division, ctx: ctx, state: state, ground: s.ground,
		instance: &instance, now: s.nowMillis(), sources: sources}, abnormal.HitContext{}, records)
	state.instances.set(gid, instance)
	if effects.MaskChanged {
		s.noteVitalsLocked(division, gid, VitalsSourceStatus)
	}
	return instance, effects, fieldStatusHeld(instance, record.Status, record.SourceGID, record.SourceName)
}

/*
================
ClearFieldStatus

Retires one status slot the named field placed (matched by field GID and
empty SourceName), the rule a recipient leaving the field follows. A slot
another caster owns, a monster already gone and a slot already cleared all
answer false, so one flower never strips another's slow (nor the owner's
own skill slow).
================
*/
func (s *MonsterState) ClearFieldStatus(division string, gid uint32, status abnormal.Status, sourceGID uint32) (monster.Instance, MonsterAbnormalEffects, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state, slot := s.locateObject(division, gid)
	if state == nil {
		return monster.Instance{}, MonsterAbnormalEffects{}, false
	}
	instance := state.instances.slotValue(gid, &slot)
	if !fieldStatusHeld(instance, status, sourceGID, "") {
		return monster.Instance{}, MonsterAbnormalEffects{}, false
	}
	owner := newMonsterAbnormalOwner(monsterAbnormalInput{division: division, ctx: s.abnormalContext, state: state,
		ground: s.ground, instance: &instance, now: s.nowMillis()})
	if !owner.block.Clear(owner, status) {
		return monster.Instance{}, MonsterAbnormalEffects{}, false
	}
	owner.fx.MaskChanged = true
	owner.finish()
	state.instances.set(gid, instance)
	state.trackAbnormal(gid, instance.Abnormal)
	s.noteVitalsLocked(division, gid, VitalsSourceStatus)
	return instance, owner.fx, true
}
