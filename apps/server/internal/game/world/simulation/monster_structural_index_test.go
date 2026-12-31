/*
===========================================================================

monster_structural_index_test.go - the structural gid list the siege lanes read

The storage keeps the population's fortress structures and siege flags in
ascending gid order: set adds a structural row once, remove drops it, and
structuralRows walks the list without sorting or allocating a gid copy.

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

func structuralIndexRow(gid uint32, structural bool) monster.Instance {
	ref := monster.MonsterRef{RefObjID: gid, MaxHP: 100, ScaleDenom: 100, Structure: structural}
	return monster.Instance{Gid: gid, Ref: ref, Nest: lifecycleNest(float64(gid)), CurrentHP: 100}
}

/*
================
TestStructuralIndexListsEveryStructuralRowOnceInGidOrder

Out-of-order sets with a repeat land once each in gid order; a plain
actor is not on the list; remove drops a structural row and leaves the
rest in order.
================
*/
func TestStructuralIndexListsEveryStructuralRowOnceInGidOrder(t *testing.T) {
	s := newMonsterStorage(nil)
	for _, gid := range []uint32{40, 7, 19, 7, 3} {
		s.set(gid, structuralIndexRow(gid, true))
	}
	s.set(100, structuralIndexRow(100, false))
	all := func(monster.MonsterRef) bool { return true }
	assertGids := func(want ...uint32) {
		t.Helper()
		rows := s.structuralRows(all)
		if len(rows) != len(want) {
			t.Fatalf("structural rows = %d (%v), want %v", len(rows), rows, want)
		}
		for i, gid := range want {
			if rows[i].Gid != gid {
				t.Fatalf("structural row %d = gid %d, want %d", i, rows[i].Gid, gid)
			}
		}
	}
	assertGids(3, 7, 19, 40)
	s.set(19, structuralIndexRow(19, true)) // re-set keeps one entry
	assertGids(3, 7, 19, 40)
	s.remove(7)
	assertGids(3, 19, 40)
	s.remove(100) // a plain actor was never on the list
	assertGids(3, 19, 40)
}

/*
================
BenchmarkStructuralRows

One siege-lane read over a population holding 128 structural actors
among plain ones.
================
*/
func BenchmarkStructuralRows(b *testing.B) {
	s := newMonsterStorage(nil)
	for i := uint32(1); i <= 128; i++ {
		s.set(i*3, structuralIndexRow(i*3, true))
		s.set(i*3+1, structuralIndexRow(i*3+1, false))
	}
	keep := func(monster.MonsterRef) bool { return true }
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if rows := s.structuralRows(keep); len(rows) != 128 {
			b.Fatal("structural row count moved")
		}
	}
}
