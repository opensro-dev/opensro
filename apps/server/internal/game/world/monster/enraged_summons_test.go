/*
===========================================================================

enraged_summons_test.go - the raised summon rows (F40.1)

A synthetic ordinary population growing 5% a level: a raised child gains
the typical growth from its level to the cap and keeps its own place; a
_STRONG copy of a base never moves the curve; unique children, children
at the cap and Enraged variants keep their native rows; the level clamp's
own rows are untouched.

===========================================================================
*/
package monster

import (
	"fmt"
	"math"
	"testing"
)

const (
	// raiseTestGrowth is the synthetic population's growth per level.
	raiseTestGrowth = 1.05
	// raiseTestCap is the cap the children rise to.
	raiseTestCap = 90
	// raiseTestChild, raiseTestUnique and raiseTestHigh are the children.
	raiseTestChild  = 9001
	raiseTestUnique = 9002
	raiseTestHigh   = 9003
)

/*
================
raiseTestRef

An ordinary, fully authored row at level with hp hit points.
================
*/
func raiseTestRef(id uint32, codename string, level uint8, hp float64) MonsterRef {
	return MonsterRef{RefObjID: id, Codename: codename, TypeID4: regularMonsterTypeID4, Level: level, MaxHP: uint32(hp),
		CombatPinned: true, RewardActionPinned: true, PhysicalDefense: hp / 10, MagicalDefense: hp / 10, ParryRate: hp / 20,
		MagicalParry: hp / 20, EvasionRate: hp / 20, HitRate: hp / 20, ExpToGive: uint32(hp / 2)}
}

/*
================
raiseTestTemplate

One base row per level 1..cap at 100 x growth^level, each with a _STRONG
copy thirty times as tough; the three children.
================
*/
func raiseTestTemplate() Template {
	refs := map[uint32]MonsterRef{}
	for level := uint8(1); level <= raiseTestCap; level++ {
		hp := 100 * math.Pow(raiseTestGrowth, float64(level))
		// One species a level: a codename across ten levels is a ladder,
		// which the clamp's ordinary set leaves out.
		codename := fmt.Sprintf("MOB_BASE_%d", level)
		refs[uint32(level)] = raiseTestRef(uint32(level), codename, level, hp)
		strong := raiseTestRef(uint32(level)+1000, "MOB_STRONG_"+codename, level, 30*hp)
		strong.OriginalCodename = codename
		refs[strong.RefObjID] = strong
	}
	// The child is a sample too: two more typical rows at its level keep
	// the level's median typical.
	for i, codename := range []string{"MOB_PEER_A", "MOB_PEER_B"} {
		refs[uint32(2000+i)] = raiseTestRef(uint32(2000+i), codename, 20, 100*math.Pow(raiseTestGrowth, 20))
	}
	child := raiseTestRef(raiseTestChild, "MOB_CHILD", 20, 2*100*math.Pow(raiseTestGrowth, 20))
	child.OriginalCodename = "xxx"
	unique := raiseTestRef(raiseTestUnique, "MOB_UNIQUE_L2", 20, 1e6)
	unique.MonsterType = 3
	high := raiseTestRef(raiseTestHigh, "MOB_HIGH", raiseTestCap, 100*math.Pow(raiseTestGrowth, raiseTestCap))
	refs[raiseTestChild], refs[raiseTestUnique], refs[raiseTestHigh] = child, unique, high
	return TemplateFromParts(refs, nil)
}

/*
================
TestRaisedSummonGainsTheTypicalGrowth
================
*/
func TestRaisedSummonGainsTheTypicalGrowth(t *testing.T) {
	template := raiseTestTemplate()
	built, err := AppendEnragedSummons(template, []uint32{raiseTestChild, raiseTestUnique, raiseTestHigh}, raiseTestCap, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(built.EnragedSummons) != 1 {
		t.Fatalf("raised %v, want only the ordinary child below the cap", built.EnragedSummons)
	}
	id, ok := built.EnragedSummon(raiseTestChild)
	if !ok {
		t.Fatal("the ordinary child was not raised")
	}
	native, raised := template.Refs[raiseTestChild], built.Refs[id]
	want := float64(native.MaxHP) * math.Pow(raiseTestGrowth, raiseTestCap-20)
	if math.Abs(float64(raised.MaxHP)-want)/want > 0.01 {
		t.Fatalf("raised HP %d, want about %.0f (twice the typical level-%d monster, as natively)", raised.MaxHP, want, raiseTestCap)
	}
	if raised.Level != raiseTestCap || raised.VariantOf != native.Codename || raised.MonsterType != native.MonsterType ||
		raised.LevelClampAttackScale != 0 || raised.UniqueBuild != UniqueBuildAny || raised.EnragedOf != 0 {
		t.Fatalf("raised row %+v", raised)
	}
	if model, ok := built.EnragedSummonModel(id); !ok || model != raiseTestChild {
		t.Fatalf("model %d", model)
	}
	for ref, row := range template.Refs {
		if built.Refs[ref] != row {
			t.Fatalf("native row %s changed", row.Codename)
		}
	}
	if levelClampEligible(raised) {
		t.Fatal("the level clamp would rewrite a raised summon")
	}
}

/*
================
TestRaisedSummonsNeedACurve

A cap no ordinary monster stands near builds nothing rather than guess.
================
*/
func TestRaisedSummonsNeedACurve(t *testing.T) {
	if _, err := AppendEnragedSummons(raiseTestTemplate(), []uint32{raiseTestChild}, 110, nil); err == nil {
		t.Fatal("a raise to a level the population never reaches was built")
	}
}
