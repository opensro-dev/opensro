/*
===========================================================================

fireworks_test.go - where a firework show may start

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestFireworkSpot
================
*/
func TestFireworkSpot(t *testing.T) {
	rt, clock, character, _ := newCombatTestRuntimeMonsterTuned(t, 5000, 1, 0, nil)
	instance := domain.DefaultWorldInstance
	character.World.PackedInstance = &instance
	place := func(at simulation.Spawn) string {
		rt.Worlds.Update(simulation.WorldKey(testDivision, character.Name),
			func() simulation.WorldState { return simulation.SeedWorldState(character) },
			func(state *simulation.WorldState) { state.Spawn = at })
		_, refused := rt.FireworkSpot(testDivision, character, clock.NowMs())
		return refused
	}
	town := simulation.Spawn{RegionID: 25000, X: 960, Y: 12, Z: 1180}
	if refused := place(town); refused != "" {
		t.Fatalf("refused in town: %q", refused)
	}
	if at, _ := rt.FireworkSpot(testDivision, character, clock.NowMs()); at.RegionID != town.RegionID || at.X != town.X || at.Z != town.Z {
		t.Fatalf("the show stands at %+v, not where the player stands", at)
	}
	if place(simulation.Spawn{RegionID: world.DungeonRegionID(1), X: 10, Z: 10}) != fireworkPlaceLine {
		t.Fatal("a show started in a cave")
	}
	instance++
	if place(town) != fireworkPlaceLine {
		t.Fatal("a show started inside an instance")
	}
	instance--
	dead := int64(0)
	character.CurrentHP = &dead
	if place(town) != fireworkDeadLine {
		t.Fatal("a dead player started a show")
	}
}
