/*
===========================================================================

god_test.go - the Forgotten World rewards join after the Roc overlay and
only when the temple switch is on

===========================================================================
*/

package loot

import (
	"encoding/json"
	"testing"
)

/*
================
godRewardsSource

The Shipwreck boss's two degree-11 groups, in the Forgotten World group
range.
================
*/
func godRewardsSource() cap110Rewards {
	return cap110Rewards{Version: 1,
		Random: []assignedRandom{
			{Monster: "MOB_GOD_GHOST_UNDINE_B1", Group: 3000010, Min: 1, Max: 1, Probability: 1},
			{Monster: "MOB_GOD_GHOST_UNDINE_B1", Group: 3000011, Min: 1, Max: 1, Probability: 1},
		},
		Groups: map[int][]groupDrop{
			3000010: {{Codename: "ITEM_CH_SHIELD_11_SET_A_RARE", Probability: 1}},
			3000011: {{Codename: "ITEM_CH_SWORD_11_SET_B_RARE", Probability: 1}},
		}}
}

/*
================
TestGodRewardsJoinOnlyWhenOn

Off, a written god-rewards.txt changes nothing. On, the Shipwreck boss
rolls both groups beside the cap110 overlay's monster, whose rule stays;
a missing file leaves the catalogue as it was, and a file that names a
monster the cap110 overlay owns refuses.
================
*/
func TestGodRewardsJoinOnlyWhenOn(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	dir := t.TempDir()
	cap110, err := json.Marshal(rewardsSource())
	if err != nil {
		t.Fatal(err)
	}
	base, err := compileCap110Rewards(nativeConsumables, cap110)
	if err != nil {
		t.Fatal(err)
	}
	all := func() (uint32, error) { return 0, nil }

	consumables = base
	if err := InitGod(dir, true); err != nil || len(consumables.random) != len(base.random) {
		t.Fatalf("a missing file changed the catalogue: %v", err)
	}
	writeRewards(t, dir, godRewardsFile, godRewardsSource())
	if err := InitGod(dir, false); err != nil || len(AssignedDrops("MOB_GOD_GHOST_UNDINE_B1", 8, all)) != 0 {
		t.Fatalf("off joined the Forgotten World rewards: %v", err)
	}
	if err := InitGod(dir, true); err != nil {
		t.Fatal(err)
	}
	got := AssignedDrops("MOB_GOD_GHOST_UNDINE_B1", 8, all)
	if len(got) != 2 || got[0].Codename != "ITEM_CH_SHIELD_11_SET_A_RARE" ||
		got[1].Codename != "ITEM_CH_SWORD_11_SET_B_RARE" {
		t.Fatalf("the Forgotten World's groups: %+v", got)
	}
	if len(consumables.random["MOB_SD_TEST_BOSS"]) != 1 {
		t.Fatal("the cap110 overlay's rule was lost")
	}

	consumables = base
	clash := godRewardsSource()
	clash.Random[0].Monster = "MOB_SD_TEST_BOSS"
	writeRewards(t, dir, godRewardsFile, clash)
	if err := InitGod(dir, true); err == nil {
		t.Fatal("a Forgotten World rule redefined a cap110 monster")
	}
}

/*
================
TestGodRewardsJoinInProductionOrder

The overlays join in the order the server loads them: cap110, then the
Roc, then the Forgotten World. Every overlay's rule and group survives,
the GOD rule keeps its authored values bit for bit, and the GOD groups
sit in the 3000000 band beside the Roc's 2000000 and cap110's 1000000.
================
*/
func TestGodRewardsJoinInProductionOrder(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	dir := t.TempDir()
	cap110, err := json.Marshal(rewardsSource())
	if err != nil {
		t.Fatal(err)
	}
	base, err := compileCap110Rewards(nativeConsumables, cap110)
	if err != nil {
		t.Fatal(err)
	}
	consumables = base
	writeRewards(t, dir, rocRewardsFile, cap110Rewards{Version: 1,
		Random: []assignedRandom{{Monster: "MOB_RM_ROC", Group: 2000012, Min: 1, Max: 1, Probability: 1}},
		Groups: map[int][]groupDrop{2000012: {{Codename: "ITEM_CH_BLADE_11_A", Probability: 0.01}}}})
	writeRewards(t, dir, godRewardsFile, cap110Rewards{Version: 1,
		Random: []assignedRandom{{Monster: "MOB_GOD_GHOST_UNDINE_B1", Group: 3000010, Distinct: true,
			Min: 1, Max: 1, Probability: float32(0.07)}},
		Groups: map[int][]groupDrop{3000010: {
			{Codename: "ITEM_CH_SHIELD_11_SET_A_RARE", Probability: float32(0.2)},
			{Codename: "ITEM_EU_SHIELD_11_SET_A_RARE", Probability: float32(0.8)}}}})
	if err := InitRoc(dir, true); err != nil {
		t.Fatal(err)
	}
	if err := InitGod(dir, true); err != nil {
		t.Fatal(err)
	}
	if len(consumables.fixed["MOB_SD_TEST_BOSS"]) != 1 || len(consumables.random["MOB_SD_TEST_BOSS"]) != 1 {
		t.Fatal("the cap110 overlay's rules were lost")
	}
	if _, ok := consumables.groups[1000002]; !ok {
		t.Fatal("the cap110 overlay's group was lost")
	}
	roc := consumables.random["MOB_RM_ROC"]
	if len(roc) != 1 || roc[0].Group != 2000012 {
		t.Fatalf("the Roc's rule: %+v", roc)
	}
	if _, ok := consumables.groups[2000012]; !ok {
		t.Fatal("the Roc's group was lost")
	}
	god := consumables.random["MOB_GOD_GHOST_UNDINE_B1"]
	if len(god) != 1 {
		t.Fatalf("the Forgotten World's rule: %+v", god)
	}
	if rule := god[0]; rule.Group != 3000010 || rule.Min != 1 || rule.Max != 1 ||
		rule.Probability != float32(0.07) || !rule.Distinct {
		t.Fatalf("the Forgotten World's authored values changed: %+v", rule)
	}
	members := consumables.groups[3000010]
	if len(members) != 2 || members[0].Codename != "ITEM_CH_SHIELD_11_SET_A_RARE" ||
		members[0].Probability != float32(0.2) || members[1].Probability != float32(0.8) {
		t.Fatalf("the Forgotten World's group: %+v", members)
	}
	bands := map[int]int{}
	for id := range consumables.groups {
		bands[id/1000000]++
	}
	if bands[1] != 1 || bands[2] != 1 || bands[3] != 1 {
		t.Fatalf("overlay groups collided or vanished: %v", bands)
	}
}
