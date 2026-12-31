/*
===========================================================================
fleet_packet.go - reliable, change-only ship views, ordered by entity id.
===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/game/item/wire"
)

type fleetView struct {
	session string
	ships   []visibleBoat
}

// Ignore the private report timestamp. Repeated inputs at rest must not
// republish the same view. A replacement socket always needs a first view.
func (v fleetView) same(next fleetView) bool {
	if v.session != next.session || len(v.ships) != len(next.ships) {
		return false
	}
	for i, s := range v.ships {
		t := next.ships[i]
		if s.GID != t.GID || s.Name != t.Name || s.Pose != t.Pose || s.Board != t.Board || len(s.Crew) != len(t.Crew) {
			return false
		}
		for j, a := range s.Crew {
			b := t.Crew[j]
			if a.GID != b.GID || a.X != b.X || a.Z != b.Z || a.Facing != b.Facing || a.Walking != b.Walking {
				return false
			}
		}
	}
	return true
}

// fleet.ts reads the native little-endian fields. Deck offsets fit in
// signed shorts. Facing keeps the original eight-bit deck report angle.
func fleetPacket(rows []visibleBoat) []byte {
	w := wire.NewWriter(2 + len(rows)*48).U16(uint16(len(rows)))
	for _, s := range rows {
		p := s.Pose
		w.U32(s.GID).Str(s.Name).U16(p.RegionID).F32(float32(p.X)).F32(float32(p.Y)).F32(float32(p.Z)).U16(p.Angle)
		flags := uint16(len(s.Crew))
		if s.Board {
			flags |= 0x8000
		}
		w.U16(flags)
		for _, m := range s.Crew {
			pose := uint16(m.Facing*128/math.Pi+.5) & 255
			if m.Walking {
				pose |= 256
			}
			w.U32(m.GID).U16(uint16(m.X)).U16(uint16(m.Z)).U16(pose)
		}
	}
	return w.Payload()
}
