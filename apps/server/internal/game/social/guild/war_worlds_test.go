/*
===========================================================================

war_worlds_test.go - the production world answers behind a declaration

The declaration's world hooks (war.go) read TimedEventWorld and
BattleArenaWorld (war_worlds.go): a Sook run and the Styria Clash
world are the port's timed event worlds, and the instance catalog's
Battle Arena class is the arena answer. An ordinary field world and
an absent character answer neither.

===========================================================================
*/
package guild_test

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
inWorld

A character standing in one layer of a catalog definition.
================
*/
func inWorld(definition instance.DefinitionID) *enterworld.Character {
	packed := uint32(instance.Pack(definition, 1))
	return &enterworld.Character{World: &domain.CharacterWorld{PackedInstance: &packed}}
}

func TestTimedEventWorldAnswersThePortTimedEvents(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.StyriaDefinitions()); err != nil {
		t.Fatal(err)
	}
	sook := &enterworld.Character{SookArenaActive: true}
	if !guild.TimedEventWorld("", sook) {
		t.Fatal("a Sook survival run is a timed event world")
	}
	clash := inWorld(instance.DefinitionID(styria.WorldID))
	if !guild.TimedEventWorld("", clash) {
		t.Fatal("the Styria Clash world is a timed event world")
	}
	// The Styria world is Battle Arena class too: one master inside
	// hears the arena refusal, two hear the timed-event refusal first.
	if !guild.BattleArenaWorld("", clash) {
		t.Fatal("the Styria Clash world is Battle Arena class")
	}
}

func TestWorldAnswersRefuseNothingOrdinary(t *testing.T) {
	for _, c := range []*enterworld.Character{nil, {}, {World: &domain.CharacterWorld{}}} {
		if guild.TimedEventWorld("", c) {
			t.Fatalf("ordinary world answered timed event: %+v", c)
		}
		if guild.BattleArenaWorld("", c) {
			t.Fatalf("ordinary world answered battle arena: %+v", c)
		}
	}
}
