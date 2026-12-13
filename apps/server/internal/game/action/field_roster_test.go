/*
===========================================================================
field_roster_test.go - compare public buff fields with the whole roster
===========================================================================
*/
package action

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/skillobject"
)

/*
================
publicFieldCrowd
================
*/
func publicFieldCrowd(tb testing.TB, count, online int) (*Runtime, *enterworld.Character, skillobject.Object, int64) {
	rt, owner, others, now := broadPhaseRuntime(tb, count, 6)
	others[2].RuntimeOnly = true
	names := []string{owner.Name, others[0].Name, others[0].Name, "gone"}
	for _, c := range others[4:online] {
		names = append(names, c.Name)
	}
	present := map[string]bool{}
	for _, name := range names {
		present[name] = true
	}
	rt.PresentNames = func(string) []string { return names }
	rt.RewardActorPresent = func(_, name string) bool { return present[name] }
	obj := skillobject.Object{Division: testDivision, OwnerGID: enterworld.ObjectIDForCharacter(owner),
		Program: skillobject.Program{Radius: 80, Select: enterworld.SelectCharacter | enterworld.SelectCaster},
		Spawn:   wire.SkillObjectSpawn{Region: pvpRegion, X: 960, Y: 20, Z: 458}}
	return rt, owner, obj, now
}

/*
================
TestPublicFieldRoster
================
*/
func TestPublicFieldRoster(t *testing.T) {
	rt, owner, obj, now := publicFieldCrowd(t, 60, 10)
	got := rt.fieldCandidates(obj, owner, now)
	rt.PresentNames = nil
	want := rt.fieldCandidates(obj, owner, now)
	if !slices.Equal(got, want) || len(got) < 2 {
		t.Fatalf("public field recipients changed: got %d, want %d", len(got), len(want))
	}
	if !slices.ContainsFunc(got, func(c *enterworld.Character) bool { return c.RuntimeOnly }) {
		t.Fatal("omitted sessionless actor")
	}
}

/*
================
BenchmarkPublicFieldRoster
================
*/
func BenchmarkPublicFieldRoster(b *testing.B) {
	rt, owner, obj, now := publicFieldCrowd(b, 1200, 170)
	for _, mode := range []string{"online", "full"} {
		if mode == "full" {
			rt.PresentNames = nil
		}
		b.Run(mode, func(b *testing.B) {
			for b.Loop() {
				rt.fieldCandidates(obj, owner, now)
			}
		})
	}
}
