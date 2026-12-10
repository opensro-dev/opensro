/*
===========================================================================

ballooneffect_test.go - the worn mall balloon: sixth socket, buff, watch

Port-only, not native (#4668). The balloon wears in avatar storage slot
5 alone, its named buff skill stands while it is worn and leaves with
it, and the standing watch renews the instance before its own
thirty minutes run out.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// The balloon and buff the fixtures share.
const (
	balloonTestCode  = "ITEM_MALL_BALLOON_A_EDENP_DMG_UP"
	balloonTestSkill = "SKILL_MALL_BALLOON_A_EDENP_DMG_UP_01"
	balloonSkillID   = 777
)

// balloonTestDurationMs is the balloon skills' authored thirty minutes.
const balloonTestDurationMs = 1_800_000

/*
================
newBalloonTestRuntime

A runtime whose item table names the balloon's buff and whose skill
table holds it (or not, when skills is nil).
================
*/
func newBalloonTestRuntime(c *enterworld.Character, skills staticSkillSource) (*Runtime, *fakeClock) {
	items := staticItemSource{balloonTestCode: {
		RefObjID: 90020, Codename: balloonTestCode, TypeIDs: [4]int64{3, 3, 13, 1},
		Country: 3, RequiredSex: 2, ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		AssociatedSkillCodename: balloonTestSkill,
	}}
	deps := &enterworld.Deps{
		Characters: enterworld.StaticCharacterSource{testDivision: {c}},
		Items:      items,
		Skills:     skills,
	}
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.UnixMilli(1_000_000)}
	rt.BerserkRoll = func() (uint32, error) { return 9999, nil }
	rt.WearRoll = func() (uint32, error) { return 99, nil }
	rt.Now = clock.Now
	return rt, clock
}

/*
================
balloonCharacter

A character with the balloon in bag slot 20.
================
*/
func balloonCharacter() *enterworld.Character {
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 20, RefObjID: 90020, Codename: balloonTestCode, TypeFlags: wire.PackTypeFlags(3, 3, 13, 1), VarianceBits: "0", StackCount: 1}}
	return c
}

/*
================
balloonSkills

The balloon's buff row: a group of its own and the authored duration.
================
*/
func balloonSkills() staticSkillSource {
	return staticSkillSource{balloonSkillID: {
		ID: balloonSkillID, Codename: balloonTestSkill, Group: 55, EffectDurationMs: balloonTestDurationMs,
	}}
}

/*
================
TestBalloonWearsOnlyInItsOwnSlot
================
*/
func TestBalloonWearsOnlyInItsOwnSlot(t *testing.T) {
	c := balloonCharacter()
	rt, _ := newBalloonTestRuntime(c, balloonSkills())
	for _, slot := range []byte{0, 1, 2, 3, 4} {
		if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, slot}); result.Frames[0].Payload[0] != 2 {
			t.Fatalf("slot %d accepted the balloon", slot)
		}
	}
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("slot 5 refused the balloon: %+v", result)
	}
	if c.AvatarInventory == nil || c.AvatarInventory.Capacity != 6 || len(c.AvatarInventory.Rows) != 1 || c.AvatarInventory.Rows[0].Slot != 5 {
		t.Fatalf("storage: %+v", c.AvatarInventory)
	}
	// A second balloon finds its socket taken, wherever it aims.
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 21, RefObjID: 90020, Codename: balloonTestCode, TypeFlags: wire.PackTypeFlags(3, 3, 13, 1), VarianceBits: "0", StackCount: 1})
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 21, 5}); result.Frames[0].Payload[0] != 2 {
		t.Fatalf("a second balloon was worn: %+v", result)
	}
	// And the balloon comes off to the first free bag slot, like any avatar.
	if result := rt.HandleItemMove(testDivision, c, []byte{0x23, 5, 20}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("the balloon could not come off: %+v", result)
	}
	if len(c.AvatarInventory.Rows) != 0 || c.AvatarInventory.Capacity != 4 {
		t.Fatalf("after: %+v", c.AvatarInventory)
	}
}

/*
================
TestNoAvatarTakesTheBalloonSlot
================
*/
func TestNoAvatarTakesTheBalloonSlot(t *testing.T) {
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 20, RefObjID: 90001, Codename: "AVATAR_HAT", TypeFlags: wire.PackTypeFlags(3, 1, 13, 1), VarianceBits: "0", StackCount: 1}}
	rt, _ := newTestRuntime(c, staticItemSource{"AVATAR_HAT": {RefObjID: 90001, TypeIDs: [4]int64{3, 1, 13, 1}, Country: 3, RequiredSex: 2, ReqQuadTypes: [4]int64{-1, -1, -1, -1}}})
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 2 {
		t.Fatalf("a hat took the balloon slot: %+v", result)
	}
}

