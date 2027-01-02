package simulation

import (
	"bytes"
	"math"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

func TestTavernLateArrivalSeesSeatedPeers(t *testing.T) {
	peer := &SessionSnapshot{CharacterID: 14, Appearance: &PeerAppearance{Name: "Diner", RefObjID: 1}}
	expected := wire.ObjectStateRefresh{Gid: PlayerObjectID(peer.CharacterID), StateType: wire.StateChannelMove, Value: wire.MoveStateSit}
	for i := 0; i < 8; i++ {
		x, z := []float64{-10.82, .82}[i%2], 9.25+3.5*float64(i/2)
		pos := NormalizeSpawnFrame(Spawn{RegionID: 0x609c, X: 140 + 5*(x-z)/math.Sqrt2, Z: 30 + 5*(x+z)/math.Sqrt2, Y: 230})
		peer.World = DefaultWorldState(pos)
		if len(peerSpawnFrames(peer, pos, 0)) != 1 {
			t.Fatal("standing arrival seated")
		}
		peer.World.Sitting = true
		frames := peerSpawnFrames(peer, pos, 0)
		if len(frames) != 2 || frames[1].Opcode != wire.OpObjectStateRefresh || !bytes.Equal(frames[1].Payload, expected.Encode()) {
			t.Fatalf("missing seated posture for diner %d", i)
		}
	}
	if len(peerSpawnFrames(peer, Spawn{}, 0)) != 2 {
		t.Fatal("upstream seated posture missing outside tavern")
	}
}
