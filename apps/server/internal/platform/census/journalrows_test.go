/*
===========================================================================

journalrows_test.go - the remembered journal reads as a fresh one does

===========================================================================
*/
package census

import (
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"opensro.online/server/internal/platform/connjournal"
	"opensro.online/server/internal/testsupport/wait"
)

/*
================
TestJournalMemoryAgreesWithAFreshRead

Sessions open and close between the snapshots of one memory. Each
snapshot must equal one read from the file alone, and a bound moved on
drops the rows before it.
================
*/
func TestJournalMemoryAgreesWithAFreshRead(t *testing.T) {
	const rounds, perRound = 4, 5
	journal, err := connjournal.Open(filepath.Join(t.TempDir(), "connections.sqlite"), "global-official",
		[]byte("census-test-key-32-bytes-exactly!!"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = journal.Close() }()
	remembered := JournalRows(journal)
	for round := range rounds {
		for i := range perRound {
			journal.RecordEntered(connjournal.Entry{Session: fmt.Sprintf("s%d-%d", round, i), Account: "a", Character: "Anna",
				Transport: "webtransport", UserAgent: "Mozilla/5.0"})
		}
		// The first of this round and the last of the one before close.
		journal.CloseSession(fmt.Sprintf("s%d-0", round), &connjournal.Activity{FramesIn: 7})
		journal.CloseSession(fmt.Sprintf("s%d-%d", round-1, perRound-1), nil)
		closed := 1 + 2*round
		wait.Eventually(t, 5*time.Second, "the round is written", func() bool {
			fresh, err := JournalRows(journal)(0)
			return err == nil && len(fresh) == (round+1)*perRound && countClosed(fresh) == closed
		})
		fresh, err := JournalRows(journal)(0)
		if err != nil {
			t.Fatal(err)
		}
		got, err := remembered(0)
		if err != nil || !reflect.DeepEqual(got, fresh) {
			t.Fatalf("round %d: %v\n got %+v\nwant %+v", round, err, got, fresh)
		}
	}
	later := time.Now().Add(time.Hour).UnixMilli()
	if got, err := remembered(later); err != nil || len(got) != 0 {
		t.Fatal("rows before the bound stayed", got, err)
	}
	if got, err := remembered(0); err != nil || len(got) != rounds*perRound {
		t.Fatal("an earlier bound did not read the file again", len(got), err)
	}
}

func countClosed(spans []Span) int {
	closed := 0
	for _, span := range spans {
		if span.Ended != 0 {
			closed++
		}
	}
	return closed
}
