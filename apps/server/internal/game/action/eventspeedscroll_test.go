/*
===========================================================================

eventspeedscroll_test.go - the event Moving Speed Scroll beside the free one

The build gives the event scroll the additive speed word (hst3) at 25% and a
casting state of its own (scripts/content/event_speed_scroll_import.py). The
rows here are synthetic, in the shape of the shipped speed scrolls with that
change made.

===========================================================================
*/
package action

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
)

const (
	freeScroll       = "ITEM_ETC_SPEED_UP_BASIC"
	freeScrollSlot   = 21
	eventScroll      = "ITEM_ETC_E051123_SPEED_UP_SCROLL"
	eventScrollSlot  = 22
	ordinarySpeedTag = 0x68737465 // hste
	additiveSpeedTag = 0x68737433 // hst3
	speedState       = 6          // every ordinary speed buff
	eventScrollState = 255

	// untilRepeat is past every item cooldown and within the hour.
	untilRepeat = 5 * time.Minute
	// sameEffectRunning is the skill refusal 0x300c, as every speed scroll's repeat gets it.
	sameEffectRunning = byte(0x0c)

	plainRun = float32(50)
	freeRun  = float32(100) // +100%
	eventRun = float32(62.5)
	bothRun  = float32(125) // +150%
)

/*
================
speedScrollRow

One speed scroll's skill row: an instant item skill whose buff (cbuf) lasts
an hour (dura), carries one speed word and holds one casting state.
================
*/
func speedScrollRow(id, group uint32, item string, state, speedTag, percent uint32) string {
	fields := make([]string, 118)
	for i := range fields {
		fields[i] = "0"
	}
	code := strings.Replace(item, "ITEM_", "SKILL_", 1)
	fields[0], fields[1], fields[2] = "1", strconv.FormatUint(uint64(id), 10), strconv.FormatUint(uint64(group), 10)
	fields[3], fields[4], fields[5] = code+"_01", "x", code
	fields[7], fields[8], fields[14], fields[34], fields[47] = "1", "1", "1000", "1", "3"
	fields[18] = strconv.FormatUint(uint64(state), 10)
	for _, column := range []int{50, 51, 57, 58, 59, 60} {
		fields[column] = "255"
	}
	fields[61], fields[62], fields[63], fields[64], fields[65], fields[68] = "x.ddj", "SN_X", "xxx", "SN_X_TT_DESC", "xxx", "3"
	const cbuf, dura, hour = 0x63627566, 0x64757261, 3600000
	for i, word := range []uint32{cbuf, dura, hour, speedTag, percent} {
		fields[69+i] = strconv.FormatUint(uint64(word), 10)
	}
	return strings.Join(fields, "\t")
}

/*
================
speedScrollRuntime

A character holding both scrolls, and the function that uses one of
them and says whether the server took it and,
when it refused, with which code.
================
*/
func speedScrollRuntime(t *testing.T) (*Runtime, *enterworld.Character, *fakeClock, func(slot byte) (used bool, code byte)) {
	t.Helper()
	dir := t.TempDir()
	rows := speedScrollRow(31107, 872, freeScroll, speedState, ordinarySpeedTag, 100) + "\n" +
		speedScrollRow(3966, 363, eventScroll, eventScrollState, additiveSpeedTag, 25) + "\n"
	for name, text := range map[string]string{"skilldata.txt": "shard_a.txt\n", "shard_a.txt": rows} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	items := staticItemSource{}
	character := testCharacter()
	character.MissionInventory = nil
	for slot, item := range map[uint8]string{freeScrollSlot: freeScroll, eventScrollSlot: eventScroll} {
		ref := &enterworld.ItemRef{RefObjID: 24000 + uint32(slot), Codename: item, TypeIDs: [4]int64{3, 3, 13, 1},
			AssociatedSkillCodename: strings.Replace(item, "ITEM_", "SKILL_", 1) + "_01",
			NativeFields:            enterworld.NewNativeFields(map[string]float64{"maxStack": 50, "canUse": 1})}
		items[item] = ref
		character.MissionInventory = append(character.MissionInventory,
			enterworld.InventoryRow{Slot: int64(slot), RefObjID: ref.RefObjID, Codename: item, TypeFlags: ref.TypeFlags(), StackCount: 2})
	}
	rt, clock := newTestRuntime(character, items)
	rt.deps.(*enterworld.Deps).Skills = enterworld.NewTextdataSkills(dir)
	use := func(slot byte) (used bool, code byte) {
		flags := items[freeScroll].TypeFlags()
		result := rt.HandleItemUse(testDivision, character, []byte{slot, byte(flags), byte(flags >> 8)})
		if len(result.Frames) == 0 {
			return false, 0
		}
		answer := result.Frames[0].Payload
		return answer[0] == 1, answer[1]
	}
	return rt, character, clock, use
}

/*
================
TestEventSpeedScrollAddsToTheFreeOne

In either order both scrolls run and count. As an ordinary speed buff the
event scroll was refused beside the free one. A second event scroll is
refused while the first runs, with the message the others give.
================
*/
func TestEventSpeedScrollAddsToTheFreeOne(t *testing.T) {
	for name, steps := range map[string][2]struct {
		slot byte
		run  float32
	}{
		"free first":  {{freeScrollSlot, freeRun}, {eventScrollSlot, bothRun}},
		"event first": {{eventScrollSlot, eventRun}, {freeScrollSlot, bothRun}},
	} {
		t.Run(name, func(t *testing.T) {
			rt, character, clock, use := speedScrollRuntime(t)
			if _, run := worldSpeeds(rt, character); run != plainRun {
				t.Fatalf("run speed %v before any scroll, want %v", run, plainRun)
			}
			for _, step := range steps {
				if used, _ := use(step.slot); !used {
					t.Fatalf("slot %d refused", step.slot)
				}
				if _, run := worldSpeeds(rt, character); run != step.run {
					t.Fatalf("run speed %v after slot %d, want %v", run, step.slot, step.run)
				}
			}
			clock.Advance(untilRepeat)
			for _, slot := range []byte{eventScrollSlot, freeScrollSlot} {
				if used, code := use(slot); used || code != sameEffectRunning {
					t.Fatalf("repeat of slot %d: used %v, code %d, want refusal %d", slot, used, code, sameEffectRunning)
				}
			}
			for _, row := range character.MissionInventory {
				if row.StackCount != 1 {
					t.Fatalf("%s has %d left of 2, want 1", row.Codename, row.StackCount)
				}
			}
			if _, run := worldSpeeds(rt, character); run != bothRun {
				t.Fatalf("run speed %v after the refused repeats, want %v", run, bothRun)
			}
			if len(character.TimedSkillJobs) != 2 {
				t.Fatalf("%d timed jobs would survive a logout, want both", len(character.TimedSkillJobs))
			}
		})
	}
}
