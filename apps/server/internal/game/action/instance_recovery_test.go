/*
===========================================================================

instance_recovery_test.go - login restores a closed layer's durable return

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestClosedInstanceLoginReturnsToAnchor
================
*/
func TestClosedInstanceLoginReturnsToAnchor(t *testing.T) {
	c := instanceWorldTestCharacter(21, "Returning")
	rt, clock := newInstanceWorldRuntime(t, c)
	admitInstanceWorldCharacter(t, rt, c, 1, instanceWorldTestStart)
	lease := openInstanceWorldOrFail(t, rt, instanceWorldTestPartyDefinition, 0)
	if rt.TransferCharacterToInstance(testDivision, c, lease, instanceWorldTestEntry) != instance.Success {
		t.Fatal("transfer")
	}
	rt.ForgetCharacterSession(testDivision, c.Name, 1)
	rt.CloseInstanceWorld(testDivision, lease)
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 2); err != nil {
		t.Fatal(err)
	}
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance || c.World.InstanceReturn != nil {
		t.Fatal("login did not clear the closed instance anchor")
	}
	if pose := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs()); pose != instanceWorldTestStart {
		t.Fatalf("login at %+v, want anchor %+v", pose, instanceWorldTestStart)
	}
	if _, open := rt.Monsters.PopulationLease(testDivision, lease.ID); open {
		t.Fatal("login resurrected closed allocation")
	}
}

/*
================
TestClosedInstanceLoginWithoutAnchorUsesRebirth
================
*/
func TestClosedInstanceLoginWithoutAnchorUsesRebirth(t *testing.T) {
	c := instanceWorldTestCharacter(21, "NoAnchor")
	rt, clock := newInstanceWorldRuntime(t, c)
	point := questGateTestWorldPoint(questGateTestRecall)
	c.World.RebirthPoint = &point.WorldSpawn
	setCharacterWorld(c, instance.Pack(instanceWorldTestPartyDefinition, 1))
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		t.Fatal("login stayed in missing layer")
	}
	if pose := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs()); pose != questGateTestRecall {
		t.Fatalf("login at %+v, want rebirth %+v", pose, questGateTestRecall)
	}
}

/*
================
TestTempleLoginDoesNotAdoptReusedAllocation
================
*/
func TestTempleLoginDoesNotAdoptReusedAllocation(t *testing.T) {
	rt, c, ref, _ := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	templeClick(rt, c, gate)
	saved := c.Snapshot()
	keeper := saved.InstanceGroupCooldowns["GROUP_INS_GOD"]
	restarted, _ := newInstanceWorldRuntime(t, saved)
	fresh := openInstanceWorldOrFail(t, restarted, 63, 0)
	if fresh.ID != gate.layer.ID {
		t.Fatal("fixture must reuse the saved packed slot")
	}
	if err := restarted.AdmitCharacterSession(testDivision, saved.Name, 1); err != nil {
		t.Fatal(err)
	}
	if domain.CharacterWorldInstance(saved) != domain.DefaultWorldInstance || saved.InstanceGroupCooldowns["GROUP_INS_GOD"] != keeper {
		t.Fatal("login adopted a different allocation or erased its keeper")
	}
}
