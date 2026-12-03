/*
===========================================================================

god_test.go - the Forgotten World rewards join after the Roc overlay, only
when the temple switch is on, and their talismans roll once per kill

===========================================================================
*/

package loot

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/game/collectionbook"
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

/*
================
godTalisman

The first Collection Book talisman: theme TOGUI, slot 1. Read from the
table rather than spelled again, so a table edit cannot leave the test on
a codename the book no longer names.
================
*/
func godTalisman() string { return collectionbook.Items()[0].CodeName }

// godShield is an ordinary assigned member: a group that holds it is not a
// talisman group.
const godShield = "ITEM_CH_SHIELD_11_SET_A_RARE"

// godBox is a Forgotten World treasure box the catalogue is built for.
const godBox = "MOB_GOD_GHOST_TREASUREBOX_A4"

/*
================
talismanTestCatalogue

Builds a catalogue from a source under test; a compile error means the
test's own rows are wrong, not that the skip failed.
================
*/
func talismanTestCatalogue(t *testing.T, source consumableSource) consumableCatalog {
	t.Helper()
	c, err := compileConsumables(source)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

/*
================
countDrops

How many planned drops carry the codename.
================
*/
func countDrops(drops []DropItem, codename string) int {
	count := 0
	for _, drop := range drops {
		if drop.Codename == codename {
			count++
		}
	}
	return count
}

/*
================
godRoundCatalogue

The level-4 box's two rules: a group made wholly of Collection Book
talismans (Min = Max = 4, one roll of the whole batch) and a group of
ordinary reward items.
================
*/
func godRoundCatalogue(t *testing.T) consumableCatalog {
	t.Helper()
	return talismanTestCatalogue(t, consumableSource{
		Version: 2,
		Random: []assignedRandom{
			{Monster: godBox, Group: 3000008, Min: 4, Max: 4, Probability: 1},
			{Monster: godBox, Group: 3000010, Min: 1, Max: 1, Probability: 1},
		},
		Groups: map[int][]groupDrop{
			3000008: {{Codename: godTalisman(), Probability: 1}},
			3000010: {{Codename: godShield, Probability: 1}},
		},
	})
}

/*
================
TestAssignedRoundSkipsTalismansAfterTheNativeRound

Round 0 is the native round: it rolls the level-4 box's talisman rule and
its ordinary rule. A later round rerolls the ordinary rule and leaves the
talisman rule alone, so the box's talismans keep their one chance.
================
*/
func TestAssignedRoundSkipsTalismansAfterTheNativeRound(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = godRoundCatalogue(t)
	all := func() (uint32, error) { return 0, nil }

	native := AssignedRound(AssignedPass{Monster: godBox, Round: 0, Limit: 8}, all)
	if talismans, shields := countDrops(native, godTalisman()), countDrops(native, godShield); talismans != 4 || shields != 1 {
		t.Fatalf("native round: %d talismans and %d shields, want 4 and 1", talismans, shields)
	}
	beta := AssignedRound(AssignedPass{Monster: godBox, Round: 1, Limit: 8}, all)
	if len(beta) != 1 || beta[0].Codename != godShield {
		t.Fatalf("a beta round rerolled a talisman rule: %+v", beta)
	}
}

/*
================
TestBetaRateRollsATalismanRuleOncePerKill

A beta-rate kill runs the assigned pass once per rate: twenty rounds at
the dev rate. The talisman rule keeps the native round's one roll while
the ordinary rule rolls every round, so the box's talismans do not
multiply with the beta rate.
================
*/
func TestBetaRateRollsATalismanRuleOncePerKill(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = godRoundCatalogue(t)
	all := func() (uint32, error) { return 0, nil }

	const rounds = 20
	talismans, shields := 0, 0
	for round := 0; round < rounds; round++ {
		drops := AssignedRound(AssignedPass{Monster: godBox, Round: round, Limit: 8}, all)
		talismans += countDrops(drops, godTalisman())
		shields += countDrops(drops, godShield)
	}
	if talismans != 4 || shields != rounds {
		t.Fatalf("beta rate %d: %d talismans and %d shields, want 4 and %d", rounds, talismans, shields, rounds)
	}
}

/*
================
TestAssignedRoundSkippedTalismanConsumesNoDraw

A skipped rule must not draw, or every later rule would shift its place
in the random stream. A beta round on the catalogue whose talisman rule
comes first must spend exactly the draws the same round spends when the
catalogue holds only the ordinary rule.
================
*/
func TestAssignedRoundSkippedTalismanConsumesNoDraw(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	withTalisman := godRoundCatalogue(t)
	shieldOnly := talismanTestCatalogue(t, consumableSource{
		Version: 2,
		Random:  []assignedRandom{{Monster: godBox, Group: 3000010, Min: 1, Max: 1, Probability: 1}},
		Groups:  map[int][]groupDrop{3000010: {{Codename: godShield, Probability: 1}}},
	})

	consumables = withTalisman
	talismanDraws := 0
	talismanRoll := func() (uint32, error) {
		talismanDraws++
		return 0, nil
	}
	got := AssignedRound(AssignedPass{Monster: godBox, Round: 1, Limit: 8}, talismanRoll)
	if len(got) != 1 || got[0].Codename != godShield {
		t.Fatalf("round over the talisman rule: %+v, want the one shield", got)
	}

	consumables = shieldOnly
	shieldDraws := 0
	shieldRoll := func() (uint32, error) {
		shieldDraws++
		return 0, nil
	}
	if got := AssignedRound(AssignedPass{Monster: godBox, Round: 1, Limit: 8}, shieldRoll); len(got) != 1 || got[0].Codename != godShield {
		t.Fatalf("round over the shield rule alone: %+v, want the one shield", got)
	}
	if talismanDraws != shieldDraws {
		t.Fatalf("a skipped talisman spent %d draws; the shield rule alone spends %d", talismanDraws, shieldDraws)
	}
}

/*
================
TestAssignedRoundKeepsMixedGroups

A group that mixes a talisman with an ordinary item is not a talisman
group: the beta rounds still roll it, because the box's other members do
not have a native one-roll rule.
================
*/
func TestAssignedRoundKeepsMixedGroups(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = talismanTestCatalogue(t, consumableSource{
		Version: 2,
		Random:  []assignedRandom{{Monster: godBox, Group: 3000011, Min: 1, Max: 1, Probability: 1}},
		Groups: map[int][]groupDrop{3000011: {
			{Codename: godTalisman(), Probability: 1},
			{Codename: godShield, Probability: 1},
		}},
	})
	all := func() (uint32, error) { return 0, nil }
	if got := AssignedRound(AssignedPass{Monster: godBox, Round: 1, Limit: 8}, all); len(got) != 1 {
		t.Fatalf("a mixed group stopped rolling: %+v", got)
	}
}

/*
================
TestAssignedRoundSkipsFixedTalismans

A fixed talisman row is a talisman rule too: the native round rolls it,
the beta's extra rounds do not.
================
*/
func TestAssignedRoundSkipsFixedTalismans(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = talismanTestCatalogue(t, consumableSource{
		Version: 2,
		Fixed:   []assignedDrop{{Monster: godBox, Item: godTalisman(), Min: 1, Max: 1, Probability: 1}},
	})
	all := func() (uint32, error) { return 0, nil }
	if got := AssignedRound(AssignedPass{Monster: godBox, Round: 0, Limit: 8}, all); len(got) != 1 {
		t.Fatalf("native round: %+v, want the fixed talisman", got)
	}
	if got := AssignedRound(AssignedPass{Monster: godBox, Round: 1, Limit: 8}, all); len(got) != 0 {
		t.Fatalf("a beta round rerolled a fixed talisman: %+v", got)
	}
}
