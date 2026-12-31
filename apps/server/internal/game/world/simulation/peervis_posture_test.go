/*
===========================================================================

peervis_posture_test.go - a player met dead, seated or walking is shown so

===========================================================================
*/
package simulation

import (
	"bytes"
	"slices"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestPeerSpawnCarriesPosture

The spawn row has no life, seat or gait state, so each rides its own state
frame behind the row. A living, standing runner needs none. A walker's gait
comes before its seat, and a corpse sends its death alone.
================
*/
func TestPeerSpawnCarriesPosture(t *testing.T) {
	gid := PlayerObjectID(1)
	corpse := (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}).Encode()
	seated := (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelMove, Value: wire.MoveStateSit}).Encode()
	walking := (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelMove, Value: wire.MoveStateWalk}).Encode()
	for _, tc := range []struct {
		name                   string
		dead, sitting, walking bool
		want                   [][]byte
	}{
		{name: "standing"},
		{name: "corpse", dead: true, want: [][]byte{corpse}},
		{name: "seated", sitting: true, want: [][]byte{seated}},
		{name: "killed while seated", dead: true, sitting: true, want: [][]byte{corpse}},
		{name: "standing walker", walking: true, want: [][]byte{walking}},
		{name: "seated walker", sitting: true, walking: true, want: [][]byte{walking, seated}},
		{name: "killed walker", dead: true, walking: true, want: [][]byte{corpse}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			peer := peerSession("peer", "DIV_A", 1, "Peer")
			peer.Dead, peer.World.Sitting, peer.World.MovementMode = tc.dead, tc.sitting, RunMode
			if tc.walking {
				peer.World.MovementMode = WalkMode
			}
			var got [][]byte
			for _, frame := range peerSpawnFrames(&peer, peer.World.Spawn, 1000) {
				if frame.Opcode == wire.OpObjectStateRefresh {
					got = append(got, frame.Payload)
				}
			}
			if !slices.EqualFunc(got, tc.want, bytes.Equal) {
				t.Fatalf("state frames = %x, want %x", got, tc.want)
			}
		})
	}
}
