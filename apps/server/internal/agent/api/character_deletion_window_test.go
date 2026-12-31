/*
===========================================================================

character_deletion_window_test.go - the character list names when a deletion matures

The select screen counts down to deleteMaturesAt, so the instant must come
from the store's own deletion window (native seven days, or the shard's
SRO_QUICK_CHARACTER_DELETE day), never from a client constant.

===========================================================================
*/

package agentapi

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
TestCharacterListNamesTheDeletionMaturity
================
*/
func TestCharacterListNamesTheDeletionMaturity(t *testing.T) {
	api, st := newTestAPI(t)
	reserved := time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)
	c := &domain.Character{Name: "doomed", DeletePending: true, DeleteReservedAt: reserved.Format(time.RFC3339)}
	got := api.createdCharacterJSON(c)["deleteMaturesAt"]
	want := reserved.Add(st.DeletionWindow()).Format(time.RFC3339)
	if got != want {
		t.Fatalf("deleteMaturesAt = %v, want %s (the store's window)", got, want)
	}
	if _, ok := api.createdCharacterJSON(&domain.Character{Name: "kept"})["deleteMaturesAt"]; ok {
		t.Fatal("a character with no reservation names no maturity")
	}
}

/*
================
TestCharacterListNamesTheDeletionWait

The delete warning is read before anything is reserved, so every row
names the wait.
================
*/
func TestCharacterListNamesTheDeletionWait(t *testing.T) {
	api, st := newTestAPI(t)
	want := int64(st.DeletionWindow() / time.Hour)
	if got := api.createdCharacterJSON(&domain.Character{Name: "kept"})["deletionWindowHours"]; got != want {
		t.Fatalf("deletionWindowHours = %v, want %d (the store's window)", got, want)
	}
}

/*
================
TestInPlayDeletionNamesBlockerWithoutStartingTimer
================
*/
func TestInPlayDeletionNamesBlockerWithoutStartingTimer(t *testing.T) {
	api, authority := newTestAPI(t)
	handler := authenticatedHandler(t, api, "alice")
	created := postJSON(t, handler, "/character/create", createBody("AliceHero"))
	if created["nativeResult"] != float64(1) {
		t.Fatal("creation failed")
	}
	api.characterInPlay = func(division, name string) bool { return division == testDivision && name == "AliceHero" }
	reply := postJSON(t, handler, "/character/delete-action", map[string]any{"action": 3, "characterName": "AliceHero"})
	c := authority.Characters().CharactersForDivision(testDivision)[0]
	if reply["nativeErrorCode"] != float64(errDeleteInPlay) || reply["nativeResult"] != float64(0) ||
		c.DeletePending || c.DeleteReservedAt != "" {
		t.Fatalf("refusal changed reservation: %v", reply)
	}
}
