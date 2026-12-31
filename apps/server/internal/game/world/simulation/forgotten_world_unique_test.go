/*
===========================================================================

forgotten_world_unique_test.go - a Forgotten World boss is not a field unique

#5632: the v1.188 world-group config switches every Forgotten World band
world to take the shard's unique notices over, so the shard never hears
of a band boss's spawn or death. The port-only tracker listed the
grade-3 band bosses beside the field uniques, and their kills reached
the community kill record and leaderboard. A field unique and a band
boss of the same grade stand side by side here; only the field unique
is listed and recorded.

===========================================================================
*/

package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	fwFieldUniqueRef    = 1
	fwBandBossRef       = 2
	fwFieldUniqueRegion = 0x62aa
	fwBandBossRegion    = 0x62ab
	// MonsterType 3: the grade the shard announces (monster.RarityAnnounces).
	fwAnnouncedGrade = 3
	fwRespawnSec     = 10
)

/*
================
fwUniqueRef

A grade-3 unique reference.
================
*/
func fwUniqueRef(id uint32, codename string) monster.MonsterRef {
	return monster.MonsterRef{TidWord: 0x00C6, RefObjID: id, Codename: codename, MaxHP: 100,
		MonsterType: fwAnnouncedGrade, ScaleDenom: 100}
}

/*
================
fwUniqueNest

One unique nest standing in world.
================
*/
func fwUniqueNest(ref uint32, region uint16, world string) monster.NestRow {
	return monster.NestRow{SpawnPoint: monster.SpawnPoint{RefObjID: ref, RegionID: region}, WorldCode: world,
		PolicyPinned: true, MaxCount: 1, Respawn: true,
		RespawnDelayMinSec: fwRespawnSec, RespawnDelayMaxSec: fwRespawnSec}
}

/*
================
fwKill

Kills the unique standing alone in region of population and reports
whether RecordUniqueKiller recorded it.
================
*/
func fwKill(t *testing.T, s *MonsterState, population *divisionMonsterState, region uint16) bool {
	t.Helper()
	gids := population.byRegion[region]
	if len(gids) != 1 {
		t.Fatalf("%d monsters stand in region %#x, want 1", len(gids), region)
	}
	unique := population.instances.get(gids[0])
	if !unique.Announces() {
		t.Fatalf("%s is not an announced grade (rarity %d)", unique.Ref.Codename, unique.Rarity())
	}
	if hit, ok := s.ApplyDamage("d", unique.Gid, unique.CurrentHP); !ok || !hit.Fatal {
		t.Fatalf("%s could not be killed", unique.Ref.Codename)
	}
	_, recorded := s.RecordUniqueKiller("d", unique.Gid, "tester", "tester")
	return recorded
}

/*
================
TestForgottenWorldBossIsNotAFieldUnique

The band boss, grade 3 like the field unique, is neither listed by the
tracker nor recorded when it dies inside its band layer; the field unique
is both.
================
*/
func TestForgottenWorldBossIsNotAFieldUnique(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	band := instance.TempleDefinitions()[0]
	refs := map[uint32]monster.MonsterRef{
		fwFieldUniqueRef: fwUniqueRef(fwFieldUniqueRef, "MOB_TEST_FIELD_UNIQUE"),
		fwBandBossRef:    fwUniqueRef(fwBandBossRef, "MOB_TEST_BAND_BOSS"),
	}
	nests := []monster.NestRow{
		fwUniqueNest(fwFieldUniqueRef, fwFieldUniqueRegion, "INS_DEFAULT"),
		fwUniqueNest(fwBandBossRef, fwBandBossRegion, band.CodeName),
	}
	now := time.Unix(100, 0)
	s := NewMonsterState(monster.TemplateFromParts(refs, nests))
	s.SetTimeSource(func() time.Time { return now })
	s.StartDivision("d")
	lease, opened := s.OpenInstanceLayer("d", band.ID)
	if !opened {
		t.Fatalf("band world %s did not open a layer", band.CodeName)
	}
	s.AdvancePopulation(s.CurrentTimeMillis())

	listed := map[uint32]bool{}
	for _, entry := range s.UniqueStates("d") {
		listed[entry.RefObjID] = true
	}
	if !listed[fwFieldUniqueRef] {
		t.Fatal("the tracker dropped the field unique")
	}
	if listed[fwBandBossRef] {
		t.Fatalf("the tracker lists the %s boss as a field unique", band.CodeName)
	}

	layer := s.worldPopulations[populationKey{"d", lease}]
	if layer == nil {
		t.Fatal("the band layer has no population")
	}
	if fwKill(t, s, layer, fwBandBossRegion) {
		t.Fatalf("the %s boss's kill was recorded", band.CodeName)
	}
	if !fwKill(t, s, s.divs["d"], fwFieldUniqueRegion) {
		t.Fatal("the field unique's kill was not recorded")
	}
}
