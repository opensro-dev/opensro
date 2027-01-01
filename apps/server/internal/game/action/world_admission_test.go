/*
===========================================================================

world_admission_test.go - population lifetime admission tests

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestPopulationAdmissionRequiresAllocatedLifetime
================
*/
func TestPopulationAdmissionRequiresAllocatedLifetime(t *testing.T) {
	rt, c := newActiveEffectTestRuntime(t, staticSkillSource{})
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	packed := uint32(instance.Pack(10, 1))
	c.World = &enterworld.CharacterWorld{PackedInstance: &packed}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	if _, exists := rt.Monsters.PopulationLease(testDivision, instance.ID(packed)); exists {
		t.Fatal("persisted ID manufactured an allocation")
	}
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		t.Fatal("closed-layer admission did not return to rebirth")
	}
	rt.ForgetCharacterSession(testDivision, c.Name, 1)
	c.World.PackedInstance = &packed
	lease, status := rt.Monsters.AllocatePopulation(testDivision, instance.ID(packed))
	if status != instance.Success {
		t.Fatal(status)
	}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 2); err != nil {
		t.Fatal(err)
	}
	rt.ForgetCharacterSession(testDivision, c.Name, 1)
	if got, ok := rt.CharacterPopulationLease(testDivision, c.Name, 2); !ok || got != lease {
		t.Fatal("old socket retired replacement membership")
	}
	if !rt.Monsters.ReleasePopulation(testDivision, lease) {
		t.Fatal("release")
	}
	replacement, status := rt.Monsters.AllocatePopulation(testDivision, instance.ID(packed))
	if status != instance.Success || replacement == lease {
		t.Fatal("replacement")
	}
	if _, ok := rt.CharacterPopulationLease(testDivision, c.Name, 2); ok {
		t.Fatal("retired membership adopted replacement world")
	}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 3); err != nil {
		t.Fatal(err)
	}
	if got, ok := rt.CharacterPopulationLease(testDivision, c.Name, 3); !ok || got == replacement || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		t.Fatalf("the stale actor entered %+v, want its return point", got)
	}
}

/*
================
TestFailedReplacementHandsTheCharacterBack

#4780: a second session admitted the character (a second tab, a reload
racing the first) and closed before it went live, so it never evicted the
first. Its close tore the character down under the live session, which
then stayed in the world with no population lease: the tick dropped it
from every scope leg, so no NPC or peer reached it until a refresh. A
replacement that retires while the session it displaced still lives hands
the character back; once the displaced session closes first (a refresh,
an eviction), the replacement owns the character outright.
================
*/
func TestFailedReplacementHandsTheCharacterBack(t *testing.T) {
	rt, c := newActiveEffectTestRuntime(t, staticSkillSource{})
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1700); err != nil {
		t.Fatal(err)
	}
	lease, ok := rt.CharacterPopulationLease(testDivision, c.Name, 1700)
	if !ok {
		t.Fatal("first session has no lease")
	}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1737); err != nil {
		t.Fatal(err)
	}
	rt.ForgetCharacterSession(testDivision, c.Name, 1737)
	if got, ok := rt.CharacterPopulationLease(testDivision, c.Name, 1700); !ok || got != lease {
		t.Fatal("a replacement that never went live orphaned the live session")
	}
	// The normal order still holds: the displaced session closes first,
	// and its close leaves the replacement's membership alone.
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1800); err != nil {
		t.Fatal(err)
	}
	rt.ForgetCharacterSession(testDivision, c.Name, 1700)
	if got, ok := rt.CharacterPopulationLease(testDivision, c.Name, 1800); !ok || got != lease {
		t.Fatal("the displaced session's close retired the replacement")
	}
	rt.ForgetCharacterSession(testDivision, c.Name, 1800)
	if _, ok := rt.CharacterPopulationLease(testDivision, c.Name, 1800); ok {
		t.Fatal("the last session's close left a membership behind")
	}
}

/*
================
TestStackedReplacementsKeepTheLiveSession

Three overlapping attaches (a double refresh, a second tab plus a refresh):
1700 is live, 1737 and 1800 attach before anything settles. Whichever
replacement retires first, and in either order, the character comes back to
1700 while its socket is open, never torn down under it.
================
*/
func TestStackedReplacementsKeepTheLiveSession(t *testing.T) {
	orders := map[string][]uint64{"newest first": {1800, 1737}, "middle first": {1737, 1800}}
	for name, closes := range orders {
		t.Run(name, func(t *testing.T) {
			rt, c := newActiveEffectTestRuntime(t, staticSkillSource{})
			rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
			for _, session := range []uint64{1700, 1737, 1800} {
				if err := rt.AdmitCharacterSession(testDivision, c.Name, session); err != nil {
					t.Fatal(err)
				}
			}
			lease, _ := rt.CharacterPopulationLease(testDivision, c.Name, 1800)
			for _, session := range closes {
				rt.ForgetCharacterSession(testDivision, c.Name, session)
			}
			if got, ok := rt.CharacterPopulationLease(testDivision, c.Name, 1700); !ok || got != lease {
				t.Fatal("a stacked replacement erased the live session")
			}
		})
	}
}
