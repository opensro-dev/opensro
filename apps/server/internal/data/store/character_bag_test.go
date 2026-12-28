/*
===========================================================================

character_bag_test.go - a bag encoded row by row is json.Marshal's bag

The commit reuses the text of every bag row that did not change
(character_bag.go). These tests change a bag in every way play and
failure change one and hold each row on disk against json.Marshal of the
live character, prove that an unchanged row's text is reused, and carry
the benchmark of the saving.

===========================================================================
*/
package store

import (
	"bytes"
	"encoding/json"
	"math/rand"
	"reflect"
	"slices"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/platform/jsonscratch"
)

const (
	bagTestSteps = 1500
	// bagTestMaxRows keeps the seeded bag small enough for every row to
	// be hit often.
	bagTestMaxRows = 14
	// bagTestTrickyText holds everything json.Marshal escapes and the
	// text the bag's place in a record is found by.
	bagTestTrickyText = "\"missionInventory\":null,<&>\\\u2028 \x01é"
	// bagBenchRows is the bag of a load test player.
	bagBenchRows = 60
)

/*
================
bagTestRow

A row at slot: a plain one, a pet with cargo, or a Magic Cube with its
elixirs.
================
*/
func bagTestRow(rng *rand.Rand, slot int64) domain.InventoryRow {
	row := equalFixtureRow(int(slot))
	switch rng.Intn(5) {
	case 0:
		row.Summon = &domain.CharacterCOS{GID: uint32(slot), Container: &domain.COSContainer{Rows: equalFixtureBag()}}
	case 1:
		row.LinkedStorage = &domain.COSContainer{Rows: equalFixtureBag()}
	case 2:
		row.TradeOwner = bagTestTrickyText
	}
	return row
}

/*
================
bagTestChange

One seeded change to c's bag, or to something beside it.
================
*/
func bagTestChange(t *testing.T, rng *rand.Rand, c *domain.Character) {
	rows := c.MissionInventory
	at := 0
	if len(rows) > 0 {
		at = rng.Intn(len(rows))
	}
	switch action := rng.Intn(20); {
	case action == 0:
		c.MissionInventory = nil
	case action == 1:
		c.MissionInventory = []domain.InventoryRow{}
	case action < 7 && len(rows) < bagTestMaxRows:
		c.MissionInventory = slices.Insert(rows, at, bagTestRow(rng, int64(rng.Intn(bagTestMaxRows))))
	case action < 9 && len(rows) > 0:
		c.MissionInventory = slices.Delete(rows, at, at+1)
	case action < 11 && len(rows) > 0:
		other := rng.Intn(len(rows))
		rows[at], rows[other] = rows[other], rows[at]
	case action < 17 && len(rows) > 0:
		leaves := leavesOf("bag", reflect.ValueOf(&c.MissionInventory).Elem(), nil)
		if hit := leaves[rng.Intn(len(leaves))]; !mutatePersistedFieldValue(hit.value) {
			t.Fatalf("no generic mutation for %s", hit.path)
		}
	default:
		c.Gold = int64Ptr(rng.Int63n(1_000_000))
	}
}

/*
================
failNextCommit

Runs a change whose commit fails before the disk sees it; the change
itself stays in memory, still to be written.
================
*/
func failNextCommit(s *Store, c *domain.Character, change func()) {
	s.beforeSQLiteCommit = func() { panic("injected commit failure") }
	defer func() {
		_ = recover()
		s.beforeSQLiteCommit = nil
	}()
	s.MutateCharacter(c, "bag-doomed", change)
}

/*
================
TestSavedBagMatchesMarshal

Two characters under seeded bag changes, with failed commits, released
copies and doors that write the row in their own transaction in between:
after each commit the row on disk is json.Marshal's for the live
character.
================
*/
func TestSavedBagMatchesMarshal(t *testing.T) {
	t.Parallel()
	rng := rand.New(rand.NewSource(4587))
	s := openTestSync(t, t.TempDir(), newTestClock())
	characters := [2]*domain.Character{equalFixtureCharacter(), equalFixtureCharacter()}
	for i, c := range characters {
		c.Name = []string{"bagfirst", "bagsecond"}[i]
		if err := s.CreateCharacter(testDivision, "bag-account", c); err != nil {
			t.Fatal(err)
		}
	}
	for step := range bagTestSteps {
		c := characters[rng.Intn(len(characters))]
		change := func() { bagTestChange(t, rng, c) }
		switch rng.Intn(12) {
		case 0:
			failNextCommit(s, c, change)
		case 1:
			s.ReleaseCommittedCopy(testDivision, c.ID)
		case 2:
			change()
			writeThroughDoor(t, s, c)
		}
		s.MutateCharacter(c, "bag-change", change)
		want, err := json.Marshal(packCharacterForStore(c))
		if err != nil {
			t.Fatal(err)
		}
		if got := readCharacterRecordRaw(t, s, testDivision, c.Name); got != string(want) {
			t.Fatalf("step %d: %s on disk differs from Marshal:\ngot:  %s\nwant: %s", step, c.Name, got, want)
		}
	}
}

