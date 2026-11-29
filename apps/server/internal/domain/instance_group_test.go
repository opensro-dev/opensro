/*
===========================================================================

instance_group_test.go - keeper snapshots are independent of live writes

===========================================================================
*/
package domain

import "testing"

/*
================
TestInstanceGroupCooldownSnapshot
================
*/
func TestInstanceGroupCooldownSnapshot(t *testing.T) {
	keeper := InstanceGroupCooldown{Layer: 0x1003f, Allocation: 12345, ExpiryUnixMs: 18000000}
	c := &Character{InstanceGroupCooldowns: map[string]InstanceGroupCooldown{"GROUP_INS_GOD": keeper}}
	snapshot := CloneCharacter(c)
	staged := CloneCharacterStaged(c, nil)
	c.InstanceGroupCooldowns["GROUP_INS_GOD"] = InstanceGroupCooldown{}
	if snapshot.InstanceGroupCooldowns["GROUP_INS_GOD"] != keeper || staged.InstanceGroupCooldowns["GROUP_INS_GOD"] != keeper {
		t.Fatal("live keeper write mutated a snapshot")
	}
}
