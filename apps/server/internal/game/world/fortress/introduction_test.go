/*
===========================================================================

introduction_test.go - the fortress introduction at the authority

The text rides the fortress row (#5341): a set saves before it
reports, a failed save keeps the old text, a restart reads it back,
and a war end resets it whoever holds the fortress next. The stored
permission stands at its default (allowed), as nothing writes it.

===========================================================================
*/
package fortress

import (
	"testing"

	"opensro.online/server/internal/domain"
)

// introTestDivision is the one division these tests open.
const introTestDivision = "intro-test"

/*
================
introAuthority

A one-fortress authority over the memory store, restored so its
record stands occupied by guild 41.
================
*/
func introAuthority(t *testing.T) (*Authority, *memoryFortressStore) {
	t.Helper()
	store := &memoryFortressStore{
		records:  map[uint32]domain.FortressRecord{1: {FortressID: 1, GuildID: 41}},
		requests: map[int64]domain.FortressRequestRecord{},
	}
	a := New([]Catalog{{ID: 1}})
	if err := a.Restore(introTestDivision, store); err != nil {
		t.Fatal(err)
	}
	return a, store
}

/*
================
TestIntroductionSetSavesAndRestores
================
*/
func TestIntroductionSetSavesAndRestores(t *testing.T) {
	a, store := introAuthority(t)
	record, ok := a.Get(introTestDivision, 1)
	if !ok || record.Introduction != "" || !record.IntroductionPermission {
		t.Fatalf("fresh record = %+v, %v; want no text and the permission at its default", record, ok)
	}
	if !a.SetIntroduction(introTestDivision, 1, "The Wolves hold this fort.") {
		t.Fatal("the set did not report")
	}
	if got := store.records[1].Introduction; got != "The Wolves hold this fort." {
		t.Fatalf("stored introduction = %q, want the set text saved with the row", got)
	}
	restored := New([]Catalog{{ID: 1}})
	if err := restored.Restore(introTestDivision, store); err != nil {
		t.Fatal(err)
	}
	record, ok = restored.Get(introTestDivision, 1)
	if !ok || record.Introduction != "The Wolves hold this fort." {
		t.Fatalf("restored introduction = %q, %v; want the saved text", record.Introduction, ok)
	}
	if a.SetIntroduction(introTestDivision, 999, "nowhere") {
		t.Fatal("a set on an unknown fortress reported")
	}
	if a.SetIntroduction(introTestDivision, 1, "The Wolves hold this fort.") {
		t.Fatal("an unchanged set reported a write")
	}
}

/*
================
TestIntroductionFailedSaveKeepsOldText
================
*/
func TestIntroductionFailedSaveKeepsOldText(t *testing.T) {
	a, store := introAuthority(t)
	if !a.SetIntroduction(introTestDivision, 1, "first") {
		t.Fatal("the first set did not report")
	}
	store.fail = true
	if a.SetIntroduction(introTestDivision, 1, "second") {
		t.Fatal("a set whose save failed reported")
	}
	record, _ := a.Get(introTestDivision, 1)
	if record.Introduction != "first" || store.records[1].Introduction != "first" {
		t.Fatalf("after the failed save: live %q, stored %q; want the old text both ways",
			record.Introduction, store.records[1].Introduction)
	}
}

/*
================
TestIntroductionWarEndResets

The war end clears the text on a capture and on a held fortress
alike: the text belongs to the war fought under it.
================
*/
func TestIntroductionWarEndResets(t *testing.T) {
	a, _ := introAuthority(t)
	if !a.SetIntroduction(introTestDivision, 1, "defenders' words") {
		t.Fatal("the set did not report")
	}
	a.FinishWar(introTestDivision, 1)
	if record, _ := a.Get(introTestDivision, 1); record.Introduction != "" {
		t.Fatalf("introduction after a held war = %q, want it reset", record.Introduction)
	}

	a, _ = introAuthority(t)
	if !a.SetIntroduction(introTestDivision, 1, "holders' words") {
		t.Fatal("the set did not report")
	}
	state := a.divisionLocked(introTestDivision)
	state.records[1].TempGuildID = 42
	owner, changed := a.FinishWar(introTestDivision, 1)
	if owner != 42 || !changed {
		t.Fatalf("war end = owner %d, changed %v; want the capture to land", owner, changed)
	}
	if record, _ := a.Get(introTestDivision, 1); record.Introduction != "" {
		t.Fatalf("introduction after a capture = %q, want it reset", record.Introduction)
	}
}
