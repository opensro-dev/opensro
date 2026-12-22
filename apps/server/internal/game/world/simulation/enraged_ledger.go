/*
===========================================================================

enraged_ledger.go - the Enraged ranking's hit-time damage ledger

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22). The native contribution table
(monsterstate_contributions.go) keeps the raw damage argument per
credited player, and the reward lane applies parties only at the death.
The Enraged ranking needs more: damage counts for the party the player
stood in at the hit (leaving or switching parties never carries past
damage along), only the HP the hit removed counts (no overkill), and a
tie goes to the entry that hit first. So every hit on an Enraged unique
also lands here, on its entry: the credited player's party key at that
instant (the resolver, party.Registry.KeyOf), or the player alone.

The ledger rides the unique's record (enraged.go), is written at the two
HP-debit sites that credit a player (the impact door and the
damage-over-time commit; pets, damage over time and reflected damage
are already credited to their owner there) and is handed over, detached,
with the fatal result. The native table is untouched. A party's healing
is kept beside it (enraged_healing.go) and never moves its rank.

===========================================================================
*/
package simulation

import (
	"maps"
	"sort"
)

/*
================
EnragedEntry

One ranked entry: a party by its key, or one player alone (Solo, its
gid). Exactly one is set.
================
*/
type EnragedEntry struct {
	Party uint64
	Solo  uint32
}

/*
================
EnragedTally

An entry's damage to one Enraged unique: the HP its hits removed, the
instant of its first hit (the tie-break), and each credited player's
share. Taken is the HP the unique took from the party's fighters and
HealedBy what each healer gave back of it (enraged_healing.go).
================
*/
type EnragedTally struct {
	Entry      EnragedEntry
	Damage     uint64
	FirstHitMs int64
	ByCredit   map[uint32]uint64
	Taken      uint64
	HealedBy   map[uint32]uint64
	// wounds is what of Taken each fighter can still be healed of. The
	// settlement's copy carries none.
	wounds map[uint32]*enragedWound
}

/*
================
MonsterState.SetEnragedEntryResolver

Installs the lookup of a credited player's party key (0: none). It runs
under MonsterState.mu at every hit on an Enraged unique: it must never
take a division lock nor call back into MonsterState.
================
*/
func (s *MonsterState) SetEnragedEntryResolver(partyOf func(division string, gid uint32) uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.enragedEntryOf = partyOf
}

/*
================
MonsterState.recordEnragedHitLocked

Adds applied HP to the entry credit stands in now, when gid is a placed
Enraged unique. The caller holds s.mu.
================
*/
func (s *MonsterState) recordEnragedHitLocked(division string, gid, credit, applied uint32, nowMs int64) {
	record := s.enraged[gid]
	if record == nil || credit == 0 || applied == 0 {
		return
	}
	entry := s.enragedEntryLocked(division, credit)
	if record.ledger == nil {
		record.ledger = map[EnragedEntry]*EnragedTally{}
	}
	tally := record.ledger[entry]
	if tally == nil {
		tally = &EnragedTally{Entry: entry, FirstHitMs: nowMs, ByCredit: map[uint32]uint64{}}
		record.ledger[entry] = tally
	}
	tally.Damage += uint64(applied)
	tally.ByCredit[credit] += uint64(applied)
}

/*
================
MonsterState.enragedEntryLocked

The entry a player stands in now: its party, or itself alone. The
caller holds s.mu.
================
*/
func (s *MonsterState) enragedEntryLocked(division string, player uint32) EnragedEntry {
	if s.enragedEntryOf != nil {
		if key := s.enragedEntryOf(division, player); key != 0 {
			return EnragedEntry{Party: key}
		}
	}
	return EnragedEntry{Solo: player}
}

/*
================
MonsterState.enragedLedgerLocked

A detached copy of gid's ledger, by first hit then entry so every
reader sees one order; nil for a monster that keeps none. The caller
holds s.mu.
================
*/
func (s *MonsterState) enragedLedgerLocked(gid uint32) []EnragedTally {
	record := s.enraged[gid]
	if record == nil || len(record.ledger) == 0 {
		return nil
	}
	out := make([]EnragedTally, 0, len(record.ledger))
	for _, tally := range record.ledger {
		copied := *tally
		copied.ByCredit, copied.HealedBy, copied.wounds = maps.Clone(tally.ByCredit), maps.Clone(tally.HealedBy), nil
		out = append(out, copied)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].FirstHitMs != out[j].FirstHitMs {
			return out[i].FirstHitMs < out[j].FirstHitMs
		}
		if out[i].Entry.Party != out[j].Entry.Party {
			return out[i].Entry.Party < out[j].Entry.Party
		}
		return out[i].Entry.Solo < out[j].Entry.Solo
	})
	return out
}
