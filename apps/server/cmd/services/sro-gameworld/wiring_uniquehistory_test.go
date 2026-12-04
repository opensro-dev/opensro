/*
===========================================================================

wiring_uniquehistory_test.go - SRO_UNIQUE_HISTORY off wires nothing; on answers

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/uniquehistory"
)

/*
================
TestWireUniqueHistoryFollowsTheFlag

Off (the native default): no request sink is installed, so 0x7FDA is
ignored. On: the sink is installed over the shard's kill ledger (its
composition is covered in game/uniquehistory; here only the gate).
================
*/
func TestWireUniqueHistoryFollowsTheFlag(t *testing.T) {
	game := &gameplayPlane{items: &action.Runtime{}, deps: &enterworld.Deps{}}

	t.Setenv(uniquehistory.EnvUniqueHistory, "off")
	wireUniqueHistory(game, nil)
	if game.items.UniqueHistoryRequest != nil {
		t.Fatal("flag off installed the history answer")
	}

	t.Setenv(uniquehistory.EnvUniqueHistory, "on")
	wireUniqueHistory(game, nil)
	if game.items.UniqueHistoryRequest == nil {
		t.Fatal("flag on did not install the history answer")
	}
}
