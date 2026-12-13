/*
===========================================================================

enraged_summons_data_test.go - the raised Enraged summons on the shipped data

Port-only, custom (SRO_SERVER_MISSIONS, F40.1). On the real characterdata
and skill tables: every native child an Enraged variant can summon below
the cap gets one raised reference at the cap, same category, same model,
stronger, with no Enraged multiplier and no build lock; the native
references, the native uniques' own summons and the switch-off template
are untouched; the client roster carries the raised rows.

===========================================================================
*/
package enterworld

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// raisedFlatLevels is how far under the cap the typical curve may stay
// flat: a child closer to the cap may keep its own hit points.
const raisedFlatLevels = 10

/*
================
TestEnragedSummonsRaisedOnTheShippedData
================
*/
func TestEnragedSummonsRaisedOnTheShippedData(t *testing.T) {
	dir := gamedatatest.TextdataDir(t)
	template := monster.LoadTemplate(dir)
	skills := NewTextdataSkills(dir)
	t.Setenv("SRO_SERVER_MISSIONS", "1")
	t.Setenv("SRO_SERVER_MISSIONS_FILE", enragedBootFileAt(t, enragedBootFile))
	built, err := appendEnragedUniques(template, skills, enragedBootCap)
	if err != nil || built.EnragedScaling == nil {
		t.Fatalf("no Enraged build: %v", err)
	}
	if len(built.EnragedSummons) == 0 {
		t.Fatal("no Enraged unique summons a child below the cap")
	}
	for native, raised := range built.EnragedSummons {
		checkRaisedSummon(t, template.Refs[native], built.Refs[raised])
		if model, ok := built.EnragedSummonModel(raised); !ok || model != native {
			t.Fatalf("%d wears model %d, want %d", raised, model, native)
		}
	}
	for id, ref := range template.Refs {
		if built.Refs[id] != ref {
			t.Fatalf("native reference %s changed", ref.Codename)
		}
	}
	roster, err := WithMonsterSummonReferences(built, skills)
	if err != nil {
		t.Fatal(err)
	}
	listed := map[uint32]bool{}
	for _, id := range roster.SummonRefs {
		listed[id] = true
	}
	for _, raised := range built.EnragedSummons {
		if !listed[raised] {
			t.Fatalf("raised summon %d is not in the client roster", raised)
		}
	}
	t.Setenv("SRO_SERVER_MISSIONS", "0")
	if off, _ := appendEnragedUniques(template, skills, enragedBootCap); off.EnragedSummons != nil || len(off.Refs) != len(template.Refs) {
		t.Fatal("the switch off raised summons")
	}
}

/*
================
checkRaisedSummon

One raised child against its native row: the cap's level; the native
category, model, name, skills and behaviour; every authored stat at least
the native one, the hit points above it for a child more than ten levels
under the cap (the typical curve is flat near the cap, so a level-88
child may keep its own); no Enraged mark.
================
*/
func checkRaisedSummon(t *testing.T, native, raised monster.MonsterRef) {
	t.Helper()
	t.Logf("%s: level %d -> %d, hp %d -> %d, pdef %.0f -> %.0f, exp %d -> %d, attack x%.2f, type %d, tid4 %d",
		native.Codename, native.Level, raised.Level, native.MaxHP, raised.MaxHP, native.PhysicalDefense,
		raised.PhysicalDefense, native.ExpToGive, raised.ExpToGive, raised.LevelClampAttackScale, raised.MonsterType, raised.TypeID4)
	if raised.Level != enragedBootCap || native.Level >= enragedBootCap {
		t.Fatalf("%s raised from %d to %d", native.Codename, native.Level, raised.Level)
	}
	if raised.MonsterType != native.MonsterType || raised.TypeID4 != native.TypeID4 || raised.TidWord != native.TidWord ||
		raised.NameStrID != native.NameStrID || raised.BaseCodename() != native.Codename {
		t.Fatalf("%s lost its identity: %+v", native.Codename, raised)
	}
	if raised.DefaultSkillIDs != native.DefaultSkillIDs || raised.BodyRadius != native.BodyRadius {
		t.Fatalf("%s lost its skills or size", native.Codename)
	}
	if raised.EnragedOf != 0 || raised.UniqueBuild != monster.UniqueBuildAny || raised.MagicalAttackScale != 0 {
		t.Fatalf("%s carries an Enraged mark", native.Codename)
	}
	if raised.MaxHP < native.MaxHP || raised.PhysicalDefense < native.PhysicalDefense || raised.ExpToGive < native.ExpToGive ||
		raised.HitRate < native.HitRate || raised.LevelClampAttackScale < 1 ||
		int(native.Level)+raisedFlatLevels < enragedBootCap && raised.MaxHP <= native.MaxHP {
		t.Fatalf("%s was not raised: %+v", native.Codename, raised)
	}
}
