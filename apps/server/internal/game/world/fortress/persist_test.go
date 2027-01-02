/*
===========================================================================

persist_test.go - fortress authority persistence and failed-write behavior

===========================================================================
*/
package fortress

import (
	"errors"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
memoryFortressStore

A FortressStore that keeps rows in maps and can be told to fail.
================
*/
type memoryFortressStore struct {
	records  map[uint32]domain.FortressRecord
	requests map[int64]domain.FortressRequestRecord
	fail     bool
}

/*
================
FortressState
================
*/
func (m *memoryFortressStore) FortressState(string) ([]domain.FortressRecord, []domain.FortressRequestRecord, error) {
	var records []domain.FortressRecord
	for _, r := range m.records {
		records = append(records, r)
	}
	var requests []domain.FortressRequestRecord
	for _, r := range m.requests {
		requests = append(requests, r)
	}
	return records, requests, nil
}

/*
================
SaveFortress
================
*/
func (m *memoryFortressStore) SaveFortress(_ string, record domain.FortressRecord) error {
	if m.fail {
		return errors.New("disk on fire")
	}
	m.records[record.FortressID] = record
	return nil
}

/*
================
SaveFortress
================
*/
/*
================
SaveFortressRequest
================
*/
func (m *memoryFortressStore) SaveFortressRequest(_ string, request domain.FortressRequestRecord, present bool) error {
	if m.fail {
		return errors.New("disk on fire")
	}
	if present {
		m.requests[request.GuildID] = request
	} else {
		delete(m.requests, request.GuildID)
	}
	return nil
}

/*
================
FortressStructures
================
*/
func (m *memoryFortressStore) FortressStructures(string) ([]domain.FortressStructureRecord, error) {
	return nil, nil
}

/*
================
SaveFortress
================
*/
/*
================
SaveFortressStructure
================
*/
func (m *memoryFortressStore) SaveFortressStructure(string, domain.FortressStructureRecord, bool) error {
	return nil
}

/*
================
FortressSiegeObjects
================
*/
func (m *memoryFortressStore) FortressSiegeObjects(string) ([]domain.FortressSiegeObjectRecord, error) {
	return nil, nil
}

/*
================
SaveFortressSiegeObject
================
*/
func (m *memoryFortressStore) SaveFortressSiegeObject(string, domain.FortressSiegeObjectRecord, bool) error {
	return nil
}

/*
================
TestFortressRowsSurviveARestart

Restore brings back an occupation and the war's requests; requests and
captures save as they change, a request the store refuses is undone, and
the war's end clears its requests.
================
*/
func TestFortressRowsSurviveARestart(t *testing.T) {
	store := &memoryFortressStore{
		records:  map[uint32]domain.FortressRecord{1: {FortressID: 1, GuildID: 7}},
		requests: map[int64]domain.FortressRequestRecord{9: {FortressID: 1, GuildID: 9}},
	}
	a := New([]Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN"}})
	if err := a.Restore("a", store); err != nil {
		t.Fatal(err)
	}
	record, _ := a.Get("a", 1)
	if record.GuildID != 7 || len(record.Applicants) != 1 {
		t.Fatalf("restored %+v", record)
	}
	if !a.SetApplication("a", 1, 11, RequestAlly, true) || store.requests[11].Kind != uint8(RequestAlly) {
		t.Fatal("the request did not save")
	}
	store.fail = true
	if a.SetApplication("a", 1, 12, RequestAttack, true) {
		t.Fatal("a request the store refused was confirmed")
	}
	if record, _ = a.Get("a", 1); len(record.Applicants) != 2 {
		t.Fatalf("the refused request stayed: %+v", record.Applicants)
	}
	store.fail = false
	a.Capture("a", 1, 9, 0)
	if store.records[1].TempGuildID != 9 {
		t.Fatalf("capture not saved: %+v", store.records[1])
	}
	a.FinishWar("a", 1)
	if !reflect.DeepEqual(store.records[1], domain.FortressRecord{FortressID: 1, GuildID: 9}) || len(store.requests) != 0 {
		t.Fatalf("war end saved %+v with requests %+v", store.records[1], store.requests)
	}
	// A stored fortress the catalogue does not list (its import was
	// switched off at build time, #5940) is parked, not refused: its rows
	// stay in the store untouched and the boot log can name it.
	held := domain.FortressRecord{FortressID: 4, GuildID: 31, TaxRate: 5, TaxGold: 700}
	stranger := &memoryFortressStore{
		records:  map[uint32]domain.FortressRecord{1: {FortressID: 1}, 4: held},
		requests: map[int64]domain.FortressRequestRecord{32: {FortressID: 4, GuildID: 32, Kind: uint8(RequestAttack)}},
	}
	served := New([]Catalog{{ID: 1}})
	if err := served.Restore("a", stranger); err != nil {
		t.Fatalf("a stored fortress missing from the catalogue stopped the restore: %v", err)
	}
	if got, heldByGuild := served.Unserved(); !reflect.DeepEqual(got, []uint32{4}) || !heldByGuild {
		t.Fatalf("unserved fortresses = %v (held %v), want [4], held", got, heldByGuild)
	}
	empty := New([]Catalog{{ID: 1}})
	if err := empty.Restore("a", &memoryFortressStore{records: map[uint32]domain.FortressRecord{4: {FortressID: 4}}}); err != nil {
		t.Fatal(err)
	}
	if got, heldByGuild := empty.Unserved(); !reflect.DeepEqual(got, []uint32{4}) || heldByGuild {
		t.Fatalf("an unlisted fortress nobody holds = %v (held %v), want [4], not held", got, heldByGuild)
	}
	if _, ok := served.Get("a", 4); ok {
		t.Fatal("an unlisted fortress was served")
	}
	served.Capture("a", 1, 9, 0)
	served.FinishWar("a", 1)
	if !reflect.DeepEqual(stranger.records[4], held) {
		t.Fatalf("a save touched the parked fortress: %+v", stranger.records[4])
	}
}
