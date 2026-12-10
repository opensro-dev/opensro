/*
===========================================================================

attendance_test.go - the attendance switch, request and reward grant

===========================================================================
*/
package action

import (
	"reflect"
	"slices"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestAttendanceFromEnv

Off unless the operator says on; unset and anything else are native.
================
*/
func TestAttendanceFromEnv(t *testing.T) {
	for value, want := range map[string]bool{
		"": false, "off": false, "0": false, "yes": false,
		"on": true, "ON": true, " 1 ": true, "true": true,
	} {
		t.Setenv(EnvAttendance, value)
		if got := AttendanceFromEnv(); got != want {
			t.Fatalf("%s=%q: %v, want %v", EnvAttendance, value, got, want)
		}
	}
}

/*
================
TestHandleAttendanceCheckIn

Off (nil sink) is silent. On, the sink's frames go out; a nil return
from the sink is a silent refusal; a nil character is ignored.
================
*/
func TestHandleAttendanceCheckIn(t *testing.T) {
	rt := &Runtime{}
	if got := rt.HandleAttendanceCheckIn("", &enterworld.Character{ID: 1}, nil); len(got.Frames) != 0 || got.DiagnosticRefusal != "" {
		t.Fatalf("flag off answered %+v", got)
	}

	var sawDiv string
	var sawID int64
	var sawPayload []byte
	rt.AttendanceRequest = func(division string, c *enterworld.Character, payload []byte) []wire.Frame {
		sawDiv, sawID, sawPayload = division, c.ID, payload
		return []wire.Frame{{Opcode: wire.OpAttendanceSnapshot, Payload: []byte{1, 2, 3}}}
	}
	got := rt.HandleAttendanceCheckIn("div", &enterworld.Character{ID: 7}, []byte{9})
	if sawDiv != "div" || sawID != 7 || len(sawPayload) != 1 || sawPayload[0] != 9 {
		t.Fatalf("sink saw div=%q id=%d payload=%v", sawDiv, sawID, sawPayload)
	}
	if len(got.Frames) != 1 || got.Frames[0].Opcode != wire.OpAttendanceSnapshot {
		t.Fatalf("success frames %+v", got.Frames)
	}

	rt.AttendanceRequest = func(string, *enterworld.Character, []byte) []wire.Frame { return nil }
	if got := rt.HandleAttendanceCheckIn("", &enterworld.Character{ID: 1}, nil); len(got.Frames) != 0 || got.DiagnosticRefusal == "" {
		t.Fatalf("refused sink %+v", got)
	}
	if got := rt.HandleAttendanceCheckIn("", nil, nil); len(got.Frames) != 0 {
		t.Fatalf("nil character answered %+v", got)
	}
}

/*
================
TestGrantAttendanceRewardPaysEveryItem

A tier of several items lands in one plan: each item with its count,
a count past the stack size split into several stacks.
================
*/
func TestGrantAttendanceRewardPaysEveryItem(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	frames, err := rt.GrantAttendanceReward(testDivision, c, []inventory.ItemAmount{
		{Codename: "ITEM_ETC_HP_POTION_01", Count: 78},
		{Codename: "ITEM_CH_SWORD_01_A_RARE", Count: 1},
	})
	if err != nil || len(frames) == 0 {
		t.Fatalf("grant %v, %v", frames, err)
	}
	potions, swords := int64(0), 0
	for _, row := range c.MissionInventory {
		switch row.Codename {
		case "ITEM_ETC_HP_POTION_01":
			potions += row.StackCount
			if row.StackCount > 50 {
				t.Fatalf("stack of %d past the stack size", row.StackCount)
			}
		case "ITEM_CH_SWORD_01_A_RARE":
			swords++
		}
	}
	if potions != 78 || swords != 2 {
		t.Fatalf("bag holds %d potions and %d swords, want 78 and 2", potions, swords)
	}
}

/*
================
TestGrantAttendanceRewardRefusesWholeOnPartialFit

With one free slot the first item would fit and the second would not:
the whole tier is refused and the bag is untouched, so the caller's
claim rollback leaves nothing half paid.
================
*/
func TestGrantAttendanceRewardRefusesWholeOnPartialFit(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	c.MissionInventory = nil
	for slot := 13; slot < 44; slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: int64(slot), RefObjID: 3630,
			Codename: "ITEM_ETC_HP_POTION_01", TypeFlags: testItems()["ITEM_ETC_HP_POTION_01"].TypeFlags(), StackCount: 50})
	}
	before := append([]enterworld.InventoryRow(nil), c.MissionInventory...)
	frames, err := rt.GrantAttendanceReward(testDivision, c, []inventory.ItemAmount{
		{Codename: "ITEM_ETC_HP_POTION_01", Count: 50},
		{Codename: "ITEM_CH_SWORD_01_A_RARE", Count: 1},
	})
	if err == nil || frames != nil {
		t.Fatalf("partial fit paid %v, %v", frames, err)
	}
	if !reflect.DeepEqual(before, c.MissionInventory) {
		t.Fatal("a refused tier changed the bag")
	}
	if _, err := rt.GrantAttendanceReward(testDivision, c, nil); err == nil {
		t.Fatal("an empty tier was granted")
	}
}

/*
================
TestAttendanceRewardsJoinTheStaticReferences

On, every item a tier pays is in the static reference set, so the
Rewards tab can draw its icon and name; off (native), none is added.
================
*/
func TestAttendanceRewardsJoinTheStaticReferences(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	t.Setenv(EnvAttendance, "off")
	if got := attendanceRewardCodenames(); got != nil {
		t.Fatalf("flag off added %v", got)
	}
	if slices.Contains(rt.StaticRefItemCodenames(), "ITEM_COS_P_EXTENSION") {
		t.Fatal("flag off published an attendance reward")
	}
	t.Setenv(EnvAttendance, "on")
	names := rt.StaticRefItemCodenames()
	for _, want := range []string{"ITEM_ETC_E060517_SUMMON_PARTY_SCROLL", "ITEM_ETC_E051123_AGILITY_SCROLL",
		"ITEM_COS_P_EXTENSION", "ITEM_MALL_REVERSE_RETURN_SCROLL", "ITEM_MALL_HWAN", "ITEM_MALL_GACHA_CARD",
		"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS"} {
		if !slices.Contains(names, want) {
			t.Fatalf("flag on: %s missing from the static references", want)
		}
	}
}

/*
================
TestEarnAttendanceHonorPaysThePricedSource

Wave 1, slice 2: a check-in earns the attendance price once per account
day (a repeat is the engine's duplicate), nothing when unpriced, and
nothing with Activity Honor off.
================
*/
func TestEarnAttendanceHonorPaysThePricedSource(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	rt.EarnAttendanceHonor(c, 202612, 10) // Activity Honor off: no panic, nothing.
	unpriced := &fakeHonorAwards{}
	rt.HonorAwards = unpriced
	rt.EarnAttendanceHonor(c, 202612, 10)
	if len(unpriced.awards) != 0 {
		t.Fatalf("unpriced check-in earned %+v", unpriced.awards)
	}
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceAttendance: 2}}
	rt.HonorAwards = awards
	rt.EarnAttendanceHonor(c, 202612, 10)
	rt.EarnAttendanceHonor(c, 202612, 10)
	if len(awards.awards) != 1 || awards.awards[0].Points != 2 || awards.awards[0].Source != honor.SourceAttendance {
		t.Fatalf("awards = %+v, want one of 2 attendance points", awards.awards)
	}
}
