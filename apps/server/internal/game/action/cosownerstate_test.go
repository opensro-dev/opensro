/*
===========================================================================

cosownerstate_test.go - other players see whose transport they may attack

The original client judges a transport by the transport's own row: its
owner's job and PvP state (client 858FC0). Without them a thief's plain click on a
trader's transport did nothing, and only Alt reached the server.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
peerRow

The one companion row other players receive for c.
================
*/
func peerRow(t *testing.T, rt *Runtime, c *enterworld.Character) wire.CosSpawnBand2 {
	t.Helper()
	peers := rt.CompanionPresentations(testDivision, c.Name)
	if len(peers) != 1 {
		t.Fatalf("%d companion rows, want 1", len(peers))
	}
	return peers[0].Row
}

/*
================
TestTransportRowCarriesItsOwnersJobAndPvpState

A trader's transport names the trader job, and follows its owner into and
out of the grey state, which no store revision announces.
================
*/
func TestTransportRowCarriesItsOwnersJobAndPvpState(t *testing.T) {
	c, refs := persistentSummonFixture()
	dressTrader(c)
	rt, _ := newTestRuntime(c, refs.staticItemSource)
	summonTestTransport(rt, c)
	rt.BindPetSession(testDivision, c, 101)
	if row := peerRow(t, rt, c); row.HoldType != domain.JobTrader || row.PvpState != 0 {
		t.Fatalf("trader's transport: job %d PvP state %d, want %d and 0", row.HoldType, row.PvpState, domain.JobTrader)
	}
	c.Aggressions = map[uint32]uint32{7: playerAggressionTicks}
	if row := peerRow(t, rt, c); row.PvpState != 1 {
		t.Fatalf("a grey owner's transport has PvP state %d, want 1", row.PvpState)
	}
	c.Aggressions = nil
	if row := peerRow(t, rt, c); row.PvpState != 0 {
		t.Fatalf("PvP state %d after the owner's grey state ended, want 0", row.PvpState)
	}
}

/*
================
TestCompanionOwnerStateByBand

The original server writes the job for a transport, an attack pet and a
pickup pet, and the PvP state for the first two alone.
================
*/
func TestCompanionOwnerStateByBand(t *testing.T) {
	trader := &enterworld.Character{Aggressions: map[uint32]uint32{7: playerAggressionTicks}}
	dressTrader(trader)
	for _, row := range []struct {
		name     string
		band     uint8
		owner    *enterworld.Character
		job, pvp uint8
	}{
		{"horse", 1, trader, 0, 0},
		{"transport", domain.TransportBand, trader, domain.JobTrader, 1},
		{"attack pet", attackPetBand, trader, domain.JobTrader, 1},
		{"pickup pet", domain.PickupPetBand, trader, domain.JobTrader, 0},
		{"transport without a suit", domain.TransportBand, &enterworld.Character{}, enterworld.NoJobClass, 0},
	} {
		if job, pvp := companionOwnerState(row.band, row.owner); job != row.job || pvp != row.pvp {
			t.Errorf("%s: job %d PvP state %d, want %d and %d", row.name, job, pvp, row.job, row.pvp)
		}
	}
}
