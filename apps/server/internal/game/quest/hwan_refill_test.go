/*
===========================================================================
hwan_refill_test.go - trap refills at a different NPC from the turn-in
===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

const (
	niyaQuestLevel = 95
	niyaChain      = 1
	niyaStep       = "4_1"
	niyaEuropeTag  = "EU"
	niyaChinese    = "CHAR_CH_MAN_ADVENTURER"
	niyaEuropean   = "CHAR_EU_MAN_NOBLE"
)

var niyaPrerequisites = [...]string{"1", "2", "3", "3_1", "4"}

/*
================
TestNiyaHunterRefills
Exercise the menu the player sees before testing confirmation.
================
*/
func TestNiyaHunterRefills(t *testing.T) {
	for _, race := range hwanRaces {
		t.Run(race.tag, func(t *testing.T) { checkNiyaHunter(t, race) })
	}
}

/*
================
checkNiyaHunter
Verify refill eligibility and reject a replayed confirmation.
================
*/
func checkNiyaHunter(t *testing.T, race hwanRace) {
	rt, defs := shippedHwanRuntime(t)
	model := niyaChinese
	if race.tag == niyaEuropeTag {
		model = niyaEuropean
	}
	c := hwanCharacter(model, niyaQuestLevel)
	for _, step := range niyaPrerequisites {
		prev, ok := defs.ByCodename(hwanQuest(race, niyaChain, step))
		if !ok {
			t.Fatal(step)
		}
		c.CompletedQuestIds = append(c.CompletedQuestIds, prev.RefID)
	}
	quest := hwanQuest(race, niyaChain, niyaStep)
	if _, err := rt.StartQuest(c, quest); err != nil {
		t.Fatal(err)
	}
	code := captureSupplyPrefix + quest
	requireRefillCount(t, rt, c, race.hunter, code, 0)
	rows, _, err := rt.PlanInventory(c, itemLeads(hwanSpiritTrap, hwanTrapSupply), itemLeads(hwanFlutterSpirit, 1))
	if err != nil {
		t.Fatal(err)
	}
	c.MissionInventory = rows
	rt.applyInventoryChange(c)
	requireRefillCount(t, rt, c, race.guide, code, 0)
	requireRefillCount(t, rt, c, race.hunter, code, 1)
	token, err := rt.PrepareNpcQuest(c, code, race.hunter)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rt.AdvanceNpcQuest(c, token, race.hunter); err != nil {
		t.Fatal(err)
	}
	if got := hwanItemCount(c, hwanSpiritTrap); got != hwanTrapSupply {
		t.Fatalf("got %d traps", got)
	}
	requireRefillCount(t, rt, c, race.hunter, code, 0)
	c.MissionInventory = nil
	if _, err := rt.AdvanceNpcQuest(c, token, race.hunter); err == nil {
		t.Fatal("spent refill replayed")
	}
	requireRefillCount(t, rt, c, race.hunter, code, 1)
	rows, _, err = rt.PlanInventory(c, nil, itemLeads(hwanNormalSpirit, 1))
	if err != nil {
		t.Fatal(err)
	}
	c.MissionInventory = rows
	rt.applyInventoryChange(c)
	requireRefillCount(t, rt, c, race.hunter, code, 0)
}

/*
================
requireRefillCount
Count only actionable refill rows.
================
*/
func requireRefillCount(t *testing.T, rt *Runtime, c *enterworld.Character, npc, code string, want int) {
	t.Helper()
	got := 0
	for _, row := range rt.OptionsForNpc(c, npc) {
		if row.Codename == code && row.Complete && !row.Informational {
			got++
		}
	}
	if got != want {
		t.Fatalf("%s at %s: got %d refill options, want %d", code, npc, got, want)
	}
}
