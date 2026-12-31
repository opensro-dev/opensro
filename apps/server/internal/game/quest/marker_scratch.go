/*
===========================================================================
marker_scratch.go - temporary quest marker tables for the serial tick
===========================================================================
*/
package quest

import "opensro.online/server/internal/game/enterworld"

// MarkerScratch belongs to one tick hook. No character pointers or
// publication rows are retained between calls.
type MarkerScratch struct {
	states map[uint32]NpcMarker
	best   map[string]uint32
	rows   map[uint32]NpcMarker
}

/*
================
MarkerScratch.Derive

Call under the character read door. The result is borrowed until the
next call. The session keeps only its separately encoded wire rows.
================
*/
func (s *MarkerScratch) Derive(rt *Runtime, c *enterworld.Character) map[uint32]NpcMarker {
	if s.states == nil {
		s.states = make(map[uint32]NpcMarker)
		s.best = make(map[string]uint32)
		s.rows = make(map[uint32]NpcMarker)
	}
	clear(s.states)
	clear(s.best)
	clear(s.rows)
	rt.markerStatesInto(c, s.states)
	selectNpcMarkers(s.states, s.best)
	return selectedMarkerRows(s.states, s.best, s.rows)
}
