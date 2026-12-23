/*
===========================================================================

sockets_test.go - socket alchemy through its request handler (#3911)

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
)

const (
	socketTestStone = 3
	socketTestMaker = 4
	socketTestRondo = 5
	socketStoneSlot = 31
	socketMakerSlot = 32
	socketRondoSlot = 33
	socketTestSkill = 900
)

/*
================
socketRuntime

The alchemy fixture's weapon with a stone of three levels and both tools.
================
*/
func socketRuntime(t *testing.T) (*Runtime, *enterworld.Character, uint8) {
	t.Helper()
	rt, c := alchemyRuntime()
	add := func(id uint32, slot int64, name string, ref alchemy.Reference) {
		ref.ID, ref.Name = id, name
		rt.Alchemy.Items[name] = ref
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: id, Codename: name, TypeFlags: ref.Flags, StackCount: 2})
	}
	add(socketTestStone, socketStoneSlot, "stone", alchemy.Reference{Flags: wire.PackTypeFlags(3, 3, 11, 8), Class: 1, Params: [5]uint32{0, 1}, StoneSkills: []string{"A", "B", "C"}})
	add(socketTestMaker, socketMakerSlot, "maker", alchemy.Reference{Flags: wire.PackTypeFlags(3, 3, 11, 10)})
	add(socketTestRondo, socketRondoSlot, "rondo", alchemy.Reference{Flags: wire.PackTypeFlags(3, 3, 11, 9)})
	weapon := c.MissionInventory[0]
	ref := rt.Alchemy.Items[weapon.Codename]
	ref.SocketCount = 3
	rt.Alchemy.Items[weapon.Codename] = ref
	rules, err := rt.Alchemy.LoadSocketRules(func(codename string) (uint32, bool) {
		return socketTestSkill + uint32(codename[0]), true
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Alchemy.Sockets = rules
	return rt, c, uint8(weapon.Slot)
}

/*
================
socketRow
================
*/
func socketRow(c *enterworld.Character, slot uint8) enterworld.InventoryRow {
	for _, row := range c.MissionInventory {
		if row.Slot == int64(slot) {
			return row
		}
	}
	return enterworld.InventoryRow{}
}

/*
================
lastSocketAnswer
================
*/
func lastSocketAnswer(t *testing.T, frames []wire.Frame) []byte {
	t.Helper()
	for _, frame := range frames {
		if frame.Opcode == alchemy.OpSocketResult {
			return frame.Payload
		}
	}
	t.Fatalf("no socket answer in %+v", frames)
	return nil
}

/*
================
TestSocketMakeFillAndClear

The whole life of a socket, with the timed insertion between, and the item
record that carries it back to the owner and to disk.
================
*/
func TestSocketMakeFillAndClear(t *testing.T) {
	rt, c, slot := socketRuntime(t)
	now := time.UnixMilli(1_000_000)
	rt.Now = func() time.Time { return now }
	made := rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketMake, 8, slot, 1})
	answer := lastSocketAnswer(t, made)
	if !bytes.Equal(answer[:3], []byte{1, alchemy.SocketMake, slot}) || !bytes.Equal(made[0].Payload, []byte{socketMakerSlot, 8, 1, 0}) {
		t.Fatalf("make: %+v", made)
	}
	if frames := rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketInsert, 9, slot, socketStoneSlot, 1}); frames != nil {
		t.Fatalf("a good start answered %+v", frames)
	}
	key := compoundKey{testDivision, c.Name}
	var done []wire.Frame
	for second := 1; second <= 4; second++ {
		if done != nil {
			t.Fatalf("completed at second %d", second-1)
		}
		now = now.Add(time.Second)
		done = rt.advanceCompoundJob(key, now.UnixMilli())
	}
	want := domain.ItemSockets{1: {Made: true, Stone: socketTestStone, Level: 1, Skill: socketTestSkill + 'A'}}
	row := socketRow(c, slot)
	if lastSocketAnswer(t, done)[1] != alchemy.SocketInsert || row.Sockets != want || socketRow(c, socketStoneSlot).StackCount != 1 {
		t.Fatalf("fill: %+v row %+v", done, row)
	}
	saved, err := json.Marshal(row)
	var loaded enterworld.InventoryRow
	if err != nil || json.Unmarshal(saved, &loaded) != nil || loaded.Sockets != want {
		t.Fatalf("saved %s, %v", saved, err)
	}
	cleared := rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketErase, 10, slot, 1})
	if lastSocketAnswer(t, cleared)[0] != 1 || socketRow(c, slot).Sockets != (domain.ItemSockets{1: {Made: true}}) {
		t.Fatalf("clear: %+v", cleared)
	}
}

