/*
===========================================================================

monster_codename_test.go - lookup safety and cost on the kill path

===========================================================================
*/
package simulation

import (
	"strconv"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

const (
	lookupFixtureSize = 10000
	pillarCode        = "MOB_PILLAR"
	ambiguousCode     = "MOB_DUPLICATE"
)

/*
================
TestMonsterCodename

Nestless references are valid. Missing or ambiguous codes may never select
a spawn, even when three rows name the same monster.
================
*/
func TestMonsterCodename(t *testing.T) {
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: pillarCode, Name: "Pillar"},
		2: {RefObjID: 2, Codename: ambiguousCode},
		3: {RefObjID: 3, Codename: ambiguousCode},
		4: {RefObjID: 4, Codename: ambiguousCode},
	}
	state := NewMonsterState(monster.Template{Refs: refs})
	got, ok := state.ReferenceByCodename(pillarCode)
	if !ok || got.RefObjID != 1 || got.Name != "Pillar" {
		t.Fatalf("unique reference = %v, %v", got, ok)
	}
	for _, code := range []string{ambiguousCode, "MOB_MISSING", "mob_pillar"} {
		if got, ok := state.ReferenceByCodename(code); ok || got.RefObjID != 0 {
			t.Errorf("%q resolved to %v, %v", code, got, ok)
		}
	}
}

/*
================
BenchmarkMonsterCodename

Measure the recurring lookup separately from loading the template.
================
*/
func BenchmarkMonsterCodename(b *testing.B) {
	refs := make(map[uint32]monster.MonsterRef, lookupFixtureSize)
	for i := 1; i <= lookupFixtureSize; i++ {
		refs[uint32(i)] = monster.MonsterRef{RefObjID: uint32(i), Codename: strconv.Itoa(i)}
	}
	code := strconv.Itoa(lookupFixtureSize)
	state := NewMonsterState(monster.Template{Refs: refs})
	for b.Loop() {
		if _, found := state.ReferenceByCodename(code); !found {
			b.Fatal("missing reference")
		}
	}
}
