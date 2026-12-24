/*
===========================================================================

tombsummons_test.go - a tree that summons the tomb's kinds starts with the
tomb off

===========================================================================
*/
package enterworld

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"

	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// The tomb overlay's identities: MOB_TQ_SNAKEWOMAN_CLON2 and its first
	// default skill.
	tombChildRef   = 14809
	tombChildSkill = 10610
	// An ordinary summoned kind and the synthetic summoner.
	fieldChildRef  = 1953
	summonerRef    = 51748
	summonerSkill  = 36476
	summonerRegion = 23687
	// The authored ssou block: its tag, then nine tuples of four words.
	summonTailWords = 1 + 9*4
	// The health column the summon block reads, in percent.
	summonHPColumn = 66
	skillTextMode  = 0o644
)

/*
================
summonTree

A one-skill textdata tree whose skill summons the reference.
================
*/
func summonTree(t *testing.T, child uint32) string {
	t.Helper()
	dir := t.TempDir()
	cells := map[int]string{1: strconv.Itoa(summonerSkill), 2: "1", 3: "MSKILL_TEST_SUMMON", 7: "1", 9: "0", summonHPColumn: "100"}
	for word := range summonTailWords {
		cells[skilldataColEncodedTail+word] = "0"
	}
	cells[skilldataColEncodedTail] = "1936945013"
	cells[skilldataColEncodedTail+1] = strconv.FormatUint(uint64(child), 10)
	cells[skilldataColEncodedTail+3], cells[skilldataColEncodedTail+4] = "1", "1"
	for name, text := range map[string]string{"skilldata.txt": "shard_a.txt\n", "shard_a.txt": syntheticSkillRow(cells) + "\n"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), skillTextMode); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

/*
================
summonerTemplate

A field with one nest and the Rigid Black Snake, which no nest places.
================
*/
func summonerTemplate() monster.Template {
	return monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		fieldChildRef: {RefObjID: fieldChildRef, Codename: "MOB_TEST_FIELD"},
		summonerRef:   {RefObjID: summonerRef, Codename: "MOB_TQ_BLACKSNAKE_L2", DefaultSkillIDs: [10]uint32{summonerSkill}},
	}, []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: fieldChildRef, RegionID: summonerRegion}}})
}

/*
================
TestTombKindSummonerStartsWithTheTombOff

With the tomb and the arena off, a tree whose summoner calls a tomb kind
gets the kind, its skills and no nest; a tree that calls none stays as it is.
================
*/
func TestTombKindSummonerStartsWithTheTombOff(t *testing.T) {
	t.Setenv(monster.EnvQinShiTomb, "off")
	t.Setenv(sookarena.Env, "off")
	for _, tc := range []struct {
		name  string
		child uint32
		tomb  bool
	}{
		{"tomb kind", tombChildRef, true},
		{"field kind", fieldChildRef, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := summonTree(t, tc.child)
			skills, seed := NewTextdataSkills(dir), summonerTemplate()
			got, err := withTombPopulation(seed, skills, dir)
			if err != nil {
				t.Fatal(err)
			}
			if _, ok := got.Refs[tombChildRef]; ok != tc.tomb {
				t.Fatalf("tomb references present %v, want %v", ok, tc.tomb)
			}
			if _, ok := skills.SkillByID(tombChildSkill); ok != tc.tomb {
				t.Fatalf("tomb skills present %v, want %v", ok, tc.tomb)
			}
			if len(got.Nests) != len(seed.Nests) {
				t.Fatalf("%d nests, want %d: the tomb opened", len(got.Nests), len(seed.Nests))
			}
			resolved, err := WithMonsterSummonReferences(got, skills)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Contains(resolved.SummonRefs, tc.child) || !slices.Contains(resolved.SummonRefs, summonerRef) {
				t.Fatalf("summon references %v miss %d or %d", resolved.SummonRefs, tc.child, summonerRef)
			}
		})
	}
}

/*
================
TestSummonClosureResolvesInEveryTombPosture

The bootstrap's own steps on whatever tree the run holds.
================
*/
func TestSummonClosureResolvesInEveryTombPosture(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	for _, posture := range []struct{ tomb, arena string }{{"off", "off"}, {"off", "on"}, {"on", "off"}} {
		t.Run("tomb "+posture.tomb+" arena "+posture.arena, func(t *testing.T) {
			t.Setenv(monster.EnvQinShiTomb, posture.tomb)
			t.Setenv(sookarena.Env, posture.arena)
			skills := NewTextdataSkills(dir)
			template, err := withTombPopulation(monster.LoadTemplate(dir), skills, dir)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := WithMonsterSummonReferences(template, skills); err != nil {
				t.Fatal(err)
			}
		})
	}
}
