/*
===========================================================================

wiring_enragedhunt_guide_test.go - the Enraged grounds the map guide tints

Port-only, custom (SRO_SERVER_MISSIONS, owner 2026-12-22, #6662). An
Enraged unique spawns only on a nest one of its monster's world map
guide tiles holds, as the Treasure Rush chests do, and its zone points
at that tile's middle: the client then always tints the ground, and no
custom circle is ever needed. Reads the compiled guide tiles only.

===========================================================================
*/

package main

import (
	"testing"

	"opensro.online/server/internal/game/world/guidearea"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// guideTestGround is a monster the guide places on four by four
	// region tiles; guideTestInside a region one of them holds (sector
	// 71 x 103), guideTestOutside one none does.
	guideTestGround  = "MOB_EU_KYKLOPES_CLON2"
	guideTestInside  = 103<<8 | 71
	guideTestOutside = 103<<8 | 90
	// guideTestUnlisted is a quest monster the guide has no entry for
	// (seen 2026-12-22: a West Guardian spawned on its nest and drew the
	// circle).
	guideTestUnlisted = "MOB_QT_01_ONG_CLON"
)

/*
================
TestEnragedGroundsKeepTheGuidesNests

A ground keeps only the nests a guide tile of its monster holds; a
monster the guide does not list, or left without such a nest, is no
ground.
================
*/
func TestEnragedGroundsKeepTheGuidesNests(t *testing.T) {
	inside := monster.NestRow{RegionID: guideTestInside}
	outside := monster.NestRow{RegionID: guideTestOutside}
	grounds := guideGrounds([]simulation.EnragedGround{
		{Codename: guideTestGround, Nests: []monster.NestRow{inside, outside}},
		{Codename: guideTestUnlisted, Nests: []monster.NestRow{inside}},
		{Codename: guideTestGround + "_GONE", Nests: []monster.NestRow{outside}},
	})
	if len(grounds) != 1 || grounds[0].Codename != guideTestGround || len(grounds[0].Nests) != 1 ||
		grounds[0].Nests[0] != inside {
		t.Fatalf("grounds = %+v, want %s with its one guide nest", grounds, guideTestGround)
	}
}

/*
================
TestEnragedGroundCentreIsItsGuideTilesMiddle

A point on a guide nest names its tile's middle, the same one the
Treasure Rush uses; a point no tile holds names none.
================
*/
func TestEnragedGroundCentreIsItsGuideTilesMiddle(t *testing.T) {
	var want uint16
	for _, tile := range guidearea.Tiles(guideTestGround) {
		if tile.Holds(guideTestInside) {
			want = tile.Centre()
		}
	}
	if want == 0 {
		t.Fatalf("no %s tile holds %#x: the compiled guide changed", guideTestGround, guideTestInside)
	}
	if got := groundCentre(guideTestGround, guideTestInside); got != want {
		t.Fatalf("centre = %#x, want %#x", got, want)
	}
	if got := groundCentre(guideTestGround, guideTestOutside); got != 0 {
		t.Fatalf("a point off the tiles named %#x", got)
	}
	if got := groundCentre(guideTestUnlisted, guideTestInside); got != 0 {
		t.Fatalf("an unlisted monster named %#x", got)
	}
}
