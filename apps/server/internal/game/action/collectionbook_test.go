/*
===========================================================================

collectionbook_test.go - the Collection Book's item use and entry frame

The native rules are research/findings/forgotten-world-collection-book-v1188.md,
sections 1 to 3. Every path is gated on SRO_CAP110_TEMPLE; off is the
native game, with no family, no frame and nothing consumed.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

// The first TOGUI talisman: theme 1, slot 1 in collectionbook_item.txt.
const collectionBookTalisman = "ITEM_TALISMAN_TOGUI_RED_TEARS"

/*
================
collectionBookFixture

A character holding the talisman in bag slot 21, two of the stack. The
reference is native (3/3/12/5) and usable in every country, so no
generic gate answers before the book's own arm.
================
*/
func collectionBookFixture(t *testing.T, stack int64) (*enterworld.Character, staticItemSource, []byte) {
	t.Helper()
	c := testCharacter()
	ref := &enterworld.ItemRef{
		RefObjID: 9300, Codename: collectionBookTalisman, TypeIDs: collectionBookTypeIDs,
		Country:      3,
		ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1}),
	}
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 21, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: stack,
	})
	body := wire.NewWriter(3).U8(21).U16(ref.TypeFlags()).Payload()
	return c, staticItemSource{ref.Codename: ref}, body
}

/*
================
TestCollectionBookAdmission

The talisman reaches its family only with SRO_CAP110_TEMPLE on; off is
the native game's unsupported family.
================
*/
func TestCollectionBookAdmission(t *testing.T) {
	ref := &enterworld.ItemRef{Codename: collectionBookTalisman, TypeIDs: collectionBookTypeIDs}
	t.Setenv(monster.EnvCap110Temple, "")
	if got := admittedItemUseFamily(ref); got != itemUseUnsupported {
		t.Fatalf("switch off: family %d, want unsupported", got)
	}
	t.Setenv(monster.EnvCap110Temple, "on")
	if got := admittedItemUseFamily(ref); got != itemUseCollectionBook {
		t.Fatalf("switch on: family %d, want the book", got)
	}
}

/*
================
TestCollectionBookRegistersAndConsumesOne

A first use sets the slot bit, spends one of the stack, replies with the
ordinary item-use success and then the new state's snapshot.
================
*/
func TestCollectionBookRegistersAndConsumesOne(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	c, items, body := collectionBookFixture(t, 2)
	rt, _ := newTestRuntime(c, items)

	result := rt.HandleItemUse(testDivision, c, body)
	if len(result.Frames) < 2 || result.Frames[0].Opcode != wire.OpItemUseResponse ||
		!bytes.Equal(result.Frames[0].Payload, wire.EncodeItemUseSuccess(21, 1, wire.PackTypeFlags(3, 3, 12, 5))) {
		t.Fatalf("success reply: %+v", result.Frames)
	}
	last := result.Frames[len(result.Frames)-1]
	if last.Opcode != wire.OpCollectionBookSnapshot ||
		!bytes.Equal(last.Payload, wire.EncodeCollectionBookSnapshot(map[uint32]uint32{collectionbook.ThemeToguiRedBlood: 1})) {
		t.Fatalf("snapshot: %+v", last)
	}
	if c.CollectionBook[collectionbook.ThemeToguiRedBlood] != 1 {
		t.Fatalf("book %#x, want theme 1 slot 1", c.CollectionBook)
	}
	if len(c.MissionInventory) != 2 || c.MissionInventory[1].Slot != 21 || c.MissionInventory[1].StackCount != 1 {
		t.Fatalf("inventory %+v, want one left in slot 21", c.MissionInventory)
	}
}

/*
================
TestCollectionBookAlreadyRegisteredIsRefusedAndKept

The same talisman again answers 0x1818 (its low byte 0x18), consumes
nothing and sends no snapshot.
================
*/
func TestCollectionBookAlreadyRegisteredIsRefusedAndKept(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	c, items, body := collectionBookFixture(t, 2)
	rt, _ := newTestRuntime(c, items)
	if result := rt.HandleItemUse(testDivision, c, body); len(result.Frames) == 0 {
		t.Fatalf("first use: %+v", result.Frames)
	}
	remaining := c.MissionInventory[1].StackCount

	second := rt.HandleItemUse(testDivision, c, body)
	// The reply's notice byte is the low byte of the native 0x1818 word,
	// as the Hole's 0x184b travels as 0x4b (EncodeItemUseError).
	if len(second.Frames) != 1 || second.Frames[0].Opcode != wire.OpItemUseResponse ||
		!bytes.Equal(second.Frames[0].Payload, []byte{0x02, 0x18}) {
		t.Fatalf("duplicate reply: %+v, want 02 18", second.Frames)
	}
	if c.MissionInventory[1].StackCount != remaining {
		t.Fatalf("duplicate spent an item: %d, want %d", c.MissionInventory[1].StackCount, remaining)
	}
}

