package title

import (
	"opensro.online/server/internal/domain"
	"strings"
	"testing"
)

// --- All board ids resolve, distinct ranks coexist and native titles win. ---
func TestPodiumOwnership(t *testing.T) {
	var state domain.TitleState
	state.GrantTitle(1, 1)
	state.TitleID = 1
	a := Awards{}
	for board := MonthChampion; board < boardCount; board++ {
		for rank := 1; rank <= PodiumSize+1; rank++ {
			a.Add(7, board, rank)
			a.Add(7, board, rank)
		}
	}
	ids := a[7]
	if len(ids) != int(boardCount-2)*PodiumSize+2 {
		t.Fatalf("got %d places", len(ids))
	}
	for _, id := range ids {
		row, ok := Row(id)
		if !ok || Known(id) || !strings.Contains(row.Format, formatName) {
			t.Fatalf("bad format %d", id)
		}
	}
	if !Sync(&state, ids, 2, true) || state.TitleID != 1 || NeedsSync(state, ids) {
		t.Fatal("overrode a native choice or repeated sync")
	}
	if !Sync(&state, nil, 3, true) || state.TitleID != 1 || len(state.OwnedRows()) != 1 {
		t.Fatal("failed to expire just the podium")
	}
	var contributor domain.TitleState
	if !Sync(&contributor, ids[:1], 2, false) || contributor.TitleID != 0 {
		t.Fatal("contributor replaced")
	}
}

// --- Job aliases must not carry a character's public place. ---
func TestPodiumJobPrivacy(t *testing.T) {
	a := Awards{}
	a.Add(7, Gear, 1)
	Publish(&Snapshot{Places: a})
	t.Cleanup(func() { Publish(nil) })
	id := a[7][0]
	if PeerID(7, id, true) != 0 || PeerID(7, id, false) != id || PeerID(8, id, false) != 0 || PeerID(7, 1, true) != 1 {
		t.Fatal("title crossed job or ownership boundary")
	}
}

// --- A failed first read and an expired cache hide the title without forgetting intent. ---
func TestPodiumUnavailableDoesNotRegrant(t *testing.T) {
	for _, wear := range []bool{false, true} {
		checkPodiumRecovery(t, wear)
	}
}

// --- Only a valid empty result is a revocation. ---
func checkPodiumRecovery(t *testing.T, wear bool) {
	t.Helper()
	var state domain.TitleState
	places := Awards{}
	places.Add(7, Bugs, 1)
	Sync(&state, places[7], 1, wear)
	wanted := state.TitleID
	t.Cleanup(func() { Publish(nil) })
	for _, snapshot := range []*Snapshot{{MissingBugs: true}, {Places: places}, {MissingBugs: true}, {Places: places}} {
		Publish(snapshot)
		if Sync(&state, snapshot.ForSync(7, state), 2, true) || state.TitleID != wanted {
			t.Fatal("outage changed saved preference")
		}
		if snapshot.MissingBugs && VisibleID(7, wanted) != 0 {
			t.Fatal("unverified award remained visible")
		}
	}
	if !Sync(&state, nil, 3, true) || len(state.OwnedRows()) != 0 {
		t.Fatal("confirmed loss should revoke")
	}
}
