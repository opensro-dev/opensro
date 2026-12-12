/*
===========================================================================

wiring_serveractor_peers_test.go - a server actor's peer frames have a source

===========================================================================
*/

package main

import (
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestServerActorPeerSource

A hired caravan actor (RuntimeOnly) is heard from its own object; any
other session-less name is heard by nobody.
================
*/
func TestServerActorPeerSource(t *testing.T) {
	authority, err := store.Open(t.TempDir(), store.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	level := int64(1)
	hired := &domain.Character{RuntimeOnly: true, ID: 900001, Name: "[AI]Hunter_Test", Level: &level, MaxLevel: &level}
	registry, ok := authority.Characters().(interface {
		RegisterRuntimeCharacters(string, []*domain.Character) error
	})
	if !ok {
		t.Fatal("character authority cannot register runtime actors")
	}
	if err := registry.RegisterRuntimeCharacters(wiringPublicationDivision, []*domain.Character{hired}); err != nil {
		t.Fatal(err)
	}
	deps := &enterworld.Deps{Characters: authority.Characters()}
	gid, ok := serverActorPeerSource(deps, wiringPublicationDivision, hired.Name)
	if !ok || gid != enterworld.ObjectIDForCharacter(hired) {
		t.Fatalf("hired actor source = %d, %v; want its object %d", gid, ok, enterworld.ObjectIDForCharacter(hired))
	}
	if _, ok := serverActorPeerSource(deps, wiringPublicationDivision, "NobodyOnline"); ok {
		t.Fatal("a name with no session and no actor was given an audience")
	}
}
