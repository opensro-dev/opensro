/*
===========================================================================

berserklook_test.go - the Berserk look scrolls: use, refusals and roster

===========================================================================
*/

package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	testPandaScroll   uint32 = 636619
	testPenguinScroll uint32 = 636620
	testPandaLook     uint8  = 1
	testPenguinLook   uint8  = 2
)

/*
================
berserkLookCharacter

A character with two panda scrolls (slot 25) and one penguin scroll (slot
26) on a runtime that serves them.
================
*/
func berserkLookCharacter(t *testing.T) (*enterworld.Character, *Runtime, *fakeClock) {
	t.Helper()
	c, items := testCharacter(), testItems()
	add := func(slot int64, id uint32, codename string, count int64) {
		ref := &enterworld.ItemRef{RefObjID: id, Codename: codename, Country: 3,
			TypeIDs: [4]int64{3, 3, 13, 13}, ReqQuadTypes: [4]int64{-1, -1, -1, -1},
			NativeFields: enterworld.NewNativeFields(map[string]float64{
				"canUse": 1, "maxStack": 50, "itemParam1_29c": berserkLookKind, "itemParam2_2a0": 3600})}
		items[codename] = ref
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: id,
			Codename: codename, TypeFlags: ref.TypeFlags(), StackCount: count})
	}
	add(25, testPandaScroll, "ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA", 2)
	add(26, testPenguinScroll, "ITEM_ETC_WHAN_LOOK_CHANGE_C_PENGUIN", 1)
	rt, clock := newTestRuntime(c, items)
	rt.BerserkLooks = true
	return c, rt, clock
}

/*
================
useLook
================
*/
func useLook(rt *Runtime, c *enterworld.Character, slot uint8) OpResult {
	return rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(slot).U16(wire.PackTypeFlags(3, 3, 13, 13)).Payload())
}

/*
================
sentFrame
================
*/
func sentFrame(frames []wire.Frame, want wire.Frame) bool {
	for _, frame := range frames {
		if frame.Opcode == want.Opcode && bytes.Equal(frame.Payload, want.Payload) {
			return true
		}
	}
	return false
}

func TestBerserkLookRunsForItsHourAndTellsTheOthers(t *testing.T) {
	c, rt, clock := berserkLookCharacter(t)
	owner := enterworld.ObjectIDForCharacter(c)
	out := useLook(rt, c, 25)
	look := berserkLookFrame(owner, testPandaLook)
	if !bytes.Equal(look.Payload, wire.NewWriter(5).U32(owner).U8(testPandaLook).Payload()) || look.Opcode != 0x3FE5 {
		t.Fatalf("look frame %+v", look)
	}
	if out.Frames[0].Payload[0] != wire.ResultSuccess || !sentFrame(out.Frames, look) || !sentFrame(out.Broadcast, look) {
		t.Fatalf("scroll = %+v / %+v / %q", out.Frames, out.Broadcast, out.DiagnosticRefusal)
	}
	row := wire.Frame{Opcode: wire.OpParamJobStart, Payload: wire.EncodeParamJobRow(owner, 3600, testPandaScroll)}
	if !sentFrame(out.Frames, row) {
		t.Fatalf("no one-hour row on the bar: %+v", out.Frames)
	}
	if got := berserkLook(c, clock.NowMs()); got != testPandaLook {
		t.Fatalf("look = %d", got)
	}
	for _, item := range c.MissionInventory {
		if item.RefObjID == testPandaScroll && item.StackCount != 1 {
			t.Fatalf("stack after one use = %d", item.StackCount)
		}
	}
	clock.Advance(time.Hour)
	if got := berserkLook(c, clock.NowMs()); got != 0 {
		t.Fatalf("look after its hour = %d", got)
	}
}

func TestAnotherBerserkLookReplacesTheRunningOne(t *testing.T) {
	c, rt, clock := berserkLookCharacter(t)
	useLook(rt, c, 25)
	clock.Advance(time.Minute)
	out := useLook(rt, c, 26)
	ended := wire.Frame{Opcode: wire.OpParamJobEnd, Payload: wire.EncodeParamJobEnd(enterworld.ObjectIDForCharacter(c), testPandaScroll)}
	if !sentFrame(out.Frames, ended) {
		t.Fatalf("the panda row stayed on the bar: %+v", out.Frames)
	}
	if len(c.ParamJobs) != 1 || berserkLook(c, clock.NowMs()) != testPenguinLook {
		t.Fatalf("jobs = %+v", c.ParamJobs)
	}
}

func TestBerserkLookRefusedInBerserkAndWithTheSwitchOff(t *testing.T) {
	c, rt, _ := berserkLookCharacter(t)
	c.NativeBodyStatus = 1
	out := useLook(rt, c, 25)
	if want := itemUseFailure(hwanBerserkFailure); !sentFrame(out.Frames, want.Frames[0]) {
		t.Fatalf("in Berserk = %+v", out.Frames)
	}
	c.NativeBodyStatus, rt.BerserkLooks = 0, false
	if out = useLook(rt, c, 25); out.DiagnosticRefusal == "" {
		t.Fatalf("switched off = %+v", out.Frames)
	}
	if len(c.ParamJobs) != 0 {
		t.Fatalf("refused uses started %+v", c.ParamJobs)
	}
	for _, item := range c.MissionInventory {
		if item.RefObjID == testPandaScroll && item.StackCount != 2 {
			t.Fatalf("refused uses spent the stack: %d", item.StackCount)
		}
	}
}

func TestBerserkLookRosterTellsEveryoneAndClearsAnEndedLook(t *testing.T) {
	c, rt, clock := berserkLookCharacter(t)
	owner := enterworld.ObjectIDForCharacter(c)
	listed := 0
	sessions := func() []simulation.SessionView {
		listed++
		return []simulation.SessionView{{SessionID: "a", DivisionID: testDivision, CharacterID: c.ID}}
	}
	push := func() []simulation.Frame {
		clock.Advance(time.Duration(berserkLookPushMs) * time.Millisecond)
		return rt.BerserkLookRosterFrames(testDivision, sessions, clock.NowMs())
	}
	if got := push(); got != nil {
		t.Fatalf("roster without a look: %+v", got)
	}
	useLook(rt, c, 25)
	got := push()
	if len(got) != 1 || got[0].Opcode != OpBerserkLook || !bytes.Equal(got[0].Payload, berserkLookFrame(owner, testPandaLook).Payload) {
		t.Fatalf("roster = %+v", got)
	}
	before := listed
	if again := rt.BerserkLookRosterFrames(testDivision, sessions, clock.NowMs()); again != nil || listed != before {
		t.Fatalf("off-pace roster %+v listed the sessions %d times", again, listed-before)
	}
	clock.Advance(time.Hour)
	if got = push(); len(got) != 1 || !bytes.Equal(got[0].Payload, berserkLookFrame(owner, 0).Payload) {
		t.Fatalf("ended roster = %+v", got)
	}
	if got = push(); got != nil {
		t.Fatalf("settled roster = %+v", got)
	}
}
