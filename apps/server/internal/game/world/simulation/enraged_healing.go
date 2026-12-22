/*
===========================================================================

enraged_healing.go - the healing that counts in an Enraged unique's fight

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22: a pure healer earns honor too). Beside the damage, a
party's tally keeps the HP the unique took from its fighters and who
healed it. A fighter is a member that has already struck the unique for
that party. Only HP the unique took can be healed for credit, once, and
never more of it than the patient misses. The gap is checked at the heal
and before every later HP loss, so what a potion or the natural recovery
filled is no longer owed when an ordinary monster opens it again:
overheals, ambient damage and wounds already closed earn nothing. One heal is
shared out between the uniques that wounded the patient, never counted
twice. The ranks, the loot and the damage board read the damage alone.

===========================================================================
*/
package simulation

import (
	"maps"
	"slices"
)

/*
================
EnragedHeal

One skill heal a player gave another: the HP it restored, and the HP
the patient missed just before it.
================
*/
type EnragedHeal struct {
	Division        string
	Healer, Patient uint32
	Restored        uint64
	Missing         uint64
}

/*
================
MonsterState.RecordEnragedWound

The HP an Enraged unique's hit or damage over time took from a player,
kept when that player fights it for a party. It is called inside the
player's door.
================
*/
func (s *MonsterState) RecordEnragedWound(division string, gid, patient uint32, taken uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if !record.stands(division) || taken == 0 {
		return
	}
	entry := s.enragedEntryLocked(division, patient)
	tally := record.ledger[entry]
	if entry.Party == 0 || tally == nil || tally.ByCredit[patient] == 0 {
		return
	}
	if tally.wounds == nil {
		tally.wounds = map[uint32]uint64{}
	}
	s.enragedWounded.Store(patient, struct{}{})
	tally.Taken += taken
	tally.wounds[patient] += taken
}

/*
================
MonsterState.TrimEnragedWounds

A player is about to lose HP while missing missing HP: whatever else it
was still owed has been recovered some other way, and is forgotten. A
player no Enraged unique wounded returns without the lock.
================
*/
func (s *MonsterState) TrimEnragedWounds(division string, patient uint32, missing uint64) {
	if _, wounded := s.enragedWounded.Load(patient); !wounded {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var open uint64
	for _, gid := range slices.Sorted(maps.Keys(s.enraged)) {
		if record := s.enraged[gid]; record.stands(division) {
			open += record.trimWounds(patient, missing-open)
		}
	}
	if open == 0 {
		s.enragedWounded.Delete(patient)
	}
}

/*
================
enragedRecord.trimWounds

Cuts the patient's wounds from this unique to missing in all, and
returns what stays open.
================
*/
func (r *enragedRecord) trimWounds(patient uint32, missing uint64) uint64 {
	var open uint64
	for _, tally := range r.ledger {
		wound := min(tally.wounds[patient], missing-open)
		if wound == 0 {
			delete(tally.wounds, patient)
			continue
		}
		tally.wounds[patient] = wound
		open += wound
	}
	return open
}

/*
================
MonsterState.RecordEnragedHeal

Credits a heal against the wounds of the uniques the patient fights in
the healer's party, in gid order. A patient no Enraged unique wounded
returns without the lock.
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
	for _, gid := range slices.Sorted(maps.Keys(s.enraged)) {
		record := s.enraged[gid]
		if !record.stands(heal.Division) || record.ledger[entry] == nil {
			continue
		}
		heal = record.ledger[entry].creditHeal(heal)
	}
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

/*
================
EnragedTally.creditHeal

Credits what of the heal closes the patient's wound here, and returns
the rest of the heal and of the missing HP for the next unique.
================
*/
func (t *EnragedTally) creditHeal(heal EnragedHeal) EnragedHeal {
	wound := min(t.wounds[heal.Patient], heal.Missing)
	if wound == 0 {
		delete(t.wounds, heal.Patient)
		return heal
	}
	healed := min(wound, heal.Restored)
	t.wounds[heal.Patient] = wound - healed
	if healed > 0 {
		if t.HealedBy == nil {
			t.HealedBy = map[uint32]uint64{}
		}
		t.HealedBy[heal.Healer] += healed
	}
	heal.Restored, heal.Missing = heal.Restored-healed, heal.Missing-wound
	return heal
}
