/*
===========================================================================

cosrestore_test.go - the ride the world entry restores, and the record

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestARideThatCannotBeRestoredDoesNotClaimMounted

#5167 (BR-261202-0038 shape): the record says a summoned, living ride
is mounted, but its reference does not resolve, so no ride is restored
beside the owner. Left claiming mounted, the record refuses every
on-foot ground command (the admission's "mounted", reported as
movementRefused) from the first move after entry, with no mount on
screen to dismount. The record must agree with the world: not mounted.
================
*/
func TestARideThatCannotBeRestoredDoesNotClaimMounted(t *testing.T) {
	c := testCharacter()
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 3914, Codename: "COS_T_NOSUCHHORSE", CurrentHP: 100, Summoned: true, Mounted: true, StateFlags: 3}
	rt, _ := newTestRuntime(c, testCosSource(testItems()))
	rt.restoreCharacterCOS(testDivision, c.Name)
	if c.ActiveCOS.Mounted {
		t.Fatal("the record still claims a ride the world does not hold")
	}
}
