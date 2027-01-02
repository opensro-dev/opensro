package simulation

import "testing"

func TestQuaySpotRespectsCrowds(t *testing.T) {
	poses := make(map[uint32]Spawn)
	// Fill the short quay. No fallback onto water or an occupied spot.
	for i := uint32(0); i < 100; i++ {
		p, ok := FreeQuaySpot(0, poses)
		if !ok {
			break
		}
		x, z := InnLocal(p)
		if !Quay(x, z) || p.Y != 78 {
			t.Fatal("outside dock", p)
		}
		for _, q := range poses {
			if WorldDistance2D(p, q) < 20 {
				t.Fatal("overlap", p, q)
			}
		}
		poses[i] = p
	}
	if len(poses) < 29 {
		t.Fatal("no room for a full crew")
	}
	if _, ok := FreeQuaySpot(0, poses); ok {
		t.Fatal("full quay accepted another player")
	}
	first := poses[0]
	delete(poses, 0)
	if p, ok := FreeQuaySpot(0, poses); !ok || p != first {
		t.Fatal("vacated spot not reused")
	}
}