/*
================
TestCollectionBookUnknownCodenameIsRefused

A 3/3/12/5 item the book does not name answers error 2 and is kept.
================
*/
func TestCollectionBookUnknownCodenameIsRefused(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	c, items, _ := collectionBookFixture(t, 1)
	unknown := *items[collectionBookTalisman]
	unknown.Codename = "ITEM_TALISMAN_NOT_IN_THE_BOOK"
	c.MissionInventory[1].Codename = unknown.Codename
	c.MissionInventory[1].RefObjID = unknown.RefObjID
	items[unknown.Codename] = &unknown
	body := wire.NewWriter(3).U8(21).U16(unknown.TypeFlags()).Payload()
	rt, _ := newTestRuntime(c, items)

	result := rt.HandleItemUse(testDivision, c, body)
	if len(result.Frames) != 1 || !bytes.Equal(result.Frames[0].Payload, wire.EncodeItemUseError(collectionBookUnknownItem)) {
		t.Fatalf("unknown codename reply: %+v", result.Frames)
	}
	if len(c.CollectionBook) != 0 || len(c.MissionInventory) != 2 || c.MissionInventory[1].StackCount != 1 {
		t.Fatalf("refusal changed the book or the bag: %#x %+v", c.CollectionBook, c.MissionInventory)
	}
}

/*
================
TestCollectionBookEntryFrameFollowsTheSwitch

Enter-world carries the snapshot only with SRO_CAP110_TEMPLE on.
================
*/
func TestCollectionBookEntryFrameFollowsTheSwitch(t *testing.T) {
	c := testCharacter()
	c.CollectionBook = map[uint32]uint32{collectionbook.ThemeWreckBlameSea: 0x80}
	rt, _ := newTestRuntime(c, testItems())

	t.Setenv(monster.EnvCap110Temple, "on")
	if !entryHasOpcode(rt.EntryEventFrames(testDivision, c), wire.OpCollectionBookSnapshot) {
		t.Fatal("switch on: enter-world sent no book snapshot")
	}
	t.Setenv(monster.EnvCap110Temple, "")
	if entryHasOpcode(rt.EntryEventFrames(testDivision, c), wire.OpCollectionBookSnapshot) {
		t.Fatal("switch off: enter-world sent a book snapshot")
	}
}

/*
================
TestCollectionBookRegistrationTicksTheThemeQuest

A registration runs the quest lane's inventory updater inside the item-use
transaction and appends its frames to the item-use reply: natively each
successful registration raises quest event 0x3d once the book's DB write
succeeded (the theme-reward quest finding, claim 3.1), so the book bit, the
spent talisman and the quest progress commit together.
================
*/
func TestCollectionBookRegistrationTicksTheThemeQuest(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	c, items, body := collectionBookFixture(t, 1)
	rt, _ := newTestRuntime(c, items)

	hookCalls := 0
	rt.UpdateQuestInventory = func(acted *enterworld.Character) ([]wire.Frame, bool) {
		hookCalls++
		if acted != c {
			t.Fatal("the updater must receive the acting character")
		}
		return []wire.Frame{{Opcode: 0x31ED, Payload: []byte{2, 0, 0, 0, 0}}}, true
	}

	result := rt.HandleItemUse(testDivision, c, body)
	// The ordinary item-use reply and the book snapshot come first, then the
	// generic item-use finish frames every use carries; the quest lane's
	// updater frame follows them (the assertion is the order and the one call,
	// not the finish frames' own opcodes).
	snapshot, progress := -1, -1
	for i, frame := range result.Frames {
		switch frame.Opcode {
		case wire.OpCollectionBookSnapshot:
			snapshot = i
		case 0x31ED:
			progress = i
		}
	}
	if snapshot < 0 || progress < 0 || progress < snapshot || hookCalls != 1 {
		t.Fatalf("frames = %+v with %d updater call(s), want the snapshot then the quest update", result.Frames, hookCalls)
	}
	if c.CollectionBook[collectionbook.ThemeToguiRedBlood] != 1 {
		t.Fatalf("book %#x, want theme 1 slot 1", c.CollectionBook)
	}
}

/*
================
TestCollectionBookDuplicateRunsNoQuestUpdater

The 0x1818 refusal is not a registration, so it raises no quest event.
================
*/
func TestCollectionBookDuplicateRunsNoQuestUpdater(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	c, items, body := collectionBookFixture(t, 2)
	rt, _ := newTestRuntime(c, items)
	if result := rt.HandleItemUse(testDivision, c, body); len(result.Frames) == 0 {
		t.Fatalf("first use: %+v", result.Frames)
	}

	hookCalls := 0
	rt.UpdateQuestInventory = func(*enterworld.Character) ([]wire.Frame, bool) {
		hookCalls++
		return []wire.Frame{{Opcode: 0x31ED, Payload: []byte{2, 0, 0, 0, 0}}}, true
	}
	if result := rt.HandleItemUse(testDivision, c, body); len(result.Frames) != 1 {
		t.Fatalf("duplicate reply: %+v", result.Frames)
	}
	if hookCalls != 0 {
		t.Fatalf("a refused duplicate ran the updater %d time(s)", hookCalls)
	}
}

/*
================
entryHasOpcode

Whether an enter-world seed list carries one opcode.
================
*/
func entryHasOpcode(packets []enterworld.Packet, opcode uint16) bool {
	for _, packet := range packets {
		if packet.NativeOpcode == opcode {
			return true
		}
	}
	return false
}
