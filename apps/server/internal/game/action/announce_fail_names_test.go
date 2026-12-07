/*
===========================================================================

announce_fail_names_test.go - SRO_ANNOUNCE_FAIL_NAMES (port-only, not native)

The break and failed-reinforce notices name the job alias (#1738) by
default; with the flag on they name the character, as the success
notice does (owner decision 2026-12-06). Both settings are tested.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestFailNoticeNameFollowsTheFlag
================
*/
func TestFailNoticeNameFollowsTheFlag(t *testing.T) {
	character := &enterworld.Character{Name: "Hero"}
	character.Job.Alias = "leChiffre"
	bare := &enterworld.Character{Name: "Hero"}
	for _, tc := range []struct {
		on        bool
		character *enterworld.Character
		want      string
	}{
		{false, character, "leChiffre"},
		{false, bare, "a player"},
		{true, character, "Hero"},
		{true, bare, "Hero"},
	} {
		rt := &Runtime{}
		rt.Announce.FailNames = tc.on
		if got := rt.failNoticeName(tc.character); got != tc.want {
			t.Fatalf("flag %v, alias %q: %q, want %q", tc.on, tc.character.Job.Alias, got, tc.want)
		}
	}
}

/*
================
TestFailNamesFlagIsReadFromTheEnvironment
================
*/
func TestFailNamesFlagIsReadFromTheEnvironment(t *testing.T) {
	t.Setenv(EnvAnnounceFailNames, "")
	if AnnouncementsFromEnv().FailNames {
		t.Fatal("unset must be off (native default)")
	}
	t.Setenv(EnvAnnounceFailNames, "on")
	if !AnnouncementsFromEnv().FailNames {
		t.Fatal("on must name the character")
	}
}
