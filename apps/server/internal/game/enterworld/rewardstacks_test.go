/*
===========================================================================

rewardstacks_test.go - the winter rewards' 50-high stacks, on the shipped rows

===========================================================================
*/
package enterworld

import (
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestRewardStacksRaiseOnlyStackableRowsBelowTheCap

Port-only, tuning: unapplied (the flag off) the shipped rows keep their
native caps; applied, the 10-high rewards stack rewardStackCap with their
native cap kept, while a single (the Spirit stone), a row already at the
cap (a balloon), an unnamed row and an unknown codename stay as they are.
================
*/
func TestRewardStacksRaiseOnlyStackableRowsBelowTheCap(t *testing.T) {
	clientdata.RequireGameData(t)
	raisedRows := []string{
		"ITEM_ETC_E051123_HIT_SCROLL",
		"ITEM_ETC_E051123_SPEED_UP_SCROLL",
		"ITEM_ETC_E060526_SUMMON_PARTY_SCROLL_A",
		"ITEM_ETC_E060517_MON_GENERATION_BOX",
		"ITEM_ETC_FIREWORK_STAR_SHOWER",
		"ITEM_ETC_E261225_REINFORCE_LUCK_POTION",
	}
	keptRows := []string{
		"ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU",
		"ITEM_EVENT_BALLOON_A_EDENP_DMG_UP",
	}
	native := NewTextdataItems(gamedatatest.TextdataDir(t))
	native.once.Do(native.load)
	nativeCaps := map[string]float64{}
	for _, codename := range append(append([]string{}, raisedRows...), keptRows...) {
		ref := native.byCodename[codename]
		if ref == nil {
			t.Fatalf("the shipped tree lacks %s", codename)
		}
		nativeCaps[codename] = ref.NativeFields.Get("maxStack")
	}
	for _, codename := range raisedRows {
		if cap := nativeCaps[codename]; cap <= 1 || cap >= rewardStackCap {
			t.Fatalf("%s: native cap %v is no longer a short stack", codename, cap)
		}
	}

	applied := NewTextdataItems(gamedatatest.TextdataDir(t))
	named := append(append([]string{"ITEM_NOT_IN_THE_TREE"}, raisedRows...), keptRows...)
	raised, err := applied.ApplyRewardStacks(named)
	if err != nil || raised != len(raisedRows) {
		t.Fatalf("apply: raised %d, err %v; want %d", raised, err, len(raisedRows))
	}
	for _, codename := range raisedRows {
		ref := applied.byCodename[codename]
		if ref.NativeFields.Get("maxStack") != rewardStackCap || ref.NativeStackCap() != int64(nativeCaps[codename]) {
			t.Fatalf("%s: cap %v native %d, want %d over native %v",
				codename, ref.NativeFields.Get("maxStack"), ref.NativeStackCap(), rewardStackCap, nativeCaps[codename])
		}
	}
	for _, codename := range keptRows {
		if got := applied.byCodename[codename].NativeFields.Get("maxStack"); got != nativeCaps[codename] {
			t.Fatalf("%s: cap %v, want the native %v", codename, got, nativeCaps[codename])
		}
	}
	if got, want := applied.byCodename["ITEM_ETC_E051123_HP500_SCROLL"].NativeFields.Get("maxStack"),
		native.byCodename["ITEM_ETC_E051123_HP500_SCROLL"].NativeFields.Get("maxStack"); got != want {
		t.Fatalf("an unnamed row changed: cap %v, want %v", got, want)
	}
}

/*
================
TestChristmasRewardStacksFromEnv
================
*/
func TestChristmasRewardStacksFromEnv(t *testing.T) {
	for env, want := range map[string]bool{"": false, "off": false, "on": true, "1": true, "TRUE": true, "yes": false} {
		t.Setenv(EnvChristmasRewardStacks, env)
		if got := ChristmasRewardStacksFromEnv(); got != want {
			t.Fatalf("%q: %v, want %v", env, got, want)
		}
	}
}
