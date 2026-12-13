/*
===========================================================================

servermissions.go - the Server Mission Engine's record, per division

Port-only, custom (SRO_SERVER_MISSIONS). One meta plane holds each
division's engine state and its contribution outbox
(domain.ServerMissionPlane).

Durability. The engine saves through SaveServerMissionState, which is
commit-or-revert: when the commit fails, the division's previous state
is put back in memory and the error returned, so the engine never adopts
(nor acts on) a state the store could not write. With the synchronous
door a nil return means the transaction is on disk. Every commit that
carries this plane is durable (durable_commit.go): under
SRO_STORE_ASYNC_COMMIT too it drains the writer and applies before the
door answers, so a nil return is on disk in both modes. Producers append
contributions under the store lock and commit them in the same
transaction as their own door's records (AppendServerMissionContribution
on its own; AppendServerMissionContributionInDoor inside a gameplay
door), so a contribution and the change that earned it are kept or lost
together, and once kept they survive a crash.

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

const metaKeyServerMissions = "serverMissions"

/*
================
Store.ServerMissions

The division's plane (a deep copy); the zero value when none was kept.
================
*/
func (s *Store) ServerMissions(division string) domain.ServerMissionPlane {
	s.mu.Lock()
	defer s.mu.Unlock()
	kept := s.meta.ServerMissions[division]
	return domain.ServerMissionPlane{
		State:     domain.CloneServerMissionState(kept.State),
		Outbox:    append([]domain.ServerMissionContribution(nil), kept.Outbox...),
		OutboxSeq: kept.OutboxSeq,
	}
}

/*
================
Store.SaveServerMissionState

Replaces the division's engine state, drops the outbox entries the state
has applied (Seq <= AppliedSeq), and commits. On a failed commit the
previous state and outbox come back and the error is returned: the
caller keeps its old state and retries.
================
*/
func (s *Store) SaveServerMissionState(division string, state domain.ServerMissionState) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.meta.ServerMissions == nil {
		s.meta.ServerMissions = map[string]domain.ServerMissionPlane{}
	}
	previous, had := s.meta.ServerMissions[division]
	next := domain.ServerMissionPlane{State: domain.CloneServerMissionState(state), OutboxSeq: previous.OutboxSeq}
	if next.State.AppliedSeq > next.OutboxSeq {
		return fmt.Errorf("server missions %s: applied sequence %d is ahead of the outbox (%d)", division, next.State.AppliedSeq, next.OutboxSeq)
	}
	for _, c := range previous.Outbox {
		if c.Seq > next.State.AppliedSeq {
			next.Outbox = append(next.Outbox, c)
		}
	}
	s.meta.ServerMissions[division] = next
	s.changes.serverMissions = true
	s.changes.durable = true
	if err := s.commitCheckedLocked("server-missions " + division); err != nil {
		s.restoreServerMissionsLocked(division, previous, had)
		return err
	}
	return nil
}

/*
================
Store.AppendServerMissionContribution

Queues one contribution for the engine and commits it on its own; the
sequence it got is returned. A failed commit takes the entry back and
returns the error, so the caller knows the contribution was not kept.
================
*/
func (s *Store) AppendServerMissionContribution(division string, c domain.ServerMissionContribution) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if c.Amount <= 0 {
		return 0, fmt.Errorf("server missions %s: contribution amount %d", division, c.Amount)
	}
	previous, had := s.meta.ServerMissions[division]
	seq := s.appendContributionLocked(division, c)
	if err := s.commitCheckedLocked("server-missions-contribution " + division); err != nil {
		s.restoreServerMissionsLocked(division, previous, had)
		return 0, err
	}
	return seq, nil
}

/*
================
Store.AppendServerMissionContributionInDoor

AppendServerMissionContribution for a producer already inside a store
door (the reinforcement's character door): the entry rides that door's
commit with the records that earned it, and marks the commit durable.
Only ever called from inside a door; it takes no store lock of its own.
A non-positive amount is refused (zero sequence).
================
*/
func (s *Store) AppendServerMissionContributionInDoor(division string, c domain.ServerMissionContribution) int64 {
	if c.Amount <= 0 {
		return 0
	}
	return s.appendContributionLocked(division, c)
}

/*
================
appendContributionLocked
================
*/
func (s *Store) appendContributionLocked(division string, c domain.ServerMissionContribution) int64 {
	if s.meta.ServerMissions == nil {
		s.meta.ServerMissions = map[string]domain.ServerMissionPlane{}
	}
	previous := s.meta.ServerMissions[division]
	next := previous
	next.OutboxSeq++
	c.Seq = next.OutboxSeq
	next.Outbox = append(append([]domain.ServerMissionContribution(nil), previous.Outbox...), c)
	s.meta.ServerMissions[division] = next
	s.changes.serverMissions = true
	s.changes.durable = true
	return c.Seq
}

/*
================
Store.MarkServerMissionsDisabled

A boot with the feature off marks a division that ran the engine, so the
next enabled boot resets it (the owner's F6 rule). A division that never
ran it, or is already marked, is left alone and nothing is written.
================
*/
func (s *Store) MarkServerMissionsDisabled(division string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	previous, had := s.meta.ServerMissions[division]
	if !had || !previous.State.Enabled {
		return nil
	}
	next := previous
	next.State = domain.CloneServerMissionState(previous.State)
	next.State.Enabled = false
	s.meta.ServerMissions[division] = next
	s.changes.serverMissions = true
	s.changes.durable = true
	if err := s.commitCheckedLocked("server-missions-disabled " + division); err != nil {
		s.restoreServerMissionsLocked(division, previous, had)
		return err
	}
	return nil
}

/*
================
restoreServerMissionsLocked

Puts a division's plane back after a failed commit. The plane stays
marked touched: the next commit rewrites the restored value, which is
what the disk already holds.
================
*/
func (s *Store) restoreServerMissionsLocked(division string, previous domain.ServerMissionPlane, had bool) {
	if had {
		s.meta.ServerMissions[division] = previous
		return
	}
	delete(s.meta.ServerMissions, division)
}

/*
================
loadServerMissions

An authority that never ran the engine has no row. A division's unknown
top-level fields are returned for the next write (json.go).
================
*/
func loadServerMissions(db *sql.DB) (map[string]domain.ServerMissionPlane, map[string]unknownFields, error) {
	var raw string
	err := db.QueryRow("SELECT value FROM meta WHERE key = ?", metaKeyServerMissions).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return map[string]domain.ServerMissionPlane{}, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	var planes map[string]domain.ServerMissionPlane
	unknown, err := decodePlaneFields([]byte(raw), &planes)
	if err != nil {
		return nil, nil, fmt.Errorf("server missions: %w", err)
	}
	for division, kept := range planes {
		if division == "" || strings.TrimSpace(division) != division || !kept.Valid() {
			return nil, nil, fmt.Errorf("invalid server missions for division %q", division)
		}
	}
	return planes, unknown, nil
}

/*
================
serverMissionsRecord

The meta row's bytes; empty when no division ran the engine, in which
case no writer puts a row down.
================
*/
func serverMissionsRecord(planes map[string]domain.ServerMissionPlane, unknown map[string]unknownFields) (string, error) {
	if len(planes) == 0 {
		return "", nil
	}
	raw, err := encodePlaneFields(planes, unknown)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

/*
================
writeServerMissions
================
*/
func writeServerMissions(tx *sql.Tx, planes map[string]domain.ServerMissionPlane) error {
	record, err := serverMissionsRecord(planes, nil)
	if err != nil || record == "" {
		return err
	}
	return upsertMetaTx(tx, metaKeyServerMissions, record)
}
