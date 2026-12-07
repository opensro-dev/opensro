/*
===========================================================================

fortress_structures_test.go - the structure roster keeps the level-0 bases

===========================================================================
*/
package main

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestFortressStructureRosterKeepsTheLevelZeroBases

A headquarters site's base has no hit points and still stands on every
unbuilt site, so the bake needs its model; a non-structure stays out.
================
*/
func TestFortressStructureRosterKeepsTheLevelZeroBases(t *testing.T) {
	template := monster.Template{Refs: map[uint32]monster.MonsterRef{
		19559: {RefObjID: 19559, Codename: "STRUCTURE_HEADQUARTERS_01", MaxHP: 400000, Structure: true},
		19558: {RefObjID: 19558, Codename: "STRUCTURE_HEADQUARTERS_00", Structure: true},
		1907:  {RefObjID: 1907, Codename: "MOB_CH_MANGNYANG", MaxHP: 300},
	}}
	want := []monsterRosterRef{
		{RefObjID: 19558, Codename: "STRUCTURE_HEADQUARTERS_00"},
		{RefObjID: 19559, Codename: "STRUCTURE_HEADQUARTERS_01"},
	}
	if got := fortressStructureRoster(template); !reflect.DeepEqual(got, want) {
		t.Fatalf("roster %+v, want %+v", got, want)
	}
}
