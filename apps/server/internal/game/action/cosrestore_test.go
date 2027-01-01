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

/*
================
TestPetsTheEntryCannotShowGoBackOntoTheirItems

A pet whose reference is gone, and a second pet that claims the same object
id as the first. Left summoned, either one used to refuse the owner's login.
================
*/
func TestPetsTheEntryCannotShowGoBackOntoTheirItems(t *testing.T) {
	c, refs := persistentSummonFixture()
	rt, _ := newTestRuntime(c, refs)
	useSummonerFixture(t, rt, c, 23, refs.staticItemSource["SUMMON_ATTACK"])
	useSummonerFixture(t, rt, c, 24, refs.staticItemSource["SUMMON_PICKUP"])
	shown, lost := c.Companions()[0], c.Companions()[1]
	lost.Codename = "COS_P_NOSUCHPET"
	twin := *shown
	row := c.MissionInventory[len(c.MissionInventory)-1]
	row.Slot, row.Summon = 25, &twin
	c.MissionInventory = append(c.MissionInventory, row)

	rt.restoreCharacterCOS(testDivision, c.Name)

	out := 0
	for _, pet := range c.Companions() {
		if pet.Summoned {
			out++
		}
	}
	if out != 1 || lost.Summoned || c.CompanionByGID(shown.GID) == nil {
		t.Fatalf("%d pets out (lost pet out: %v), want only the one the entry can show", out, lost.Summoned)
	}
	if len(c.Companions()) != 3 {
		t.Fatal("a pet record was lost")
	}
}
