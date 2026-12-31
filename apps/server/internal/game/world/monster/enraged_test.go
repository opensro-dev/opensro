/*
===========================================================================

enraged_test.go - the Enraged variants a boot builds (F13)

A low-level unique's variants stand at the cap with the reference
unique's numbers times the owner's multipliers, keep the base's model,
skills and identity, and leave every native reference as it was.

===========================================================================
*/
package monster

import (
	"math"
	"reflect"
	"strings"
	"testing"
)

const (
	// enragedTestCap is the shard's level cap in these tests.
	enragedTestCap = 90
	// enragedTestLowID is the low-level base (Tiger Girl's id).
	enragedTestLowID = 1954
	// enragedTestReferenceID is the cap's reference (Demon Shaitan's id).
	enragedTestReferenceID = 3875
)

/*
================
enragedTestTemplate

Two announced uniques (a level-20 base and the level-90 reference), an
ordinary monster, and a nest of the ordinary one.
================
*/
func enragedTestTemplate() Template {
	low := MonsterRef{RefObjID: enragedTestLowID, Codename: "MOB_CH_TIGERWOMAN", NameStrID: "SN_MOB_CH_TIGERWOMAN",
		Name: "Tiger Girl", TidWord: 0xc6, MonsterType: 3, Level: 20, MaxHP: 20000, RecoveryHP: 200, ExpToGive: 451200,
		RewardActionPinned: true,
		PhysicalDefense:    100, MagicalDefense: 90, ParryRate: 50, HitRate: 60, BodyRadius: 10, CombatPinned: true,
		DefaultSkillIDs: [10]uint32{11, 12}}
	reference := MonsterRef{RefObjID: enragedTestReferenceID, Codename: "MOB_RM_TAHOMET", NameStrID: "SN_MOB_RM_TAHOMET",
		Name: "Demon Shaitan", TidWord: 0xc6, MonsterType: 3, Level: 90, MaxHP: 1_000_000, RecoveryHP: 5000, ExpToGive: 6670749,
		RewardActionPinned: true,
		PhysicalDefense:    800, MagicalDefense: 700, ParryRate: 300, HitRate: 400, BodyRadius: 20, CombatPinned: true,
		DefaultSkillIDs: [10]uint32{21}}
	ordinary := MonsterRef{RefObjID: 1933, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, Level: 1, MaxHP: 54, CombatPinned: true}
	return TemplateFromParts(map[uint32]MonsterRef{low.RefObjID: low, reference.RefObjID: reference, ordinary.RefObjID: ordinary},
		[]NestRow{{SpawnPoint: SpawnPoint{RefObjID: 1933, RegionID: 0x60a8, X: 1000, Y: 20, Z: 1000}}})
}

/*
================
enragedTestScaling

The owner's nominal multipliers (F13), Demon Shaitan at cap 90.
================
*/
func enragedTestScaling() *EnragedScaling {
	return &EnragedScaling{References: map[uint8]string{enragedTestCap: "MOB_RM_TAHOMET"},
		HP: 3, PhysicalAttack: 1.5, MagicalAttack: 1.5, Defense: 1, ModelScale: 1.2}
}

/*
================
enragedTestPower

A default-skill attack power per reference: the reference hits four
times as hard as the low-level base.
================
*/
func enragedTestPower(ref MonsterRef) float64 {
	switch ref.RefObjID {
	case enragedTestLowID:
		return 100
	case enragedTestReferenceID:
		return 400
	}
	return 0
}

/*
================
enragedVariantOf
================
*/
func enragedVariantOf(t *testing.T, template Template, base uint32, build UniqueBuild) MonsterRef {
	t.Helper()
	for _, ref := range template.Refs {
		if ref.EnragedOf == base && ref.UniqueBuild == build {
			return ref
		}
	}
	t.Fatalf("no Enraged %v variant of %d", build, base)
	return MonsterRef{}
}

