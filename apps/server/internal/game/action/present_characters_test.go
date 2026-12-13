/*
===========================================================================

present_characters_test.go - presence walks visit the bound sessions only

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestRewardRosterVisitsOnlyBoundCharacters

#4587: the reward roster used to ask presence about every stored character
on every credited hit. With the session hook wired it visits only the names
bound to world-ready sessions, keeps exactly the characters presence
admits, and keeps the stored roster's character ID order.
================
*/
func TestRewardRosterVisitsOnlyBoundCharacters(t *testing.T) {
	rt, _, picker, peer, _ := sharedPickupFixture(t)
	source := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	for i := range 20 {
		offline := picker.Snapshot()
		offline.ID = int64(100 + i)
		offline.Name = "Offline" + string(rune('A'+i))
		source[testDivision] = append(source[testDivision], offline)
	}
	online := map[string]bool{picker.Name: true, peer.Name: true}
	asked := 0
	rt.RewardActorPresent = func(division, name string) bool {
		asked++
		return online[name]
	}
	// Session order is the hub's map order; the roster must not follow it.
	rt.PresentNames = func(string) []string { return []string{peer.Name, picker.Name, "NoSuchCharacter"} }
	roster := rt.monsterRewardRoster(testDivision, picker, rt.Now().UnixMilli())
	if len(roster.characters) != 2 || roster.characters[0].ID > roster.characters[1].ID {
		t.Fatalf("roster = %v, want the two online characters in ID order", characterNames(roster.characters))
	}
	if asked != 2 {
		t.Fatalf("presence asked about %d characters, want only the 2 bound ones", asked)
	}
	rt.PresentNames = nil
	asked = 0
	stored := rt.monsterRewardRoster(testDivision, picker, rt.Now().UnixMilli())
	if len(stored.characters) != 2 || stored.characters[0] != roster.characters[0] || stored.characters[1] != roster.characters[1] {
		t.Fatalf("stored-roster walk = %v, want the same set and order as the bound walk", characterNames(stored.characters))
	}
	if asked < 22 {
		t.Fatalf("the stored-roster fallback asked about %d characters, want every stored one", asked)
	}
}

/*
================
characterNames
================
*/
func characterNames(characters []*enterworld.Character) []string {
	names := make([]string, 0, len(characters))
	for _, c := range characters {
		names = append(names, c.Name)
	}
	return names
}