/*
================
writeThroughDoor

The character's row through a door's own transaction, which writes past
the saved bags.
================
*/
func writeThroughDoor(t *testing.T, s *Store, c *domain.Character) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.beginCharacterTxLocked("bag-door")
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.upsertCharacter(testDivision, c); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

/*
================
bagTestCommit

A commit attempt that only encodes.
================
*/
func bagTestCommit() *characterRowCommit {
	return &characterRowCommit{scratch: &jsonscratch.Scratch{}, bags: &bagTexts{}}
}

/*
================
TestSavedBagTextIsReused

A row that did not change is not encoded again: its saved text, marked
here, comes back in the next record, also from behind a row that left
and one that arrived. A changed row's text does not.
================
*/
func TestSavedBagTextIsReused(t *testing.T) {
	t.Parallel()
	const mark = "MARKED"
	w, c := bagTestCommit(), equalFixtureCharacter()
	key := committedCharacterKey{division: testDivision, id: c.ID}
	marks := func() int {
		t.Helper()
		record, err := w.encodeRecord(key, c, domain.CloneCharacter(c).MissionInventory)
		if err != nil {
			t.Fatal(err)
		}
		return strings.Count(string(record), mark)
	}
	if got := marks(); got != 0 {
		t.Fatalf("the first record holds %d marks", got)
	}
	bag := w.bags.saved[key]
	bag.text = bytes.ReplaceAll(bag.text, []byte("ITEM_E"), []byte(mark))
	if got := marks(); got != equalFixtureRows {
		t.Fatalf("an untouched bag reused %d rows, want %d", got, equalFixtureRows)
	}
	c.MissionInventory[1].StackCount++
	if got := marks(); got != equalFixtureRows-1 {
		t.Fatalf("one changed row left %d rows reused, want %d", got, equalFixtureRows-1)
	}
	c.MissionInventory = append([]domain.InventoryRow{equalFixtureRow(equalFixtureRows)}, c.MissionInventory[1:]...)
	if got := marks(); got != 1 {
		t.Fatalf("a row gone and one new in front left %d rows reused, want the last one", got)
	}
}

/*
================
TestForgottenBagIsEncodedAgain

A released character leaves no text behind.
================
*/
func TestForgottenBagIsEncodedAgain(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	c, _ := stageCommittedCopy(t, s)
	if len(s.bags.saved) != 1 {
		t.Fatalf("%d saved bags after one commit, want 1", len(s.bags.saved))
	}
	s.ReleaseCommittedCopy(testDivision, c.ID)
	if len(s.bags.saved) != 0 {
		t.Fatalf("%d saved bags after the release, want none", len(s.bags.saved))
	}
}

/*
================
BenchmarkEncodeRecord

One load test player's record: encoded whole as every commit did, and
through the saved bag with nothing, one row and every row changed in it.
================
*/
func BenchmarkEncodeRecord(b *testing.B) {
	for _, bench := range []struct {
		name    string
		changed int
	}{{"BagUntouched", 0}, {"OneRowChanged", 1}, {"EveryRowChanged", bagBenchRows}} {
		b.Run(bench.name, func(b *testing.B) {
			w, c := bagTestCommit(), bagBenchCharacter()
			key := committedCharacterKey{division: testDivision, id: c.ID}
			// Two bags taken in turn, so nothing writes a saved one.
			bags := [2][]domain.InventoryRow{c.MissionInventory, slices.Clone(c.MissionInventory)}
			for i := range bench.changed {
				bags[1][i].StackCount++
			}
			b.ReportAllocs()
			for turn := 0; b.Loop(); turn++ {
				c.MissionInventory = bags[turn%len(bags)]
				if _, err := w.encodeRecord(key, c, c.MissionInventory); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
	b.Run("Whole", func(b *testing.B) {
		c, scratch := bagBenchCharacter(), &jsonscratch.Scratch{}
		b.ReportAllocs()
		for b.Loop() {
			if _, err := encodeCharacterBorrowed(scratch, testDivision, c, ""); err != nil {
				b.Fatal(err)
			}
		}
	})
}

/*
================
bagBenchCharacter
================
*/
func bagBenchCharacter() *domain.Character {
	c := seededCharacter()
	row := c.MissionInventory[0]
	c.MissionInventory = nil
	for slot := range int64(bagBenchRows) {
		row.Slot, row.RecordID = slot, uint64(slot+1)
		c.MissionInventory = append(c.MissionInventory, row)
	}
	return c
}
