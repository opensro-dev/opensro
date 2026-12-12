/*
===========================================================================

fellow_scroll_ride_test.go - exercise the ride through the persistent summoner

===========================================================================
*/
package action

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
summonRidingFellow

Summon through the inventory door. A vehicle in ActiveCOS would
hide a lookup that picked the wrong pet.
================
*/
func summonRidingFellow(t *testing.T) (*Runtime, *enterworld.Character, cosTestItemSource, *enterworld.CharacterCOS) {
	t.Helper()
	c, refs := persistentSummonFixture()
	ref := refs.characters["ATTACK"]
	ref.Codename, ref.CanRide = "COS_PET2_ASS_BIRD_A_001", true
	refs.characters[ref.Codename] = ref
	scroll := refs.staticItemSource["SUMMON_ATTACK"]
	scroll.AssociatedCharacterCodename = ref.Codename
	rt, _ := newTestRuntime(c, refs)
	rt.BindPetSession(testDivision, c, 101)
	useSummonerFixture(t, rt, c, 23, scroll)
	pet := c.Companions()[0]
	if c.ActiveCOS != nil || pet.Codename != ref.Codename {
		t.Fatal("expected a scroll-backed Fellow")
	}
	pose := rt.CompanionPresentations(testDivision, c.Name)[0].World.Spawn
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState {
		return simulation.SeedWorldState(c)
	}, func(w *simulation.WorldState) { w.Spawn = pose })
	return rt, c, refs, pet
}

/*
================
TestFellowScrollMountAndReconnect
================
*/
func TestFellowScrollMountAndReconnect(t *testing.T) {
	rt, c, refs, pet := summonRidingFellow(t)
	mount := wire.NewWriter(5).U8(1).U32(pet.GID).Payload()
	rt.HandleCosRide(testDivision, c, mount)
	if pet.Mounted {
		t.Fatal("mounted with riding off")
	}
	rt.FellowRiding = true
	rt.FellowLoadout = true
	rt.HandleCosRide(testDivision, c, mount)
	if pet.Mounted {
		t.Fatal("mounted without the required saddle")
	}
	rt.FellowLoadout = false
	assertOpcodes(t, rt.HandleCosRide(testDivision, c, mount).Frames,
		wire.OpObjectSourceCorrection, wire.OpCosRideState, movementSpeedOpcode)
	if c.ActiveCOS != nil || c.MountedCOS() != pet || ridingCOS(c) != pet.GID || !mountedOnCOS(c) {
		t.Fatal("mounted the wrong companion")
	}
	rt.HandleCosCancel(testDivision, c, wire.NewWriter(4).U32(pet.GID).Payload())
	if !pet.Summoned || !pet.Mounted {
		t.Fatal("dismissed a ridden Fellow")
	}
	data, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	for _, enabled := range []bool{false, true} {
		var saved enterworld.Character
		if err := json.Unmarshal(data, &saved); err != nil {
			t.Fatal(err)
		}
		restarted, _ := newTestRuntime(&saved, refs)
		restarted.FellowRiding = enabled
		restarted.restoreCharacterCOS(testDivision, saved.Name)
		restarted.BindPetSession(testDivision, &saved, 202)
		if saved.ActiveCOS != nil || len(saved.Companions()) != 1 || mountedOnCOS(&saved) != enabled {
			t.Fatalf("restore riding=%v lost or duplicated the pet or kept a stale ride", enabled)
		}
	}
	result := rt.HandleCosRide(testDivision, c, wire.NewWriter(5).U8(0).U32(pet.GID).Payload())
	if len(result.Broadcast) == 0 || mountedOnCOS(c) || c.CompanionByGID(pet.GID) != pet {
		t.Fatal("dismount lost the Fellow or kept its mover")
	}
}

/*
================
TestFellowScrollNeverReplacesVehicleAndDeathReleasesMover
================
*/
func TestFellowScrollNeverReplacesVehicleAndDeathReleasesMover(t *testing.T) {
	rt, c, _, pet := summonRidingFellow(t)
	rt.FellowRiding = true
	mount := wire.NewWriter(5).U8(1).U32(pet.GID).Payload()
	transport := &enterworld.CharacterCOS{GID: pet.GID + 1, Summoned: true, CurrentHP: 100}
	c.ActiveCOS = transport
	rt.HandleCosRide(testDivision, c, mount)
	if pet.Mounted || transport.Mounted || c.ActiveCOS != transport {
		t.Fatal("Fellow mount request displaced the transport")
	}
	c.ActiveCOS = nil
	rt.HandleCosRide(testDivision, c, mount)
	if !pet.Mounted {
		t.Fatal("mount refused")
	}
	rt.deps.Update(c, "test-mounted-death", func() bool {
		o := rt.newCosAbnormalOwnerForPet(testDivision, c, pet, rt.Now().UnixMilli())
		pet.CurrentHP = 0
		o.commit()
		return true
	})
	if mountedOnCOS(c) || pet.Mounted || pet.Summoned {
		t.Fatal("a dead Fellow still owns the mover")
	}
}
