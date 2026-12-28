/*
===========================================================================

hwan_retake_test.go - the bell step of the Blue Berserk after a lost ghost

A player whose bell is spent and whose ghost fell to someone else must be
able to ask the priest for another bell, and to take the step again after
giving it up.

===========================================================================
*/
package quest

import (
	"encoding/binary"
	"slices"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
)

/*
================
spendHwanBell
================
*/
func spendHwanBell(t *testing.T, rt *Runtime, c *enterworld.Character) {
	t.Helper()
	rows, _, err := rt.PlanInventory(c, []inventory.ItemAmount{{Codename: hwanPurifiedBell, Count: 1}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c.MissionInventory = rows
}

/*
================
TestBellStepSurvivesALostGhost
================
*/
func TestBellStepSurvivesALostGhost(t *testing.T) {
	const code = "QNO_CH_HWAN_1_3_1"
	rt, defs := shippedHwanRuntime(t)
	c := hwanChainCharacter(t, defs, 97, "QNO_CH_HWAN_1_1", "QNO_CH_HWAN_1_2", "QNO_CH_HWAN_1_3")
	if _, err := rt.StartQuest(c, code); err != nil {
		t.Fatal(err)
	}
	spendHwanBell(t, rt, c)
	offered := func(want string) bool {
		return slices.ContainsFunc(rt.OptionsForNpc(c, hwanPriest), func(o NpcOption) bool { return o.Codename == want })
	}
	if !offered(captureSupplyPrefix + code) {
		t.Fatalf("no new bell while the step runs: %+v", rt.OptionsForNpc(c, hwanPriest))
	}

	def, _ := defs.ByCodename(code)
	if _, err := rt.HandleGiveUp(c, binary.LittleEndian.AppendUint32(nil, def.RefID)); err != nil {
		t.Fatal(err)
	}
	if !offered(code) {
		t.Fatalf("the priest does not offer the step again: %+v", rt.OptionsForNpc(c, hwanPriest))
	}
	if _, err := rt.StartQuest(c, code); err != nil {
		t.Fatal(err)
	}
	if hwanItemCount(c, hwanPurifiedBell) != 1 {
		t.Fatal("the second acceptance gave no bell")
	}
}
