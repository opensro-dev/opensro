/*
===========================================================================

event_bonus_test.go - a reward event's bonus on the final chance

Port-only, custom (SRO_SERVER_MISSIONS; Blacksmith's Blessing). The
event's points join the chance after the whole native calculation and
its clamp: a 0% chance stays 0%, the sum stops at 100%, the native 10%
floor is applied before the bonus, and a Devil's Spirit never gets it.

===========================================================================
*/
package alchemy

import (
	"testing"
)

const (
	// testEventBonus is the owner's nominal bonus (3 percentage points).
	testEventBonus = 3
	// fivePercentParams is an elixir param word authoring 5% at every
	// plus (the native floor then lifts it to 10%).
	fivePercentParams = 0x05050505
)

/*
================
TestReinforceEventBonusOnTheFinalChance

The owner's examples on a custom rate table (one chance per plus, no
native floor): 80->83, 50->53, 10->13, 5->8, 1->4, 0->0, 99->100,
100->100. At each, a draw one under the new chance succeeds and a draw
at it fails; without the event the old chance holds.
================
*/
func TestReinforceEventBonusOnTheFinalChance(t *testing.T) {
	rates, err := ParseReinforceRates("80,50,10,5,1,0,99,100")
	if err != nil {
		t.Fatal(err)
	}
	for plus, want := range []int{83, 53, 13, 8, 4, 0, 100, 100} {
		for _, c := range []struct {
			draw    int
			success bool
		}{{want - 1, want > 0}, {want, false}} {
			if c.draw < 0 || c.draw > 99 {
				continue
			}
			cat, items := fixture()
			cat.Rates = rates
			items[0].Plus = uint8(plus)
			r, err := cat.Reinforce(items, []uint8{13, 14}, ReinforceBonus{Event: testEventBonus}, sequence(t, uint32(c.draw), 50, 0))
			if err != nil {
				t.Fatal(err)
			}
			if r.Success != c.success || r.EventBonus != testEventBonus {
				t.Fatalf("+%d draw %d: success %v (event %d), want %v", plus, c.draw, r.Success, r.EventBonus, c.success)
			}
		}
	}
	cat, items := fixture()
	cat.Rates = rates
	r, err := cat.Reinforce(items, []uint8{13, 14}, ReinforceBonus{}, sequence(t, 80))
	if err != nil || r.Success || r.EventBonus != 0 {
		t.Fatalf("without the event a draw of 80 at 80%% = %+v, %v", r, err)
	}
}

/*
================
TestReinforceEventBonusAfterTheNativeFloor

An elixir authored at 5% is lifted to the native 10% floor first, then
the event adds its points: 13%.
================
*/
func TestReinforceEventBonusAfterTheNativeFloor(t *testing.T) {
	for _, c := range []struct {
		event   int
		draw    uint32
		success bool
	}{{0, 9, true}, {0, 10, false}, {testEventBonus, 12, true}, {testEventBonus, 13, false}} {
		cat, items := fixture()
		elixir := cat.Items["elixir"]
		elixir.Params[1], elixir.Params[2], elixir.Params[3] = fivePercentParams, fivePercentParams, fivePercentParams
		cat.Items["elixir"] = elixir
		r, err := cat.Reinforce(items, []uint8{13, 14}, ReinforceBonus{Event: c.event}, sequence(t, c.draw))
		if err != nil {
			t.Fatal(err)
		}
		if r.Success != c.success {
			t.Fatalf("event %d draw %d: success %v", c.event, c.draw, r.Success)
		}
	}
}

/*
================
TestReinforceEventBonusAfterTheStatBonus

The native bonus (skills, avatar) joins before the clamp, the event's
after it: 80 + 10 + 3 = 93, and 80 + 60 holds at 100.
================
*/
func TestReinforceEventBonusAfterTheStatBonus(t *testing.T) {
	rates, err := ParseReinforceRates("80")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		stat    int
		draw    uint32
		success bool
	}{{10, 92, true}, {10, 93, false}, {60, 99, true}} {
		cat, items := fixture()
		cat.Rates = rates
		r, err := cat.Reinforce(items, []uint8{13, 14}, ReinforceBonus{Stat: c.stat, Event: testEventBonus}, sequence(t, c.draw))
		if err != nil {
			t.Fatal(err)
		}
		if r.Success != c.success {
			t.Fatalf("stat %d draw %d: success %v", c.stat, c.draw, r.Success)
		}
	}
}

/*
================
TestReinforceEventBonusWithAMagicCube

A Magic Cube supplying the elixir is an elixir reinforcement: the
fixture's 25% becomes 28%.
================
*/
func TestReinforceEventBonusWithAMagicCube(t *testing.T) {
	for _, c := range []struct {
		draw    uint32
		success bool
	}{{27, true}, {28, false}} {
		cat, items := magicCubeFixture(true)
		r, err := cat.Reinforce(items, []uint8{13, 14}, ReinforceBonus{Event: testEventBonus}, sequence(t, c.draw))
		if err != nil {
			t.Fatal(err)
		}
		if r.Success != c.success || r.CubeConsume == nil || r.EventBonus != testEventBonus {
			t.Fatalf("draw %d: %+v", c.draw, r)
		}
	}
}

/*
================
TestSpiritJewelIgnoresTheEventBonus

A Devil's Spirit's chance is the owner's table alone: the event adds
nothing and records nothing.
================
*/
func TestSpiritJewelIgnoresTheEventBonus(t *testing.T) {
	c, items := spiritFixture(true)
	r, err := c.Reinforce(items, []uint8{16, 17}, ReinforceBonus{Event: 50}, sequence(t, 70))
	if err != nil {
		t.Fatal(err)
	}
	if r.Success || r.EventBonus != 0 {
		t.Fatalf("the event touched a Devil's Spirit: %+v", r)
	}
}

/*
================
TestWithEventBonus
================
*/
func TestWithEventBonus(t *testing.T) {
	for _, c := range []struct{ chance, event, want int }{
		{80, 3, 83}, {0, 3, 0}, {99, 3, 100}, {100, 3, 100}, {10, 0, 10}, {10, -3, 10}, {1, 100, 100},
	} {
		if got := withEventBonus(c.chance, c.event); got != c.want {
			t.Fatalf("withEventBonus(%d, %d) = %d, want %d", c.chance, c.event, got, c.want)
		}
	}
}
