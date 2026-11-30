/*
===========================================================================

wiring_protocol_test.go - the oldest protocol a shard's browser routes serve

With SRO_BATTLE_ARENA on (port-only, #3910) a shard serves only from the
arena's protocol, because selecting the arena manager in town sends the
longer grant an older tab cannot read; off, it serves every protocol
the release serves.

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/releaseprotocol"
)

/*
================
TestTheArenaSwitchRaisesTheShardsOldestProtocol
================
*/
func TestTheArenaSwitchRaisesTheShardsOldestProtocol(t *testing.T) {
	t.Setenv(battlearena.Env, "off")
	if got := shardOldestProtocol(); got != releaseprotocol.Oldest {
		t.Fatalf("arena off: oldest protocol = %d, want %d", got, releaseprotocol.Oldest)
	}
	t.Setenv(battlearena.Env, "on")
	if got := shardOldestProtocol(); got != releaseprotocol.ArenaProtocol {
		t.Fatalf("arena on: oldest protocol = %d, want %d", got, releaseprotocol.ArenaProtocol)
	}
}
