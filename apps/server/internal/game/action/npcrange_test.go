/*
===========================================================================

npcrange_test.go - the camp opening's storage-keeper reach test

StorageKeeperInReach (npcrange.go) answers the academy opening's
NPC test: the selected NPC must be a storage keeper (service 3) and
stand within the NPC interaction range.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

// keeperTestNpc is the storage keeper's object id in this roster.
const keeperTestNpc uint32 = 3007

/*
================
TestStorageKeeperInReach

No selection, a selected non-keeper, and a keeper out of range all
answer false; the selected keeper beside the character answers true.
================
*/
func TestStorageKeeperInReach(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	spawn := simulation.SeedWorldState(c).Spawn
	far := spawn
	far.X += 500
	rt.NpcRoster = []simulation.NpcDef{
		{ObjectID: keeperTestNpc, RefObjID: 3012, Codename: "NPC_CH_WAREHOUSE_M", TalkFlags: 1,
			Services:      simulation.NpcServicesForCodename("NPC_CH_WAREHOUSE_M"),
			AuthoredSpawn: true, Spawn: spawn},
		{ObjectID: keeperTestNpc + 1, RefObjID: 3011, Codename: "NPC_CH_DOCTOR", TalkFlags: 1,
			Services:      simulation.NpcServicesForCodename("NPC_CH_DOCTOR"),
			AuthoredSpawn: true, Spawn: spawn},
		{ObjectID: keeperTestNpc + 2, RefObjID: 3013, Codename: "NPC_CH_WAREHOUSE_M", TalkFlags: 1,
			Services:      simulation.NpcServicesForCodename("NPC_CH_WAREHOUSE_M"),
			AuthoredSpawn: true, Spawn: far},
	}
	rt.NpcSpawn.Enabled = true

	if rt.StorageKeeperInReach(testDivision, c) {
		t.Fatal("nothing selected reached a keeper")
	}
	rt.Selected.Set(testDivision, c.Name, keeperTestNpc)
	if !rt.StorageKeeperInReach(testDivision, c) {
		t.Fatal("the selected keeper in range did not answer")
	}
	rt.Selected.Set(testDivision, c.Name, keeperTestNpc+1)
	if rt.StorageKeeperInReach(testDivision, c) {
		t.Fatal("a selected doctor answered as keeper")
	}
	rt.Selected.Set(testDivision, c.Name, keeperTestNpc+2)
	if rt.StorageKeeperInReach(testDivision, c) {
		t.Fatal("a keeper out of range answered")
	}
}
