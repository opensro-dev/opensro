/*
===========================================================================

jobgear_test.go - the worn job gear's stats

===========================================================================
*/
package combat

import (
	"math"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// keeperRounding is more than the keeper's 32-bit sums can be off here.
const keeperRounding = 0.001

/*
================
jobGearFixture

A level 10 hunter in the job suit, wearing a weapon, a hat and an earring
with fixed stats.
================
*/
func jobGearFixture() (*domain.Character, Catalogs) {
	fixed := func(value float64) enterworld.ItemStatRange { return enterworld.ItemStatRange{Min: value, Max: value} }
	attack := func(low, high float64) enterworld.ItemAttackRange {
		return enterworld.ItemAttackRange{Minimum: fixed(low), Maximum: fixed(high)}
	}
	refs := itemRefs{}
	row := func(slot int64, code string, kind [4]int64, stats *enterworld.ItemCombatRef) domain.InventoryRow {
		ref := &enterworld.ItemRef{RefObjID: uint32(100 + len(refs)), Codename: code, TypeIDs: kind, Combat: stats}
		refs[code] = ref
		return domain.InventoryRow{Slot: slot, RefObjID: ref.RefObjID, Codename: code, TypeFlags: ref.TypeFlags(), VarianceBits: "0"}
	}
	c := &domain.Character{ID: 4575, Level: pointer(10), Strength: pointer(40), Intellect: pointer(30)}
	c.MissionInventory = []domain.InventoryRow{row(enterworld.JobSuitSlot, "SUIT", [4]int64{3, 1, 7, 3}, &enterworld.ItemCombatRef{})}
	c.WearJobGear([]domain.InventoryRow{
		row(0, "HAT", [4]int64{3, 1, 8, 1}, &enterworld.ItemCombatRef{PhysicalDefense: fixed(5), MagicalDefense: fixed(7)}),
		row(6, "WEAPON", [4]int64{3, 1, 8, 7}, &enterworld.ItemCombatRef{ActionRange: 90, PhysicalAttack: attack(20, 30), MagicalAttack: attack(40, 50)}),
		row(7, "EARRING", [4]int64{3, 1, 8, 8}, &enterworld.ItemCombatRef{ParryRate: fixed(3), MagicalParry: fixed(4)}),
	})
	return c, Catalogs{Items: refs, MagicOptions: optionRows(), JobGear: true}
}

/*
================
TestJobGearCountsInTheJobSuit

The gear adds its stats while its own job's suit is on, and nothing else.
================
*/
func TestJobGearCountsInTheJobSuit(t *testing.T) {
	c, catalogs := jobGearFixture()
	stats := func(when string) Stats {
		t.Helper()
		got, loadout, err := PlayerStats(c, catalogs)
		if err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		if loadout.HasWeapon {
			t.Fatalf("%s: the job weapon is in the hand", when)
		}
		return got
	}
	worn, gear := stats("in the suit"), c.JobGear
	c.JobGear = nil
	bare := stats("without gear")
	for name, diff := range map[string][2]float64{
		"physical defence": {worn.PhysicalDefense - bare.PhysicalDefense, 5}, "magical defence": {worn.MagicalDefense - bare.MagicalDefense, 7},
		"least attack": {worn.PhysicalAttackMin - bare.PhysicalAttackMin, 20}, "most attack": {worn.PhysicalAttackMax - bare.PhysicalAttackMax, 30},
		"least magic": {worn.MagicalAttackMin - bare.MagicalAttackMin, 40}, "most magic": {worn.MagicalAttackMax - bare.MagicalAttackMax, 50},
		"physical absorption": {worn.ParryRate - bare.ParryRate, 3}, "magical absorption": {worn.MagicalParry - bare.MagicalParry, 4},
	} {
		if math.Abs(diff[0]-diff[1]) > keeperRounding {
			t.Errorf("%s rose by %v, want %v", name, diff[0], diff[1])
		}
	}
	c.JobGear = gear
	suit := c.MissionInventory
	c.MissionInventory = nil
	if got := stats("without the suit"); got.PhysicalDefense != bare.PhysicalDefense || got.PhysicalAttackMax != bare.PhysicalAttackMax {
		t.Error("the gear counts without the suit")
	}
	c.MissionInventory = suit
	thief := *catalogs.Items.(itemRefs)["SUIT"]
	thief.TypeIDs[3] = 2
	catalogs.Items.(itemRefs)["SUIT"] = &thief
	c.MissionInventory[0].TypeFlags = thief.TypeFlags()
	if got := stats("in a thief's suit"); got.PhysicalDefense != bare.PhysicalDefense {
		t.Error("a hunter's gear counts for a thief")
	}
}

/*
================
TestBrokenJobGearRowRefuses
================
*/
func TestBrokenJobGearRowRefuses(t *testing.T) {
	c, catalogs := jobGearFixture()
	(*c.JobGear)[0].RefObjID++
	if _, _, err := PlayerStats(c, catalogs); err == nil {
		t.Fatal("a row of another item was read")
	}
}

/*
================
TestJobGearGivesNothingWhileTheSwitchIsOff

A piece still worn when the switch goes off gives nothing, also to a reader
whose last answer was remembered with it on. Its item may be gone by then.
================
*/
func TestJobGearGivesNothingWhileTheSwitchIsOff(t *testing.T) {
	c, on := jobGearFixture()
	on.Skills = passiveSkills{}
	off := on
	off.JobGear = false
	read := func(when string, catalogs Catalogs) Stats {
		t.Helper()
		got, _, err := PlayerStats(c, catalogs)
		if err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		return got
	}
	worn := read("switch on", on)
	still := read("switch off", off)
	gear := c.JobGear
	c.JobGear = nil
	bare := read("without gear", off)
	c.JobGear = gear
	if still.PhysicalAttackMax != bare.PhysicalAttackMax || still.PhysicalDefense != bare.PhysicalDefense {
		t.Error("gear counts with the switch off")
	}
	if again := read("switch on again", on); again.PhysicalAttackMax != worn.PhysicalAttackMax || worn.PhysicalAttackMax == bare.PhysicalAttackMax {
		t.Error("the switch reads the other answer")
	}
	(*c.JobGear)[0].Codename = "GONE"
	read("without its item", off)
}
