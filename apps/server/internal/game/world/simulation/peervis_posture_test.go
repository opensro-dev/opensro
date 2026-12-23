/*
===========================================================================

peervis_posture_test.go - a player met dead or seated is shown so

===========================================================================
*/
package simulation

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestPeerSpawnCarriesPosture

The spawn row has no life or seat state, so each rides its own state frame
behind the row. A living, standing player needs none.
================
*/
func TestPeerSpawnCarriesPosture(t *testing.T) {
	gid := PlayerObjectID(1)
	corpse := (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}).Encode()
	seated := (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelMove, Value: wire.MoveStateSit}).Encode()
	for _, tc := range []struct {
		name          string
		dead, sitting bool
		want          []byte
	}{
		{name: "standing"},
		{name: "corpse", dead: true, want: corpse},
		{name: "seated", sitting: true, want: seated},
		{name: "killed while seated", dead: true, sitting: true, want: corpse},
	} {
		t.Run(tc.name, func(t *testing.T) {
			peer := peerSession("peer", "DIV_A", 1, "Peer")
			peer.Dead, peer.World.Sitting = tc.dead, tc.sitting
			var got [][]byte
			for _, frame := range peerSpawnFrames(&peer, peer.World.Spawn, 1000) {
				if frame.Opcode == wire.OpObjectStateRefresh {
					got = append(got, frame.Payload)
				}
			}
			if tc.want == nil {
				if len(got) != 0 {
					t.Fatalf("state frames = %x, want none", got)
				}
				return
			}
			if len(got) != 1 || !bytes.Equal(got[0], tc.want) {
				t.Fatalf("state frames = %x, want %x", got, tc.want)
			}
		})
	}
}
