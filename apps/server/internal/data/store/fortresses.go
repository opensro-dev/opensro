/*
===========================================================================

fortresses.go - the fortress door over the fortresses and fortress_requests tables

A fortress changes hands a few times a week and a request a few times a
war, so each save is its own small transaction committed before the war
lane goes on: the itemmall door's direct pattern, not the dirty-commit
planes.

===========================================================================
*/
package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"opensro.online/server/internal/domain"
)

// fortressSchema is layout 6's addition (authority_upgrade.go adds it to
// older authorities).
const fortressSchema = `
CREATE TABLE IF NOT EXISTS fortresses (
  division    TEXT    NOT NULL,
  fortress_id INTEGER NOT NULL,
  record      TEXT    NOT NULL,
  PRIMARY KEY (division, fortress_id)
);
CREATE TABLE IF NOT EXISTS fortress_structures (
  division        TEXT    NOT NULL,
  fortress_id     INTEGER NOT NULL,
  event_struct_id INTEGER NOT NULL,
  record          TEXT    NOT NULL,
  PRIMARY KEY (division, fortress_id, event_struct_id)
);
CREATE TABLE IF NOT EXISTS fortress_requests (
  division     TEXT    NOT NULL,
  fortress_id  INTEGER NOT NULL,
  guild_id     INTEGER NOT NULL,
  request_type INTEGER NOT NULL CHECK (request_type BETWEEN 0 AND 1),
  PRIMARY KEY (division, fortress_id, guild_id)
);
`

// fortressSiegeObjectSchema is layout 19's addition (layout_steps.go
// adds it to older authorities at boot).
const fortressSiegeObjectSchema = `
CREATE TABLE IF NOT EXISTS fortress_siege_objects (
  division    TEXT    NOT NULL,
  fortress_id INTEGER NOT NULL,
  gid         INTEGER NOT NULL,
  record      TEXT    NOT NULL,
  PRIMARY KEY (division, fortress_id, gid)
);
`

var errFortressUnavailable = errors.New("fortress: authority unavailable")

/*
================
Fortresses

The fortress door. Same lifetime contract as Guilds().
================
*/
func (s *Store) Fortresses() domain.FortressStore {
	return storeFortressDoor{s: s}
}

/*
================
storeFortressDoor
================
*/
type storeFortressDoor struct{ s *Store }

/*
================
FortressState
================
*/
func (door storeFortressDoor) FortressState(divisionID string) ([]domain.FortressRecord, []domain.FortressRequestRecord, error) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	if door.s.db == nil {
		return nil, nil, errFortressUnavailable
	}
	rows, err := door.s.syncDBLocked().Query("SELECT fortress_id, record FROM fortresses WHERE division = ? ORDER BY fortress_id", divisionID)
	if err != nil {
		return nil, nil, err
	}
	var records []domain.FortressRecord
	for rows.Next() {
		var id uint32
		var raw string
		if err := rows.Scan(&id, &raw); err != nil {
			rows.Close()
			return nil, nil, err
		}
		record, err := decodeFortressRecord(id, raw)
		if err != nil {
			rows.Close()
			return nil, nil, err
		}
		records = append(records, record)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	requests, err := door.s.syncDBLocked().Query("SELECT fortress_id, guild_id, request_type FROM fortress_requests WHERE division = ? ORDER BY fortress_id, guild_id", divisionID)
	if err != nil {
		return nil, nil, err
	}
	defer requests.Close()
	var out []domain.FortressRequestRecord
	for requests.Next() {
		var request domain.FortressRequestRecord
		if err := requests.Scan(&request.FortressID, &request.GuildID, &request.Kind); err != nil {
			return nil, nil, err
		}
		out = append(out, request)
	}
	return records, out, requests.Err()
}

