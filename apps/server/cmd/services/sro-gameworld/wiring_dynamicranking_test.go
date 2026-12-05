/*
===========================================================================

wiring_dynamicranking_test.go - SRO_DYNAMIC_RANKING off wires nothing; on answers

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/dynamicranking"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestWireDynamicRankingFollowsTheFlag

Off (the native default): no request sink is installed, so 0x7FDC is
ignored. On: the sink is installed over the shard's roster and kill
ledger (their composition is covered in game/dynamicranking; here
only the gate).
================
*/
func TestWireDynamicRankingFollowsTheFlag(t *testing.T) {
	game := &gameplayPlane{items: &action.Runtime{}, deps: &enterworld.Deps{}}

	t.Setenv(dynamicranking.EnvDynamicRanking, "off")
	wireDynamicRanking(game, nil)
	if game.items.DynamicRankingRequest != nil {
		t.Fatal("flag off installed the ranking answer")
	}

	t.Setenv(dynamicranking.EnvDynamicRanking, "on")
	wireDynamicRanking(game, nil)
	if game.items.DynamicRankingRequest == nil {
		t.Fatal("flag on did not install the ranking answer")
	}
}
