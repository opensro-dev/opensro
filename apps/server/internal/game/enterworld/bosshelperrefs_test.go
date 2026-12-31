/*
===========================================================================

bosshelperrefs_test.go - the helpers of three bosses are spawn references

===========================================================================
*/
package enterworld

import (
	"maps"
	"slices"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestBossHelpersAreSpawnReferences

A helper missing from the summon references would be created without a
client ever drawing it. The Undine calls nobody yet, so hers stay out.
================
*/
func TestBossHelpersAreSpawnReferences(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	refs, skills := monster.LoadMonsterRefs(dir), NewTextdataSkills(dir)
	maps.DeleteFunc(refs, func(_ uint32, ref monster.MonsterRef) bool { return !monster.IsTempleSpecies(ref.Codename) })
	template, err := WithMonsterSummonReferences(monster.TemplateFromParts(refs, nil), skills)
	if err != nil {
		t.Fatal(err)
	}
	callers := 0
	for id, ref := range refs {
		undine := strings.HasPrefix(ref.Codename, "MOB_GOD_GHOST_UNDINE_")
		if !monster.CallsHelpers(ref) && !undine {
			continue
		}
		if undine == slices.Contains(template.SummonRefs, id) {
			t.Errorf("%s: a summoner = %v", ref.Codename, !undine)
		}
		if undine {
			continue
		}
		callers++
		for _, helper := range summonedBy(ref, skills) {
			if !slices.Contains(template.SummonRefs, helper) {
				t.Errorf("%s calls %s, which is no spawn reference", ref.Codename, refs[helper].Codename)
			}
		}
	}
	if callers != 20 {
		t.Fatalf("%d bosses call helpers, want 20", callers)
	}
}

/*
================
summonedBy

The references a monster's own skills summon.
================
*/
func summonedBy(ref monster.MonsterRef, skills SkillDataSource) []uint32 {
	var out []uint32
	for _, id := range ref.DefaultSkillIDs {
		row, ok := skills.SkillByID(id)
		if !ok || !row.Summon.Present {
			continue
		}
		for _, entry := range row.Summon.Entries {
			if entry.RefObjID != 0 {
				out = append(out, entry.RefObjID)
			}
		}
	}
	return out
}
