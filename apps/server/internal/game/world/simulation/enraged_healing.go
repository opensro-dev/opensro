/*
===========================================================================

enraged_healing.go - the healing that counts in an Enraged unique's fight

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
the owner questioned leaving pure healers out, 2026-12-22). Beside the damage, a
party's tally keeps the HP the unique took from its fighters and who
healed it. A fighter is a member that has already struck the unique for
that party. Only HP the unique took can be healed for credit, once, and
only below the HP the fighter stood at when it was struck: that level is
the wound's ceiling. A heal, a potion or the natural recovery fills the
gap up to it, and whatever it filled is no longer owed. The gap is read
at every heal and before every later HP loss, so neither an ordinary
monster's hit nor a larger maximum HP opens a closed wound again. One
heal is shared out between the uniques that wounded the patient, never
counted twice. The ranks, the loot and the damage board read the damage
alone.

===========================================================================
*/
package simulation

import (
	"cmp"
	"slices"
)

/*
================
EnragedHeal

One skill heal a player gave another: the patient's HP just before it,
and the HP it restored.
================
*/
type EnragedHeal struct {
	Division        string
	Healer, Patient uint32
	Before          uint64
	Restored        uint64
}

/*
================
enragedWound

What one unique took from a fighter and nothing has given back yet, and
the HP the fighter stood at before it.
================
*/
type enragedWound struct {
	open, ceiling uint64
}

/*
================
openWound

A fighter's wound with its place in the ledger.
================
*/
type openWound struct {
	*enragedWound
	gid   uint32
	tally *EnragedTally
}

/*
================
MonsterState.RecordEnragedWound

A player's HP fell from before to after by an Enraged unique's hit or
damage over time; kept when that player fights it for a party. The
caller has closed what was recovered since (CloseEnragedWounds). It is
called inside the player's door.
================
*/
func (s *MonsterState) RecordEnragedWound(division string, gid, patient uint32, before, after uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if !record.stands(division) || after >= before {
		return
	}
	entry := s.enragedEntryLocked(division, patient)
	tally := record.ledger[entry]
	if entry.Party == 0 || tally == nil || tally.ByCredit[patient] == 0 {
		return
	}
	if tally.wounds == nil {
		tally.wounds = map[uint32]*enragedWound{}
	}
	if tally.wounds[patient] == nil {
		tally.wounds[patient] = &enragedWound{ceiling: before}
	}
	s.enragedWounded.Store(patient, struct{}{})
	tally.Taken += before - after
	tally.wounds[patient].open += before - after
}

/*
================
MonsterState.CloseEnragedWounds

A player at hp is about to lose some of it: what its wounds were filled
with since they were struck is no longer owed. A player no Enraged
unique wounded returns without the lock.
================
*/
func (s *MonsterState) CloseEnragedWounds(division string, patient uint32, hp uint64) {
	if _, wounded := s.enragedWounded.Load(patient); !wounded {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closeEnragedWoundsLocked(division, patient, hp)
}

/*
================
MonsterState.closeEnragedWoundsLocked

Cuts each wound of the patient to the gap between hp and its ceiling
that no lower wound fills, and returns those still open, lowest first,
the order a heal fills them. The caller holds s.mu.
================
*/
func (s *MonsterState) closeEnragedWoundsLocked(division string, patient uint32, hp uint64) []openWound {
	var open []openWound
	for _, wound := range s.enragedWoundsLocked(division, patient) {
		if wound.open = min(wound.open, max(wound.ceiling, hp)-hp); wound.open == 0 {
			delete(wound.tally.wounds, patient)
			continue
		}
		hp += wound.open
		open = append(open, wound)
	}
	if len(open) == 0 {
		s.enragedWounded.Delete(patient)
	}
	return open
}

/*
================
MonsterState.enragedWoundsLocked

The patient's wounds from every unique that stands in the division, by
ceiling, then unique. The caller holds s.mu.
================
*/
func (s *MonsterState) enragedWoundsLocked(division string, patient uint32) []openWound {
	var out []openWound
	for gid, record := range s.enraged {
		if record.stands(division) {
			out = append(out, record.woundsOf(gid, patient)...)
		}
	}
	slices.SortFunc(out, func(a, b openWound) int {
		return cmp.Or(cmp.Compare(a.ceiling, b.ceiling), cmp.Compare(a.gid, b.gid), cmp.Compare(a.tally.Entry.Party, b.tally.Entry.Party))
	})
	return out
}

/*
================
enragedRecord.woundsOf

The patient's wounds from this unique: one per party it fought it for.
================
*/
func (r *enragedRecord) woundsOf(gid, patient uint32) []openWound {
	var out []openWound
	for _, tally := range r.ledger {
		if wound := tally.wounds[patient]; wound != nil {
			out = append(out, openWound{enragedWound: wound, gid: gid, tally: tally})
		}
	}
	return out
}

/*
================
MonsterState.RecordEnragedHeal

Credits a heal against the wounds of the uniques the patient fights in
the healer's party. A patient no Enraged unique wounded returns without
the lock.
================
*/
func (s *MonsterState) RecordEnragedHeal(heal EnragedHeal) {
	if _, wounded := s.enragedWounded.Load(heal.Patient); !wounded || heal.Healer == heal.Patient {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entry := s.enragedEntryLocked(heal.Division, heal.Healer)
	if entry.Party == 0 || entry != s.enragedEntryLocked(heal.Division, heal.Patient) {
		return
	}
	left := heal.Restored
	for _, wound := range s.closeEnragedWoundsLocked(heal.Division, heal.Patient, heal.Before) {
		if wound.tally.Entry == entry {
			left -= wound.credit(heal.Healer, left)
		}
	}
}

/*
================
openWound.credit

Closes up to restored of the wound for the healer; returns how much.
================
*/
func (w openWound) credit(healer uint32, restored uint64) uint64 {
	healed := min(w.open, restored)
	if healed == 0 {
		return 0
	}
	w.open -= healed
	if w.tally.HealedBy == nil {
		w.tally.HealedBy = map[uint32]uint64{}
	}
	w.tally.HealedBy[healer] += healed
	return healed
}

/*
================
enragedRecord.stands

Whether the unique stands in the division, so its fight still counts.
================
*/
func (r *enragedRecord) stands(division string) bool {
	return r != nil && r.division == division && r.killedAtMs == 0 && !r.removed
}
