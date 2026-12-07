/*
===========================================================================

fortresses_test.go - the fortress door and its layout 6 upgrade

===========================================================================
*/
package store

import (
	"path/filepath"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/tier"
)

/*
================
TestFortressIntroductionSurvivesReopen

Schema 76's optional introduction rides the fortress row (#5341): a
saved text reads back after the store reopens, and a row written
before the field existed (no introduction key in its JSON) reads as
no introduction.
================
*/
func TestFortressIntroductionSurvivesReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	door := s.Fortresses()
	saved := domain.FortressRecord{FortressID: 1, GuildID: 7, Introduction: "The Wolves hold this fort."}
	if err := door.SaveFortress(testDivision, saved); err != nil {
		t.Fatal(err)
	}
	plain := domain.FortressRecord{FortressID: 2, GuildID: 8}
	if err := door.SaveFortress(testDivision, plain); err != nil {
		t.Fatal(err)
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	records, _, err := reopened.Fortresses().FortressState(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 {
		t.Fatalf("fortresses %+v, want both rows", records)
	}
	byID := map[uint32]domain.FortressRecord{}
	for _, record := range records {
		byID[record.FortressID] = record
	}
	if !reflect.DeepEqual(byID[1], saved) {
		t.Fatalf("introduction row = %+v, want %+v", byID[1], saved)
	}
	if !reflect.DeepEqual(byID[2], plain) {
		t.Fatalf("unwritten row = %+v, want %+v (no introduction)", byID[2], plain)
	}
}

/*
================
TestFortressStateSurvivesReopen

An occupation and the war's requests are committed by their saves and read
back after the store reopens; a withdrawn request is gone.
================
*/
func TestFortressStateSurvivesReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	door := s.Fortresses()
	saved := domain.FortressRecord{FortressID: 1, GuildID: 7, TempGuildID: 9, TaxRate: 20, TaxGold: 45678,
		BattleRecords: []domain.FortressBattleRecord{{CharacterID: 7, Kills: 151, Deaths: 21, Rank: 6, RankAtMs: 123456}}}
	if err := door.SaveFortress(testDivision, saved); err != nil {
		t.Fatal(err)
	}
	for _, guild := range []int64{9, 11} {
		if err := door.SaveFortressRequest(testDivision, domain.FortressRequestRecord{FortressID: 1, GuildID: guild}, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := door.SaveFortressRequest(testDivision, domain.FortressRequestRecord{FortressID: 1, GuildID: 11}, false); err != nil {
		t.Fatal(err)
	}
	tower := domain.FortressStructureRecord{FortressID: 1, EventStructID: 85, RefObjID: 19536, OwnerGuildID: 7, HP: 120, State: 1}
	if err := door.SaveFortressStructure(testDivision, tower, true); err != nil {
		t.Fatal(err)
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	records, requests, err := reopened.Fortresses().FortressState(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || !reflect.DeepEqual(records[0], saved) {
		t.Fatalf("fortresses %+v", records)
	}
	if len(requests) != 1 || requests[0].GuildID != 9 {
		t.Fatalf("requests %+v", requests)
	}
	structures, err := reopened.Fortresses().FortressStructures(testDivision)
	if err != nil || len(structures) != 1 || structures[0] != tower {
		t.Fatalf("structures %+v (%v)", structures, err)
	}
	if other, _, err := reopened.Fortresses().FortressState("other"); err != nil || len(other) != 0 {
		t.Fatalf("another division sees %+v (%v)", other, err)
	}
}

/*
================
TestFortressStructureVacancySurvivesReopen

A removed barricade and a reset camp store their zone as a row of no
object (the demolition's vacancy): the vacancy replaces the structure
that stood there and reads back after the store reopens, so a restart
does not raise the removed structure again.
================
*/
func TestFortressStructureVacancySurvivesReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	door := s.Fortresses()
	barricade := domain.FortressStructureRecord{FortressID: 1, EventStructID: 118, RefObjID: 22570, OwnerGuildID: 1, HP: 80000}
	if err := door.SaveFortressStructure(testDivision, barricade, true); err != nil {
		t.Fatal(err)
	}
	removed := domain.FortressStructureRecord{FortressID: 1, EventStructID: 118, OwnerGuildID: 3}
	emptySite := domain.FortressStructureRecord{FortressID: 1, EventStructID: 131}
	for _, vacancy := range []domain.FortressStructureRecord{removed, emptySite} {
		if err := door.SaveFortressStructure(testDivision, vacancy, true); err != nil {
			t.Fatalf("vacancy %+v refused: %v", vacancy, err)
		}
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	structures, err := reopened.Fortresses().FortressStructures(testDivision)
	if err != nil || !reflect.DeepEqual(structures, []domain.FortressStructureRecord{removed, emptySite}) {
		t.Fatalf("structures %+v (%v)", structures, err)
	}
}

/*
================
TestFortressSiegeObjectRowsSurviveReopen

A summoned object's row is committed by its save and read back after
the store reopens under its fortress and gid; its release removes it,
and a row naming no monster is refused.
================
*/
func TestFortressSiegeObjectRowsSurviveReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	door := s.Fortresses()
	guard := domain.FortressSiegeObjectRecord{FortressID: 1, GID: 4242, Codename: "COS_GUARD_TEST", GuildID: 99, RegionID: 0x62aa, X: 130, Y: 20, Z: 100}
	if err := door.SaveFortressSiegeObject(testDivision, guard, true); err != nil {
		t.Fatal(err)
	}
	if err := door.SaveFortressSiegeObject(testDivision, domain.FortressSiegeObjectRecord{FortressID: 1, GID: 4243, GuildID: 99}, true); err == nil {
		t.Fatal("a row naming no monster was stored")
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	objects, err := reopened.Fortresses().FortressSiegeObjects(testDivision)
	if err != nil || len(objects) != 1 || objects[0] != guard {
		t.Fatalf("siege objects %+v (%v)", objects, err)
	}
	if err := reopened.Fortresses().SaveFortressSiegeObject(testDivision, guard, false); err != nil {
		t.Fatal(err)
	}
	if objects, err := reopened.Fortresses().FortressSiegeObjects(testDivision); err != nil || len(objects) != 0 {
		t.Fatalf("the release left %+v (%v)", objects, err)
	}
	if other, err := reopened.Fortresses().FortressSiegeObjects("other"); err != nil || len(other) != 0 {
		t.Fatalf("another division sees %+v (%v)", other, err)
	}
}

/*
================
TestFortressTaxStateSurvivesReopen
================
*/
func TestFortressTaxStateSurvivesReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	want := domain.FortressRecord{FortressID: 1, GuildID: 41, TaxRate: -20, TaxGold: 12345}
	if err := s.Fortresses().SaveFortress(testDivision, want); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []domain.FortressRecord{
		{FortressID: 1, TaxRate: -21}, {FortressID: 1, TaxRate: 21}, {FortressID: 1, TaxGold: -1},
	} {
		if err := s.Fortresses().SaveFortress(testDivision, invalid); err == nil {
			t.Fatalf("invalid tax accepted: %+v", invalid)
		}
	}
	s.Close()
	s = openTest(t, dir, newTestClock())
	rows, _, err := s.Fortresses().FortressState(testDivision)
	if err != nil || len(rows) != 1 || !reflect.DeepEqual(rows[0], want) {
		t.Fatalf("tax state after reopen: %+v, %v", rows, err)
	}
}

/*
================
TestLayout5AuthorityGainsTheFortressTables

A schema 16 authority still at layout 5 upgrades to layout 6 with empty
fortress tables and its characters untouched.
================
*/
func TestLayout5AuthorityGainsTheFortressTables(t *testing.T) {
	tier.Long(t, "a schema-16 layout-5 authority gains empty fortress tables with its characters untouched")

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	if err := s.CreateCharacter(testDivision, "account", seededCharacter()); err != nil {
		t.Fatal(err)
	}
	s.Close()
	db, err := connectDB(filepath.Join(dir, DBFileName))
	if err != nil {
		t.Fatal(err)
	}
	downgradeToLayout5(t, db)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatal("upgrade", backup, err)
	}
	reopened := openTest(t, dir, newTestClock())
	if len(reopened.Characters().CharactersForDivision(testDivision)) != 1 {
		t.Fatal("character lost")
	}
	if records, requests, err := reopened.Fortresses().FortressState(testDivision); err != nil || len(records)+len(requests) != 0 {
		t.Fatalf("fresh fortress tables %+v %+v (%v)", records, requests, err)
	}
}

/*
================
TestFortressReturnCooldownSurvivesReopen

The fortress-return cooldown (the server's fortress-return timed job) is part of the
character record.
================
*/
func TestFortressReturnCooldownSurvivesReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	if err := s.CreateCharacter(testDivision, "account", seededCharacter()); err != nil {
		t.Fatal(err)
	}
	c := s.Characters().CharactersForDivision(testDivision)[0]
	if !s.UpdateCharacter(c, "fortress-return", func() bool {
		c.FortressReturnUntilMs = 1234567
		return true
	}) {
		t.Fatal("cooldown not committed")
	}
	s.Close()
	again := openTest(t, dir, newTestClock())
	if got := again.Characters().CharactersForDivision(testDivision)[0].FortressReturnUntilMs; got != 1234567 {
		t.Fatalf("cooldown after reopen = %d", got)
	}
}