/*
================
TestSocketInsertionStops

A cancel, a death and a swapped stone each end the wait with nothing used.
================
*/
func TestSocketInsertionStops(t *testing.T) {
	stopped := []byte{1, 1, 9}
	cases := map[string]struct {
		interrupt func(*Runtime, *enterworld.Character) []wire.Frame
		want      []byte
	}{
		"cancel": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			return rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketCancel, 9})
		}, stopped},
		"death": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			dead := int64(0)
			c.CurrentHP = &dead
			return nil
		}, stopped},
		"stone moved away": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			for i := range c.MissionInventory {
				if c.MissionInventory[i].Slot == socketStoneSlot {
					c.MissionInventory[i].Slot = socketStoneSlot + 20
				}
			}
			return nil
		}, []byte{2, alchemy.SocketInsert, 0x08, 0x6c}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c, slot := socketRuntime(t)
			now := time.UnixMilli(1_000_000)
			rt.Now = func() time.Time { return now }
			for i := range c.MissionInventory {
				if c.MissionInventory[i].Slot == int64(slot) {
					c.MissionInventory[i].Sockets[0].Made = true
				}
			}
			rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketInsert, 9, slot, socketStoneSlot, 0})
			frames := tc.interrupt(rt, c)
			for range 5 {
				now = now.Add(time.Second)
				frames = append(frames, rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, now.UnixMilli())...)
			}
			if answer := lastSocketAnswer(t, frames); !bytes.Equal(answer, tc.want) {
				t.Fatalf("answer %x, want %x", answer, tc.want)
			}
			if row := socketRow(c, slot); row.Sockets[0].Stone != 0 {
				t.Fatalf("a stopped insertion filled the socket: %+v", row)
			}
		})
	}
}

/*
================
TestSocketRequestsRefused
================
*/
func TestSocketRequestsRefused(t *testing.T) {
	rt, c, slot := socketRuntime(t)
	for _, payload := range [][]byte{nil, {3}, {3, 9, slot, 0}, {2, 9, slot, socketStoneSlot}, {5, 1}, {1, 9, 0}} {
		if frames := rt.HandleSocketAlchemy(testDivision, c, payload); frames != nil {
			t.Errorf("malformed %x answered %+v", payload, frames)
		}
	}
	if answer := lastSocketAnswer(t, rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketInsert, 9, slot, socketStoneSlot, 0})); !bytes.Equal(answer, []byte{2, alchemy.SocketInsert, 0x0d, 0x6c}) {
		t.Errorf("a stone without a socket: %x", answer)
	}
	rt.Alchemy.Sockets = nil
	if frames := rt.HandleSocketAlchemy(testDivision, c, []byte{alchemy.SocketMake, 8, slot, 0}); frames != nil {
		t.Errorf("switch off answered %+v", frames)
	}
}

/*
================
TestPublishedSocketStones

The entry blob lists each loaded stone with its levels' skills, and nothing
with the setting off.
================
*/
func TestPublishedSocketStones(t *testing.T) {
	rt, _, _ := socketRuntime(t)
	stones := rt.PublishedSocketStones()
	if len(stones) != 1 || stones[0].RefObjID != socketTestStone || len(stones[0].Skills) != 3 {
		t.Fatalf("published %+v", stones)
	}
	for _, listed := range [][]enterworld.SocketStonePublication{stones, nil} {
		blob, err := json.Marshal(&enterworld.BootstrapResult{NativeResult: 1, Character: &enterworld.Character{Name: "keeper", AccountID: "a"},
			LocalPlayerEntry: &enterworld.LocalPlayerEntry{RaceKey: enterworld.RaceKeyChina}, SocketStones: listed})
		if err != nil {
			t.Fatal(err)
		}
		if got := bytes.Contains(blob, []byte(`"socketStones":[{"refObjId":3`)); got != (listed != nil) || listed == nil && bytes.Contains(blob, []byte("socketStones")) {
			t.Fatalf("%d stones: the blob lists them %v", len(listed), got)
		}
	}
	rt.Alchemy.Sockets = nil
	if rt.PublishedSocketStones() != nil {
		t.Fatal("stones published with the setting off")
	}
}