/*
================
TestEnragedVariantStandsAtTheCapWithTheReferenceNumbers
================
*/
func TestEnragedVariantStandsAtTheCapWithTheReferenceNumbers(t *testing.T) {
	template := enragedTestTemplate()
	built, err := AppendEnragedUniques(template, enragedTestScaling(), enragedTestCap, enragedTestPower)
	if err != nil {
		t.Fatal(err)
	}
	low := template.Refs[enragedTestLowID]
	for _, build := range []UniqueBuild{UniqueBuildSTR, UniqueBuildINT} {
		v := enragedVariantOf(t, built, enragedTestLowID, build)
		// F38: the reference's recovery, no multiplier; F35: its EXP.
		if v.Level != enragedTestCap || v.MaxHP != 3_000_000 || v.RecoveryHP != 5000 {
			t.Fatalf("%v: level %d, max HP %d, recovery %d", build, v.Level, v.MaxHP, v.RecoveryHP)
		}
		if v.ExpToGive != 6670749 || !v.RewardActionPinned || v.MonsterType != low.MonsterType {
			t.Fatalf("%v: EXP %d (pinned %v), type %d: not the reference's", build, v.ExpToGive, v.RewardActionPinned, v.MonsterType)
		}
		if v.PhysicalDefense != 800 || v.MagicalDefense != 700 || v.ParryRate != 300 || v.HitRate != 400 {
			t.Fatalf("%v: defences and rates are not the reference's: %+v", build, v)
		}
		// 1.5 times the reference's power over the base's own (x4).
		if v.LevelClampAttackScale != 6 || v.MagicalAttackScale != 6 {
			t.Fatalf("%v: attack scales %v / %v, want 6", build, v.LevelClampAttackScale, v.MagicalAttackScale)
		}
		if built.EnragedScaling.ModelScale != 1.2 || math.Abs(v.BodyRadius-12) > 1e-9 {
			t.Fatalf("%v: model scale %v, body radius %v", build, built.EnragedScaling.ModelScale, v.BodyRadius)
		}
		if v.Name != "["+build.Label()+"] Enraged Tiger Girl" || v.VariantOf != low.Codename || v.BaseCodename() != low.Codename ||
			v.AchievementRefObjID() != enragedTestLowID || v.RewardCodename() != low.Codename {
			t.Fatalf("%v: identity %q %q %d", build, v.Name, v.VariantOf, v.AchievementRefObjID())
		}
		if v.DefaultSkillIDs != low.DefaultSkillIDs || v.TidWord != low.TidWord || v.MonsterType != low.MonsterType {
			t.Fatalf("%v: the base's skills or model type changed", build)
		}
	}
}

/*
================
TestCaveGeneralHasNoEnragedVariant

A general of the Cave of Discipline has every field of a unique that gets
one; only its codename says it is not.
================
*/
func TestCaveGeneralHasNoEnragedVariant(t *testing.T) {
	general := enragedTestTemplate().Refs[enragedTestLowID]
	if !EnragedBase(general) {
		t.Fatal("the unique this test renames has no Enraged variant")
	}
	general.Codename = "MOB_SIEGE_DUNGEON_MUJIGI_060"
	if EnragedBase(general) {
		t.Fatal("a cave general has an Enraged variant")
	}
}

/*
================
TestEnragedVariantsLeaveNativeReferencesUnchanged

The native rows, the nests and the reference itself are as they were; the
reference also has its own variants (a cap unique is a base too).
================
*/
func TestEnragedVariantsLeaveNativeReferencesUnchanged(t *testing.T) {
	template := enragedTestTemplate()
	built, err := AppendEnragedUniques(template, enragedTestScaling(), enragedTestCap, enragedTestPower)
	if err != nil {
		t.Fatal(err)
	}
	for id, ref := range template.Refs {
		if !reflect.DeepEqual(built.Refs[id], ref) {
			t.Fatalf("native reference %d changed", id)
		}
		if ref.AchievementRefObjID() != id || ref.RewardCodename() != ref.Codename {
			t.Fatalf("native reference %d answers another identity", id)
		}
	}
	if len(built.Refs) != len(template.Refs)+4 || !reflect.DeepEqual(built.Nests, template.Nests) {
		t.Fatalf("%d references, nests %v", len(built.Refs), built.Nests)
	}
	shaitan := enragedVariantOf(t, built, enragedTestReferenceID, UniqueBuildSTR)
	if shaitan.MaxHP != 3_000_000 || shaitan.LevelClampAttackScale != 1.5 {
		t.Fatalf("the reference's own variant: %+v", shaitan)
	}
	if built.EnragedScaling == nil || built.EnragedScaling.HP != 3 {
		t.Fatal("the template does not carry the scaling it was built with")
	}
}

/*
================
TestEnragedScalingRefusals

No scaling builds nothing; a cap with no reference, a missing reference
and an out-of-range multiplier are refused, never guessed.
================
*/
func TestEnragedScalingRefusals(t *testing.T) {
	template := enragedTestTemplate()
	same, err := AppendEnragedUniques(template, nil, enragedTestCap, enragedTestPower)
	if err != nil || len(same.Refs) != len(template.Refs) || same.EnragedScaling != nil {
		t.Fatalf("nil scaling built %d references (%v)", len(same.Refs), err)
	}
	if _, err := AppendEnragedUniques(template, enragedTestScaling(), 100, enragedTestPower); err == nil {
		t.Fatal("a cap with no reference unique was accepted")
	}
	missing := enragedTestScaling()
	missing.References[enragedTestCap] = "MOB_NOT_THERE"
	if _, err := AppendEnragedUniques(template, missing, enragedTestCap, enragedTestPower); err == nil {
		t.Fatal("a reference outside the template was accepted")
	}
	wild := enragedTestScaling()
	wild.HP = 300
	if _, err := AppendEnragedUniques(template, wild, enragedTestCap, enragedTestPower); err == nil {
		t.Fatal("an HP multiplier of 300 was accepted")
	}
}