/*
================
TestBalloonBuffStandsWhileWornAndLeavesWithIt
================
*/
func TestBalloonBuffStandsWhileWornAndLeavesWithIt(t *testing.T) {
	c := balloonCharacter()
	rt, _ := newBalloonTestRuntime(c, balloonSkills())
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("equip: %+v", result)
	}
	rows := rt.effects.Snapshot(testDivision, c.Name)
	if len(rows) != 1 || rows[0].SkillID != balloonSkillID {
		t.Fatalf("worn balloon's buff: %+v", rows)
	}
	if result := rt.HandleItemMove(testDivision, c, []byte{0x23, 5, 20}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("unequip: %+v", result)
	}
	if rows := rt.effects.Snapshot(testDivision, c.Name); len(rows) != 0 {
		t.Fatalf("buff stayed after the balloon came off: %+v", rows)
	}
}

/*
================
TestBalloonWatchRenewsTheStandingBuff
================
*/
func TestBalloonWatchRenewsTheStandingBuff(t *testing.T) {
	c := balloonCharacter()
	rt, clock := newBalloonTestRuntime(c, balloonSkills())
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("equip: %+v", result)
	}
	first := rt.effects.Snapshot(testDivision, c.Name)
	if len(first) != 1 {
		t.Fatalf("buff: %+v", first)
	}
	// Just before the authored duration would end the instance, the
	// watch has renewed it: a fresh token, the same skill, still one.
	clock.Advance(balloonTestDurationMs * time.Millisecond)
	rt.advanceBalloons(clock.NowMs())
	rows := rt.effects.Snapshot(testDivision, c.Name)
	if len(rows) != 1 || rows[0].SkillID != balloonSkillID || rows[0].InstanceToken == first[0].InstanceToken {
		t.Fatalf("renewed buff: %+v (was token %d)", rows, first[0].InstanceToken)
	}
}

/*
================
TestEntryRestoresAWornBalloonsBuff
================
*/
func TestEntryRestoresAWornBalloonsBuff(t *testing.T) {
	c := balloonCharacter()
	worn := c.MissionInventory[0]
	worn.Slot = int64(5)
	c.MissionInventory = nil
	c.AvatarInventory = &domain.AvatarInventory{Capacity: 6, Rows: []enterworld.InventoryRow{worn}}
	rt, _ := newBalloonTestRuntime(c, balloonSkills())
	rt.restoreBalloon(testDivision, c.Name)
	rows := rt.effects.Snapshot(testDivision, c.Name)
	if len(rows) != 1 || rows[0].SkillID != balloonSkillID {
		t.Fatalf("restored buff: %+v", rows)
	}
}

/*
================
TestBalloonWithoutItsSkillRowIsWornBare
================
*/
func TestBalloonWithoutItsSkillRowIsWornBare(t *testing.T) {
	c := balloonCharacter()
	rt, _ := newBalloonTestRuntime(c, staticSkillSource{})
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("equip: %+v", result)
	}
	if rows := rt.effects.Snapshot(testDivision, c.Name); len(rows) != 0 {
		t.Fatalf("a skill-less balloon buffed: %+v", rows)
	}
}

/*
================
TestBalloonBuffOffWearsBare

Wave 1 slice 12: with SRO_BALLOON_BUFF_OFF on a worn balloon casts no
buff, and one a wearer still holds from before leaves at the watch's
next check.
================
*/
func TestBalloonBuffOffWearsBare(t *testing.T) {
	c := balloonCharacter()
	rt, clock := newBalloonTestRuntime(c, balloonSkills())
	if result := rt.HandleItemMove(testDivision, c, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("equip: %+v", result)
	}
	if rows := rt.effects.Snapshot(testDivision, c.Name); len(rows) != 1 {
		t.Fatalf("switch off, worn balloon's buff: %+v", rows)
	}
	rt.BalloonBuffOff = true
	clock.Advance(balloonVerifyMs * time.Millisecond)
	rt.advanceBalloons(clock.NowMs())
	if rows := rt.effects.Snapshot(testDivision, c.Name); len(rows) != 0 {
		t.Fatalf("switch on, the standing buff stayed: %+v", rows)
	}
	fresh := balloonCharacter()
	rt, _ = newBalloonTestRuntime(fresh, balloonSkills())
	rt.BalloonBuffOff = true
	if result := rt.HandleItemMove(testDivision, fresh, []byte{0x24, 20, 5}); result.Frames[0].Payload[0] != 1 {
		t.Fatalf("equip with the switch on: %+v", result)
	}
	if rows := rt.effects.Snapshot(testDivision, fresh.Name); len(rows) != 0 {
		t.Fatalf("switch on, a fresh wear buffed: %+v", rows)
	}
}

/*
================
TestBalloonBuffOffFromEnv
================
*/
func TestBalloonBuffOffFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true, " TRUE ": true, "1": true} {
		t.Setenv(EnvBalloonBuffOff, value)
		if got := BalloonBuffOffFromEnv(); got != want {
			t.Fatalf("%q: %t, want %t", value, got, want)
		}
	}
}
