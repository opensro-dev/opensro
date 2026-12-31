/*
===========================================================================

monster_archive_bench_test.go - the sleep path's interned handles

A sleeping monster keeps its reference and nest rows interned. The hot
row already holds the interned handles, so freezing hands them over
instead of hashing both rows and looking them up in the intern table
again (#4587).

===========================================================================
*/
package simulation

import (
	"testing"
	"unique"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
archiveBenchActor

One resident monster with a nest row shaped like a real one: a world
code and all eight conditional-skill slots filled, so the row is more
than a few scalars to hash.
================
*/
func archiveBenchActor() monster.Instance {
	nest := lifecycleNest(151.123456789)
	nest.WorldCode = "field_01"
	for i := range nest.ConditionalSkills {
		nest.ConditionalSkills[i] = monster.ConditionalSkill{
			TacticsID: uint32(200 + i), SkillID: uint32(101 + i),
			Codename: "SKILL_CONDITIONAL", ConditionType: 1, Minimum: 10, Maximum: 90,
		}
	}
	return monster.Instance{
		Gid:   42,
		Ref:   monster.MonsterRef{RefObjID: 123, Name: "preserved monster", MaxHP: 99, BodyRadius: 8},
		Nest:  nest,
		Spawn: monster.SpawnPoint{RegionID: lifecycleRegion, X: 10, Z: 20},
	}
}

/*
================
TestMonsterArchiveKeepsTheResidentHandles

The cold record carries the resident row's own handles: same interned
reference and nest as the hot row, not a second interning of the same
values.
================
*/
func TestMonsterArchiveKeepsTheResidentHandles(t *testing.T) {
	owner := NewMonsterState(monster.Template{})
	if err := owner.EnableDormantStorage(); err != nil {
		t.Fatal(err)
	}
	s := newMonsterStorage(nil)
	s.archive = owner.archive
	actor := archiveBenchActor()
	s.set(actor.Gid, actor)
	hot, ok := s.hotRow(actor.Gid)
	if !ok {
		t.Fatal("the actor is not resident")
	}
	s.freeze(actor.Gid)
	cold, ok := s.cold[actor.Gid]
	if !ok {
		t.Fatal("the actor did not sleep")
	}
	if cold.ref != hot.ref || cold.nest != hot.nest {
		t.Fatal("the cold record interned the rows again instead of keeping the resident handles")
	}
	if got, ok := s.lookup(actor.Gid); !ok || got != actor {
		t.Fatal("the archived actor differs from the resident one")
	}
}

/*
================
BenchmarkMonsterArchivePut

The sleep path's cold build: one resident row put to sleep, its rows
already interned.
================
*/
func BenchmarkMonsterArchivePut(b *testing.B) {
	owner := NewMonsterState(monster.Template{})
	if err := owner.EnableDormantStorage(); err != nil {
		b.Fatal(err)
	}
	archive := owner.archive
	actor := archiveBenchActor()
	ref, nest := unique.Make(actor.Ref), unique.Make(actor.Nest)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, ok := archive.put(actor, ref, nest); !ok {
			b.Fatal("put refused the row")
		}
	}
}
