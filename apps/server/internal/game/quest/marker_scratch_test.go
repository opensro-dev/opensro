/*
===========================================================================
marker_scratch_test.go - one tick scratch shared by different viewers
===========================================================================
*/
package quest

import (
	"maps"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
markerScratchBook
================
*/
func markerScratchBook() (*Runtime, *enterworld.Character) {
	defs := &Definitions{}
	for i := range 120 {
		defs.ordered = append(defs.ordered, &Definition{RefID: uint32(i + 1), StartNpcCodename: "NPC", CountryByte: 3, Level: 90})
	}
	level := int64(90)
	return &Runtime{Defs: defs}, &enterworld.Character{Level: &level}
}

/*
================
TestMarkerScratchChangesViewer
================
*/
func TestMarkerScratchChangesViewer(t *testing.T) {
	rt, c := markerScratchBook()
	var scratch MarkerScratch
	want := MarkersByNpc(rt.MarkerStates(c))
	if len(want) != 1 {
		t.Fatal("expected competing markers")
	}
	for _, viewer := range []*enterworld.Character{c, nil, c, {DeletePending: true}, c} {
		got := scratch.Derive(rt, viewer)
		if !maps.Equal(got, MarkersByNpc(rt.MarkerStates(viewer))) {
			t.Fatal("scratch pulled another viewer's marker into this result")
		}
	}
}

/*
================
BenchmarkMarkerDerivation
================
*/
func BenchmarkMarkerDerivation(b *testing.B) {
	rt, c := markerScratchBook()
	b.Run("fresh", func(b *testing.B) {
		for b.Loop() {
			MarkersByNpc(rt.MarkerStates(c))
		}
	})
	b.Run("reuse", func(b *testing.B) {
		var scratch MarkerScratch
		for b.Loop() {
			scratch.Derive(rt, c)
		}
	})
}