/*
================
decodeFortressRecord

A row's JSON must name the row's own fortress.
================
*/
func decodeFortressRecord(id uint32, raw string) (domain.FortressRecord, error) {
	var record domain.FortressRecord
	// Unknown top-level fields stay on disk: the row's writer reads
	// them back before replacing it (upsertFortressTx).
	if _, err := decodeRecordFields([]byte(raw), &record); err != nil {
		return record, fmt.Errorf("fortress %d: %w", id, err)
	}
	if record.FortressID != id || record.GuildID < 0 || record.TempGuildID < 0 || record.TaxRate < -20 || record.TaxRate > 20 || record.TaxGold < 0 {
		return record, fmt.Errorf("fortress %d: inconsistent record", id)
	}
	return record, nil
}

/*
================
validateFortresses

Every stored fortress and structure row decodes and names its own keys.
================
*/
func validateFortresses(db *sql.DB) error {
	rows, err := db.Query("SELECT fortress_id, record FROM fortresses")
	if err != nil {
		return err
	}
	for rows.Next() {
		var id uint32
		var raw string
		if err := rows.Scan(&id, &raw); err != nil {
			rows.Close()
			return err
		}
		if _, err := decodeFortressRecord(id, raw); err != nil {
			rows.Close()
			return err
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	structures, err := db.Query("SELECT fortress_id, event_struct_id, record FROM fortress_structures")
	if err != nil {
		return err
	}
	defer structures.Close()
	for structures.Next() {
		var fortressID, zone uint32
		var raw string
		if err := structures.Scan(&fortressID, &zone, &raw); err != nil {
			return err
		}
		if _, err := decodeFortressStructure(fortressID, zone, raw); err != nil {
			return err
		}
	}
	return structures.Err()
}

/*
================
SaveFortress
================
*/
func (door storeFortressDoor) SaveFortress(divisionID string, record domain.FortressRecord) error {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil || divisionID == "" || record.FortressID == 0 {
		return errFortressUnavailable
	}
	// A direct write lands only after the tick's deferred rows (tickbatch.go).
	if err := s.flushDeferredLocked(); err != nil {
		return err
	}
	raw, err := json.Marshal(record)
	if err != nil {
		return err
	}
	if _, err := decodeFortressRecord(record.FortressID, string(raw)); err != nil {
		return err
	}
	if err = upsertFortressTx(s.syncDBLocked(), divisionID, record); err != nil {
		s.recordWriteFailureLocked("fortress", err)
	}
	return err
}

/*
================
upsertFortressTx

The fortress row's one writer. The game builds a fortress record from
its own state, so the unknown fields the replaced row was stored with
are read back from it here and written again (json.go, #3090).
================
*/
func upsertFortressTx(w rowWriter, division string, record domain.FortressRecord) error {
	unknown, err := storedUnknownFields[domain.FortressRecord](w,
		"SELECT record FROM fortresses WHERE division = ? AND fortress_id = ?", division, record.FortressID)
	if err != nil {
		return err
	}
	raw, err := encodeRecordFields(record, unknown)
	if err != nil {
		return err
	}
	_, err = w.Exec(
		"INSERT INTO fortresses (division, fortress_id, record) VALUES (?, ?, ?) ON CONFLICT(division, fortress_id) DO UPDATE SET record = excluded.record",
		division, record.FortressID, string(raw))
	return err
}

/*
================
SaveFortressRequest
================
*/
func (door storeFortressDoor) SaveFortressRequest(divisionID string, request domain.FortressRequestRecord, present bool) error {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil || divisionID == "" || request.FortressID == 0 || request.GuildID <= 0 || request.Kind > 1 {
		return errFortressUnavailable
	}
	// A direct write lands only after the tick's deferred rows (tickbatch.go).
	if err := s.flushDeferredLocked(); err != nil {
		return err
	}
	var err error
	if present {
		_, err = s.syncDBLocked().Exec(
			"INSERT INTO fortress_requests (division, fortress_id, guild_id, request_type) VALUES (?, ?, ?, ?) ON CONFLICT(division, fortress_id, guild_id) DO UPDATE SET request_type = excluded.request_type",
			divisionID, request.FortressID, request.GuildID, request.Kind)
	} else {
		_, err = s.syncDBLocked().Exec("DELETE FROM fortress_requests WHERE division = ? AND fortress_id = ? AND guild_id = ?",
			divisionID, request.FortressID, request.GuildID)
	}
	if err != nil {
		s.recordWriteFailureLocked("fortress-request", err)
	}
	return err
}

/*
================
FortressStructures
================
*/
func (door storeFortressDoor) FortressStructures(divisionID string) ([]domain.FortressStructureRecord, error) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	if door.s.db == nil {
		return nil, errFortressUnavailable
	}
	rows, err := door.s.syncDBLocked().Query("SELECT fortress_id, event_struct_id, record FROM fortress_structures WHERE division = ? ORDER BY fortress_id, event_struct_id", divisionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.FortressStructureRecord
	for rows.Next() {
		var fortressID, zone uint32
		var raw string
		if err := rows.Scan(&fortressID, &zone, &raw); err != nil {
			return nil, err
		}
		structure, err := decodeFortressStructure(fortressID, zone, raw)
		if err != nil {
			return nil, err
		}
		out = append(out, structure)
	}
	return out, rows.Err()
}

/*
================
decodeFortressStructure

A row's JSON must name the row's own fortress and event zone. RefObjID 0
is a stored vacancy (a demolished or removed barricade, a reset camp
site), which keeps the zone empty across a restart.
================
*/
func decodeFortressStructure(fortressID, zone uint32, raw string) (domain.FortressStructureRecord, error) {
	var structure domain.FortressStructureRecord
	// Unknown top-level fields stay on disk: SaveFortressStructure
	// reads them back before replacing the row.
	if _, err := decodeRecordFields([]byte(raw), &structure); err != nil {
		return structure, fmt.Errorf("fortress %d structure %d: %w", fortressID, zone, err)
	}
	if structure.FortressID != fortressID || structure.EventStructID != zone || structure.OwnerGuildID < 0 {
		return structure, fmt.Errorf("fortress %d structure %d: inconsistent record", fortressID, zone)
	}
	return structure, nil
}

/*
================
SaveFortressStructure
================
*/
func (door storeFortressDoor) SaveFortressStructure(divisionID string, structure domain.FortressStructureRecord, present bool) error {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil || divisionID == "" || structure.FortressID == 0 || structure.EventStructID == 0 {
		return errFortressUnavailable
	}
	// A direct write lands only after the tick's deferred rows (tickbatch.go).
	if err := s.flushDeferredLocked(); err != nil {
		return err
	}
	var err error
	if present {
		// RefObjID 0 is a vacancy row, not a missing structure (decodeFortressStructure).
		if structure.OwnerGuildID < 0 {
			return fmt.Errorf("fortress %d structure %d: inconsistent record", structure.FortressID, structure.EventStructID)
		}
		// The replaced row's unknown fields are written again (json.go).
		var unknown unknownFields
		unknown, err = storedUnknownFields[domain.FortressStructureRecord](s.syncDBLocked(),
			"SELECT record FROM fortress_structures WHERE division = ? AND fortress_id = ? AND event_struct_id = ?",
			divisionID, structure.FortressID, structure.EventStructID)
		if err != nil {
			return err
		}
		var raw []byte
		if raw, err = encodeRecordFields(structure, unknown); err != nil {
			return err
		}
		_, err = s.syncDBLocked().Exec(
			"INSERT INTO fortress_structures (division, fortress_id, event_struct_id, record) VALUES (?, ?, ?, ?) ON CONFLICT(division, fortress_id, event_struct_id) DO UPDATE SET record = excluded.record",
			divisionID, structure.FortressID, structure.EventStructID, string(raw))
	} else {
		_, err = s.syncDBLocked().Exec("DELETE FROM fortress_structures WHERE division = ? AND fortress_id = ? AND event_struct_id = ?",
			divisionID, structure.FortressID, structure.EventStructID)
	}
	if err != nil {
		s.recordWriteFailureLocked("fortress-structure", err)
	}
	return err
}

/*
================
FortressSiegeObjects
================
*/
func (door storeFortressDoor) FortressSiegeObjects(divisionID string) ([]domain.FortressSiegeObjectRecord, error) {
	door.s.mu.RLock()
	defer door.s.mu.RUnlock()
	if door.s.db == nil {
		return nil, errFortressUnavailable
	}
	rows, err := door.s.syncDBLocked().Query("SELECT fortress_id, gid, record FROM fortress_siege_objects WHERE division = ? ORDER BY fortress_id, gid", divisionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.FortressSiegeObjectRecord
	for rows.Next() {
		var fortressID, gid uint32
		var raw string
		if err := rows.Scan(&fortressID, &gid, &raw); err != nil {
			return nil, err
		}
		object, err := decodeFortressSiegeObject(fortressID, gid, raw)
		if err != nil {
			return nil, err
		}
		out = append(out, object)
	}
	return out, rows.Err()
}

/*
================
decodeFortressSiegeObject

A row's JSON must name the row's own fortress and gid, a monster and
the guild that summoned it.
================
*/
func decodeFortressSiegeObject(fortressID, gid uint32, raw string) (domain.FortressSiegeObjectRecord, error) {
	var object domain.FortressSiegeObjectRecord
	// Unknown top-level fields stay on disk: SaveFortressSiegeObject
	// reads them back before replacing the row.
	if _, err := decodeRecordFields([]byte(raw), &object); err != nil {
		return object, fmt.Errorf("fortress %d siege object %d: %w", fortressID, gid, err)
	}
	if object.FortressID != fortressID || object.GID != gid || object.Codename == "" || object.GuildID <= 0 {
		return object, fmt.Errorf("fortress %d siege object %d: inconsistent record", fortressID, gid)
	}
	return object, nil
}

/*
================
SaveFortressSiegeObject
================
*/
func (door storeFortressDoor) SaveFortressSiegeObject(divisionID string, object domain.FortressSiegeObjectRecord, present bool) error {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil || divisionID == "" || object.FortressID == 0 || object.GID == 0 {
		return errFortressUnavailable
	}
	// A direct write lands only after the tick's deferred rows (tickbatch.go).
	if err := s.flushDeferredLocked(); err != nil {
		return err
	}
	var err error
	if present {
		if object.Codename == "" || object.GuildID <= 0 {
			return fmt.Errorf("fortress %d siege object %d: inconsistent record", object.FortressID, object.GID)
		}
		// The replaced row's unknown fields are written again (json.go).
		var unknown unknownFields
		unknown, err = storedUnknownFields[domain.FortressSiegeObjectRecord](s.syncDBLocked(),
			"SELECT record FROM fortress_siege_objects WHERE division = ? AND fortress_id = ? AND gid = ?",
			divisionID, object.FortressID, object.GID)
		if err != nil {
			return err
		}
		var raw []byte
		if raw, err = encodeRecordFields(object, unknown); err != nil {
			return err
		}
		_, err = s.syncDBLocked().Exec(
			"INSERT INTO fortress_siege_objects (division, fortress_id, gid, record) VALUES (?, ?, ?, ?) ON CONFLICT(division, fortress_id, gid) DO UPDATE SET record = excluded.record",
			divisionID, object.FortressID, object.GID, string(raw))
	} else {
		_, err = s.syncDBLocked().Exec("DELETE FROM fortress_siege_objects WHERE division = ? AND fortress_id = ? AND gid = ?",
			divisionID, object.FortressID, object.GID)
	}
	if err != nil {
		s.recordWriteFailureLocked("fortress-siege-object", err)
	}
	return err
}