/*
================
TestEnragedVariantKeepsPlainMultipliersWithoutPower

A base with no attacking skill (or no power source) keeps the plain
multipliers: no ratio is invented.
================
*/
func TestEnragedVariantKeepsPlainMultipliersWithoutPower(t *testing.T) {
	built, err := AppendEnragedUniques(enragedTestTemplate(), enragedTestScaling(), enragedTestCap, nil)
	if err != nil {
		t.Fatal(err)
	}
	v := enragedVariantOf(t, built, enragedTestLowID, UniqueBuildINT)
	if v.LevelClampAttackScale != 1.5 || v.MagicalAttackScale != 1.5 {
		t.Fatalf("attack scales %v / %v, want 1.5", v.LevelClampAttackScale, v.MagicalAttackScale)
	}
}

/*
================
TestEnragedEmblemTextures

Port-only, custom: an emblem texture is a lower-case client archive
image path (the client's entity-name-emblem.ts rule); a shown emblem
with any other path, or a label colour outside [0, 1], is refused.
================
*/
func TestEnragedEmblemTextures(t *testing.T) {
	for texture, want := range map[string]bool{
		"Media/icon/item/etc/mall_vip_scroll_str.ddj": true,
		"Media/interface/targetwindow/tw-icon_2.ddj":  true,
		"":                  false,
		"Media/.ddj":        false,
		"media/icon/a.ddj":  false,
		"Media/icon/A.ddj":  false,
		"Media/icon/a.png":  false,
		"Media/icon//a.ddj": false,
		"Media/../a.ddj":    false,
		"Media/icon\\a.ddj": false,
		"Media/" + strings.Repeat("a", 130) + ".ddj": false,
	} {
		if got := EmblemTextureValid(texture); got != want {
			t.Errorf("EmblemTextureValid(%q) = %v, want %v", texture, got, want)
		}
	}
	good := EnragedEmblem{Shown: true, STRTexture: "Media/icon/a.ddj", INTTexture: "Media/icon/b.ddj",
		STR: [3]float64{1, 0, 0}, INT: [3]float64{0, 0, 1}}
	if err := good.Validate(); err != nil {
		t.Fatal(err)
	}
	if err := (EnragedEmblem{}).Validate(); err != nil {
		t.Fatalf("a hidden emblem was refused: %v", err)
	}
	bad := good
	bad.INTTexture = "Media/icon/b.png"
	if bad.Validate() == nil {
		t.Fatal("a non-ddj texture was accepted")
	}
	bad = good
	bad.STR = [3]float64{2, 0, 0}
	if bad.Validate() == nil {
		t.Fatal("a label colour of 2 was accepted")
	}
	if texture, colour := good.Of(UniqueBuildINT); texture != good.INTTexture || colour != good.INT {
		t.Fatalf("INT emblem = %s %v", texture, colour)
	}
}

/*
================
TestEnragedOverheadNameDropsOnlyTheBuild

The overhead name is the full name without its build prefix.
================
*/
func TestEnragedOverheadNameDropsOnlyTheBuild(t *testing.T) {
	base := MonsterRef{Name: "Tiger Girl"}
	if got := EnragedOverheadName(base); got != "Enraged Tiger Girl" {
		t.Fatalf("overhead name = %q", got)
	}
	ref := enragedRef(base, MonsterRef{MaxHP: 1, CombatPinned: true}, enragedRefBase, UniqueBuildSTR, 90,
		EnragedScaling{HP: 1, PhysicalAttack: 1, MagicalAttack: 1, Defense: 1, ModelScale: 1}, nil)
	if ref.Name != "[STR] "+EnragedOverheadName(base) {
		t.Fatalf("full name = %q", ref.Name)
	}
}

/*
================
TestEnragedModelScalesSizeOneUnique

A base named in ModelScales stands, and is hit, at its own size; the
others keep the common one. A size out of bounds is refused.
================
*/
func TestEnragedModelScalesSizeOneUnique(t *testing.T) {
	template, scaling := enragedTestTemplate(), enragedTestScaling()
	low := template.Refs[enragedTestLowID]
	scaling.ModelScales = map[string]float64{low.Codename: 2.5}
	built, err := AppendEnragedUniques(template, scaling, enragedTestCap, enragedTestPower)
	if err != nil {
		t.Fatal(err)
	}
	if v := enragedVariantOf(t, built, enragedTestLowID, UniqueBuildSTR); math.Abs(v.BodyRadius-low.BodyRadius*2.5) > 1e-9 {
		t.Fatalf("body radius %v over %v, want x2.5", v.BodyRadius, low.BodyRadius)
	}
	if own, common := built.EnragedScaling.ModelScaleOf(low.Codename), built.EnragedScaling.ModelScaleOf("MOB_RM_TAHOMET"); own != 2.5 || common != 1.2 {
		t.Fatalf("scales %v and %v, want 2.5 and 1.2", own, common)
	}
	for _, bad := range []map[string]float64{{low.Codename: 0}, {low.Codename: 101}, {"": 1}} {
		scaling.ModelScales = bad
		if _, err := AppendEnragedUniques(template, scaling, enragedTestCap, enragedTestPower); err == nil {
			t.Fatalf("%v accepted", bad)
		}
	}
}
