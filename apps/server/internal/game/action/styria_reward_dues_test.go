/*
===========================================================================

styria_reward_dues_test.go - who a Styria verdict pays

===========================================================================
*/
package action

import (
	"slices"
	"testing"
)

/*
================
TestStyriaRewardDuesPayFallenContributorsTheirItems

With the earned rewards on, the standing are owed the whole reward, a
contributor who fell the items only, one who fell without contributing
nothing; off, only the standing.
================
*/
func TestStyriaRewardDuesPayFallenContributorsTheirItems(t *testing.T) {
	match := &styriaMatch{participants: map[int64]*styriaParticipant{}}
	for id, entered := range map[int64]bool{1: true, 2: false, 3: false} {
		match.order = append(match.order, id)
		match.participants[id] = &styriaParticipant{registrant: StyriaRegistrant{CharacterID: id, Name: string(rune('A' + id))}, entered: entered}
	}
	slices.Sort(match.order)
	match.honor.creditLocked(2)
	got := match.styriaRewardDuesLocked(true)
	want := []styriaDue{{name: "B"}, {name: "C", fought: true, itemsOnly: true}}
	if !slices.Equal(got, want) {
		t.Fatalf("dues %+v, want %+v", got, want)
	}
	// Off, the native rule: only the standing are paid.
	if got := match.styriaRewardDuesLocked(false); !slices.Equal(got, want[:1]) {
		t.Fatalf("native dues %+v, want %+v", got, want[:1])
	}
}
