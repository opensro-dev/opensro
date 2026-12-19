/*
===========================================================================

temple_reputation.go - the Egypt temple area-point standings, per division

Port-only (#5994, SRO_PHARAOH_TEMPLE). One meta plane holds each
division's four totals (domain.TempleReputation), mirroring the shard's
_AssociationReputation rows. SaveTempleReputation is commit-or-revert:
a failed commit puts the previous standing back and returns the error,
so the caller never adopts an award the store could not keep.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"opensro.online/server/internal/domain"
)

const metaKeyTempleReputation = "templeReputation"

/*
================
Store.TempleReputation

The division's four totals; the zero value when none were kept.
================
*/
func (s *Store) TempleReputation(division string) domain.TempleReputation {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.meta.TempleReputation[division]
}

/*
================
Store.SaveTempleReputation

Replaces the division's totals and commits them. A failed commit
restores the previous totals and returns the error.
================
*/
func (s *Store) SaveTempleReputation(division string, reputation domain.TempleReputation) error {
	if division == "" || strings.TrimSpace(division) != division {
		return fmt.Errorf("temple reputation: invalid division %q", division)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.meta.TempleReputation == nil {
		s.meta.TempleReputation = map[string]domain.TempleReputation{}
	}
	previous, had := s.meta.TempleReputation[division]
	wasDirty := s.changes.templeReputation
	s.meta.TempleReputation[division] = reputation
	s.changes.templeReputation = true
	if err := s.commitCheckedLocked("temple-reputation " + division); err != nil {
		if had {
			s.meta.TempleReputation[division] = previous
		} else {
			delete(s.meta.TempleReputation, division)
		}
		s.changes.templeReputation = wasDirty
		return err
	}
	return nil
}

/*
================
loadTempleReputation

An authority that never kept standings has no row. A division's unknown
top-level fields are returned for the next write (json.go).
================
*/
func loadTempleReputation(db *sql.DB) (map[string]domain.TempleReputation, map[string]unknownFields, error) {
	var raw string
	err := db.QueryRow("SELECT value FROM meta WHERE key = ?", metaKeyTempleReputation).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return map[string]domain.TempleReputation{}, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	var standings map[string]domain.TempleReputation
	unknown, err := decodePlaneFields([]byte(raw), &standings)
	if err != nil {
		return nil, nil, fmt.Errorf("temple reputation: %w", err)
	}
	for division := range standings {
		if division == "" || strings.TrimSpace(division) != division {
			return nil, nil, fmt.Errorf("invalid temple reputation division %q", division)
		}
	}
	return standings, unknown, nil
}

/*
================
templeReputationRecord

The meta row's bytes; empty when no division kept standings, in which
case no writer puts a row down.
================
*/
func templeReputationRecord(standings map[string]domain.TempleReputation, unknown map[string]unknownFields) (string, error) {
	if len(standings) == 0 {
		return "", nil
	}
	raw, err := encodePlaneFields(standings, unknown)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

/*
================
writeTempleReputation
================
*/
func writeTempleReputation(tx *sql.Tx, standings map[string]domain.TempleReputation) error {
	record, err := templeReputationRecord(standings, nil)
	if err != nil || record == "" {
		return err
	}
	return upsertMetaTx(tx, metaKeyTempleReputation, record)
}
