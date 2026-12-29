/*
===========================================================================

awaken_test.go - Awaken Stone upgrades through their request handler (#4574)

===========================================================================
*/
package action

import (
	"bytes"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
)

const (
	awakenTestStone  = 703
	awakenTestResult = 704
	awakenStoneSlot  = 31
	awakenTestSecs   = 4
)

/*
================
awakenRuntime

The alchemy fixture's weapon as 11th degree gear, its upgrade and a stack of
two stones.
================
*/
func awakenRuntime(t *testing.T) (*Runtime, *enterworld.Character, uint8) {
	t.Helper()
	rt, c := alchemyRuntime()
	weapon := &c.MissionInventory[0]
	weapon.Plus = 5
	ref := rt.Alchemy.Items[weapon.Codename]
	ref.Class = 31
	rt.Alchemy.Items[weapon.Codename] = ref
	rt.Alchemy.Items["next"] = alchemy.Reference{ID: awakenTestResult, Name: "next", Flags: weapon.TypeFlags, Class: 34}
	stone := alchemy.Reference{ID: awakenTestStone, Name: "stone", Flags: wire.PackTypeFlags(3, 3, 11, 14), Params: [5]uint32{11, 1, 6 << 24}}
	rt.Alchemy.Items["stone"] = stone
	slot := weapon.Slot
	table := []byte("1\t" + strconv.FormatUint(uint64(weapon.RefObjID), 10) + "\t7\t" + strconv.Itoa(awakenTestResult) + "\t0")
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: awakenStoneSlot, RefObjID: stone.ID, Codename: stone.Name, TypeFlags: stone.Flags, StackCount: 2})
	dir := t.TempDir()
	for name, text := range map[string][]byte{"refupgradeequipitem.txt": table, "refitemupgradenreinforceratio.txt": []byte("1\tmagic\t1\tordinary\t30")} {
		if err := os.WriteFile(filepath.Join(dir, name), text, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	rules, err := rt.Alchemy.LoadAwakenRules(dir)
	if err != nil {
		t.Fatal(err)
	}
	rt.Alchemy.Awaken = rules
	return rt, c, uint8(slot)
}

/*
================
awakenAnswers
================
*/
func awakenAnswers(frames []wire.Frame) [][]byte {
	var out [][]byte
	for _, frame := range frames {
		if frame.Opcode == alchemy.OpAwakenResult {
			out = append(out, frame.Payload)
		}
	}
	return out
}

/*
================
TestAwakenRunsAndCommits

Nothing for three seconds, then the new item and one stone less.
================
*/
func TestAwakenRunsAndCommits(t *testing.T) {
	for name, tc := range map[string]struct {
		roll, ref uint32
		plus      int64
	}{"success": {29, awakenTestResult, 0}, "failure": {30, 0, 5}} {
		t.Run(name, func(t *testing.T) {
			rt, c, slot := awakenRuntime(t)
			if tc.ref == 0 {
				tc.ref = c.MissionInventory[0].RefObjID
			}
			now := time.UnixMilli(1_000_000)
			rt.Now = func() time.Time { return now }
			rt.AlchemyRoll = func() (uint32, error) { return tc.roll, nil }
			if frames := rt.HandleAwakening(testDivision, c, []byte{1, 0x14, 2, slot, awakenStoneSlot}); frames != nil {
				t.Fatalf("a good start answered %+v", frames)
			}
			var answers [][]byte
			for second := 1; second <= awakenTestSecs; second++ {
				if len(answers) != 0 {
					t.Fatalf("completed at second %d", second-1)
				}
				now = now.Add(time.Second)
				answers = awakenAnswers(rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, now.UnixMilli()))
			}
			if len(answers) != 1 || !bytes.Equal(answers[0][:7], []byte{1, 0x14, 1, 1, awakenStoneSlot, 1, 0}) {
				t.Fatalf("answers %x", answers)
			}
			row := socketRow(c, slot)
			if row.RefObjID != tc.ref || int64(row.Plus) != tc.plus || socketRow(c, awakenStoneSlot).StackCount != 1 {
				t.Fatalf("bag %+v", c.MissionInventory)
			}
			if _, busy := rt.compoundJob(compoundKey{testDivision, c.Name}); busy {
				t.Error("the finished upgrade still holds the slot")
			}
		})
	}
}

/*
================
TestAwakenStops

What ends the wait uses nothing.
================
*/
func TestAwakenStops(t *testing.T) {
	stopped, refused := []byte{1, 0x14, 2}, []byte{2, 0x14, 0x03, 0x9c}
	cases := map[string]struct {
		interrupt func(*Runtime, *enterworld.Character) []wire.Frame
		want      []byte
	}{
		"cancel": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			return rt.HandleAwakening(testDivision, c, []byte{2, 0x14})
		}, stopped},
		"death": {func(_ *Runtime, c *enterworld.Character) []wire.Frame {
			dead := int64(0)
			c.CurrentHP = &dead
			return nil
		}, stopped},
		"another item in the slot": {func(_ *Runtime, c *enterworld.Character) []wire.Frame {
			c.MissionInventory[0].Plus = 6
			return nil
		}, refused},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c, slot := awakenRuntime(t)
			now := time.UnixMilli(1_000_000)
			rt.Now = func() time.Time { return now }
			rt.HandleAwakening(testDivision, c, []byte{1, 0x14, 2, slot, awakenStoneSlot})
			frames := tc.interrupt(rt, c)
			for range awakenTestSecs + 1 {
				now = now.Add(time.Second)
				frames = append(frames, rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, now.UnixMilli())...)
			}
			if answers := awakenAnswers(frames); len(answers) != 1 || !bytes.Equal(answers[0], tc.want) {
				t.Fatalf("answers %x, want %x", answers, tc.want)
			}
			if socketRow(c, awakenStoneSlot).StackCount != 2 || socketRow(c, slot).RefObjID == awakenTestResult {
				t.Fatalf("bag %+v", c.MissionInventory)
			}
		})
	}
}

/*
================
TestAwakenRequestsRefused

A bad start is refused at once, a second start while one runs is ignored, a
stop leaves other alchemy alone, and the setting off answers nothing.
================
*/
func TestAwakenRequestsRefused(t *testing.T) {
	rt, c, slot := awakenRuntime(t)
	start := []byte{1, 0x14, 2, slot, awakenStoneSlot}
	if answers := awakenAnswers(rt.HandleAwakening(testDivision, c, []byte{1, 0x14, 2, slot, slot})); len(answers) != 1 || answers[0][0] != 2 {
		t.Errorf("an item as its own stone: %x", answers)
	}
	key := compoundKey{testDivision, c.Name}
	rt.storeCompoundJob(key, compoundJob{character: c, socket: &alchemy.SocketRequest{}})
	if frames := rt.HandleAwakening(testDivision, c, []byte{2, 0x14}); frames != nil {
		t.Errorf("stopped another alchemy: %+v", frames)
	}
	if frames := rt.HandleAwakening(testDivision, c, start); frames != nil {
		t.Errorf("a start during another alchemy answered %+v", frames)
	}
	if job, busy := rt.compoundJob(key); !busy || job.socket == nil {
		t.Error("the other alchemy lost its slot")
	}
	rt.clearCompoundJob(key)
	if !rt.AwakenStonesOn() {
		t.Error("the page is not offered")
	}
	rt.Alchemy.Awaken = nil
	if frames := rt.HandleAwakening(testDivision, c, start); frames != nil || rt.AwakenStonesOn() {
		t.Errorf("switch off answered %+v", frames)
	}
}
