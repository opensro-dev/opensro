/*
===========================================================================

halloween_test.go - the Halloween exchange, drop and cleanup behaviour

Every refusal is checked against an untouched bag, and the same cases
run with the event off, where the whole event must be invisible.

===========================================================================
*/
package action

import (
	"bytes"
	"fmt"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
halloweenTestItems

The retail refs the exchange and drop resolve: the box (3862), one
scroll, one grain potion and one avatar piece.
================
*/
func halloweenTestItems() staticItemSource {
	items := testItems()
	etc := func(refObjID uint32, codename string, maxStack float64) *enterworld.ItemRef {
		return &enterworld.ItemRef{
			RefObjID: refObjID, Codename: codename, TypeIDs: [4]int64{3, 3, 9, 0},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": maxStack}),
		}
	}
	items[progression.HalloweenBoxCodename] = etc(3862, progression.HalloweenBoxCodename, 50)
	items["ITEM_ETC_E051123_EVATION_SCROLL"] = etc(6098, "ITEM_ETC_E051123_EVATION_SCROLL", 50)
	items["ITEM_ETC_HP_SPOTION_01"] = etc(9, "ITEM_ETC_HP_SPOTION_01", 50)
	items["ITEM_MALL_AVATAR_M_HALLOWEEN"] = &enterworld.ItemRef{
		RefObjID: 23438, Codename: "ITEM_MALL_AVATAR_M_HALLOWEEN", TypeIDs: [4]int64{3, 1, 13, 0},
	}
	items["ITEM_ETC_E071030_M_EGHEAD"] = &enterworld.ItemRef{
		RefObjID: 23455, Codename: "ITEM_ETC_E071030_M_EGHEAD", TypeIDs: [4]int64{3, 1, 13, 0},
		NameStrID:    "SN_ITEM_ETC_E050526_M_EGHEAD",
		NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 1, "canTrade": 1, "canSell": 1, "canBorrow": 255}),
		CanDrop:      true, CanDropOnDeath: true,
	}
	items["ITEM_ETC_E071030_W_EGHEAD"] = &enterworld.ItemRef{
		RefObjID: 23459, Codename: "ITEM_ETC_E071030_W_EGHEAD", TypeIDs: [4]int64{3, 1, 13, 0},
		NameStrID:    "SN_ITEM_ETC_E050526_W_EGHEAD",
		NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 1, "canTrade": 1, "canSell": 1, "canBorrow": 255}),
		CanDrop:      true, CanDropOnDeath: true,
	}
	items["ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B"] = etc(3911, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B", 50)
	items["ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_SHIELD_B"] = etc(3912, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_SHIELD_B", 50)
	items["ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ARMOR_B"] = etc(3913, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ARMOR_B", 50)
	items["ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ACCESSARY_B"] = etc(3914, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ACCESSARY_B", 50)
	return items
}

/*
================
halloweenRuntime

A runtime whose event window covers the fixture clock (1970-01-01), so
each test moves the clock or the window, never both.
================
*/
func halloweenRuntime(t *testing.T, c *enterworld.Character, window string) (*Runtime, *fakeClock) {
	t.Helper()
	rt, clock := newTestRuntime(c, halloweenTestItems())
	t.Setenv(progression.EnvHalloweenEvent, "on")
	t.Setenv(progression.EnvHalloweenEventWindow, window)
	rt.Halloween = progression.HalloweenEventFromEnv()
	return rt, clock
}

const halloweenTestWindow = "1970-01-01T00:00:00Z/1970-01-03T00:00:00Z"

func halloweenBoxRow(slot int64, count int64) enterworld.InventoryRow {
	return enterworld.InventoryRow{
		Slot: slot, RefObjID: 3862, Codename: progression.HalloweenBoxCodename,
		TypeFlags: wire.PackTypeFlags(3, 3, 9, 0), StackCount: count,
	}
}

func bagCount(c *enterworld.Character, codename string) int {
	total := 0
	for _, row := range c.MissionInventory {
		if row.Codename == codename {
			total += int(row.StackCount)
		}
	}
	return total
}

func lastDialogue(t *testing.T, frames []wire.Frame) []byte {
	t.Helper()
	if len(frames) == 0 {
		t.Fatal("no frames")
	}
	last := frames[len(frames)-1]
	if last.Opcode != wire.OpNpcDialog {
		t.Fatalf("last frame opcode %#x, want the talk answer", last.Opcode)
	}
	return last.Payload
}

/*
================
TestHalloweenExchangeRefusesAndGrantsByTheTalkLines
================
*/
func TestHalloweenExchangeRefusesAndGrantsByTheTalkLines(t *testing.T) {
	// No box: the no-box line, nothing else.
	c := testCharacter()
	c.MissionInventory = nil
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	frames, err := rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
	if err != nil || len(frames) != 1 ||
		!bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkNoBox)) {
		t.Fatal("no-box exchange", frames, err)
	}

	// One box and a roll at the top of the range's first row: the
	// evasion scroll lands, the box leaves, the granted line closes.
	c = testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 1)}
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	frames, err = rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
	if err != nil || len(frames) < 2 ||
		!bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("granted exchange", frames, err)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 0 || bagCount(c, "ITEM_ETC_E051123_EVATION_SCROLL") != 1 {
		t.Fatal("granted exchange bag", c.MissionInventory)
	}

	// A roll into the grain band pays a stack of twenty, not one.
	c = testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 1)}
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	rt.DropRoll = func() (uint32, error) { return 19660, nil } // roll 60 of 100: the HP potion band (56, 63]
	frames, err = rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
	if err != nil || bagCount(c, "ITEM_ETC_HP_SPOTION_01") != 20 ||
		!bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("grain exchange", frames, err, c.MissionInventory)
	}
}

/*
================
TestHalloweenExchangeSpendsEveryBox

One click turns the whole bag of boxes into gifts and the banner counts
them; a bag that fills part way keeps the remaining boxes and says so.
================
*/
func TestHalloweenExchangeSpendsEveryBox(t *testing.T) {
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 3), halloweenBoxRow(21, 2)}
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	frames, err := rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("exchange all", frames, err)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 0 || bagCount(c, "ITEM_ETC_E051123_EVATION_SCROLL") != 5 {
		t.Fatal("exchange all bag", c.MissionInventory)
	}
	if !bytes.Equal(frames[len(frames)-2].Payload, chat.EncodeChatNotice(fmt.Sprintf(exchangeNamedBanner, "5 ITEM_ETC_E051123_EVATION_SCROLL"))) {
		t.Fatal("exchange all banner", frames)
	}

	// One free row holds fifty scrolls: the run stops there, the other
	// boxes stay and the banner names them.
	c = testCharacter()
	c.MissionInventory = nil
	potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(inventory.BagEnd(c))-1; slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename,
			TypeFlags: potion.TypeFlags(), StackCount: 50,
		})
	}
	c.MissionInventory[0] = halloweenBoxRow(c.MissionInventory[0].Slot, 60)
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	frames, err = rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("partial exchange", frames, err)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 10 || bagCount(c, "ITEM_ETC_E051123_EVATION_SCROLL") != 50 {
		t.Fatal("partial exchange bag", c.MissionInventory)
	}
	if !bytes.Equal(frames[len(frames)-2].Payload, chat.EncodeChatNotice(fmt.Sprintf(halloweenGiftsLeftBanner, 50, 10))) {
		t.Fatal("partial exchange banner", frames)
	}
}

/*
================
TestHalloweenExchangeFullBagRefusesBeforeTouchingTheBox
================
*/
func TestHalloweenExchangeFullBagRefusesBeforeTouchingTheBox(t *testing.T) {
	c := testCharacter()
	c.MissionInventory = nil
	potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
	end := inventory.BagEnd(c)
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(end); slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename,
			TypeFlags: potion.TypeFlags(), StackCount: 50,
		})
	}
	// The box rides in the equipment band's shadow: move one filler row
	// out and put the box in its place so the bag is exactly full.
	c.MissionInventory[0] = halloweenBoxRow(c.MissionInventory[0].Slot, 1)
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	frames, err := rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
	if err != nil || len(frames) != 1 ||
		!bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkBagFull)) {
		t.Fatal("full-bag exchange", frames, err)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 1 {
		t.Fatal("full-bag refusal touched the box", c.MissionInventory)
	}
}

/*
================
TestHalloweenEventIsInvisibleWhileOffOrAway
================
*/
func TestHalloweenEventIsInvisibleWhileOffOrAway(t *testing.T) {
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 2)}

	// The zero value (no env read at all): no option, an erroring
	// exchange, no cleanup, and the bag is untouched.
	rt, _ := newTestRuntime(c, halloweenTestItems())
	if options := rt.HalloweenTalkOptions(halloweenSoOkCodename, c); len(options) != 0 {
		t.Fatal("options offered with the event off")
	}
	if _, err := rt.ExchangeHalloweenBox(c, halloweenSoOkCodename); err == nil {
		t.Fatal("exchange ran with the event off")
	}
	if rt.RemoveExpiredHalloweenBoxes(c) || bagCount(c, progression.HalloweenBoxCodename) != 2 {
		t.Fatal("cleanup ran with no window configured")
	}

	// On, inside the window: So-ok offers the exchange row, the four
	// helmets of the (default male) fixture's sex and the four Elixirs;
	// others do not.
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	options := rt.HalloweenTalkOptions(halloweenSoOkCodename, c)
	if len(options) != 9 {
		t.Fatal("halloween talk options", options)
	}
	option := options[0]
	if !option.Immediate || option.TitleSymbol != halloweenTalkOption || option.PromptSymbol != halloweenTalkPrompt {
		t.Fatal("halloween exchange row", option)
	}
	if options[1].Codename != HalloweenPrizeServicePrefix+"ITEM_ETC_E071030_M_EGHEAD" ||
		options[1].TitleSymbol != "SN_ITEM_ETC_E050526_M_EGHEAD" {
		t.Fatal("halloween helmet row", options[1])
	}
	if options := rt.HalloweenTalkOptions("NPC_CH_SMITH", c); len(options) != 0 {
		t.Fatal("options offered at another NPC")
	}
	if _, err := rt.ExchangeHalloweenBox(c, "NPC_CH_SMITH"); err == nil {
		t.Fatal("exchange ran at another NPC")
	}
	// Inside the window nothing is cleaned up.
	if rt.RemoveExpiredHalloweenBoxes(c) || bagCount(c, progression.HalloweenBoxCodename) != 2 {
		t.Fatal("cleanup ran inside the window")
	}

	// After the window the option closes and the boxes leave at entry;
	// every other row stays.
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 21, RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01", StackCount: 3,
	})
	rt, clock := halloweenRuntime(t, c, halloweenTestWindow)
	clock.now = time.Date(1970, 1, 4, 0, 0, 0, 0, time.UTC)
	if options := rt.HalloweenTalkOptions(halloweenSoOkCodename, c); len(options) != 0 {
		t.Fatal("options offered after the window")
	}
	if !rt.RemoveExpiredHalloweenBoxes(c) {
		t.Fatal("cleanup did not run after the window")
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 0 || bagCount(c, "ITEM_ETC_HP_POTION_01") != 3 {
		t.Fatal("cleanup removed the wrong rows", c.MissionInventory)
	}
	if rt.RemoveExpiredHalloweenBoxes(c) {
		t.Fatal("cleanup reported a second removal")
	}
}

/*
================
TestHalloweenCleanupSweepsEveryContainer

A box parked in a companion's bag is a remaining box too: the active
companion, a mercenary and the bags riding inside bag and avatar summon
rows all give theirs up, and every other row stays.
================
*/
/*
================
TestHalloweenBoxNeverEntersAWarehouse

The shipped Jewel Box row (3862) carries CanBorrow 0 (itemdata
token 19, verified in the generated textdata), so the warehouse
door refuses it at any time, event or not - which is why the
event-end sweep needs no storage arm (#2590). Both warehouses run
the one door: account storage refuses in storageMutation, and the
guild move reaches the same mutation through applyGuildStorageMove.
The helmet rows beside it carry 255 and pass, so the refusal is
the box row's own property.
================
*/
func TestHalloweenBoxNeverEntersAWarehouse(t *testing.T) {
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{
		halloweenBoxRow(20, 5),
		{Slot: 21, RefObjID: 23455, Codename: "ITEM_ETC_E071030_M_EGHEAD",
			TypeFlags: wire.PackTypeFlags(3, 1, 13, 0), StackCount: 1},
	}
	items := halloweenTestItems()
	// As shipped: the box row's canBorrow field reads 0.
	items[progression.HalloweenBoxCodename].NativeFields =
		items[progression.HalloweenBoxCodename].NativeFields.With("canBorrow", 0)
	rt, _ := newTestRuntime(c, items)

	box, _ := bagOf(c).At(20)
	if rt.storableItem(box) {
		t.Fatal("jewel box entered the warehouse")
	}
	helmet, _ := bagOf(c).At(21)
	if !rt.storableItem(helmet) {
		t.Fatal("storable helmet refused by the warehouse")
	}
}

func TestHalloweenCleanupSweepsEveryContainer(t *testing.T) {
	bag := func() *domain.COSContainer {
		return &domain.COSContainer{Capacity: 4, Rows: []enterworld.InventoryRow{
			{Slot: 0, RefObjID: 3862, Codename: progression.HalloweenBoxCodename, StackCount: 3},
			{Slot: 1, RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01", StackCount: 2},
		}}
	}
	sites := []struct {
		name  string
		place func(c *enterworld.Character, box *domain.COSContainer)
	}{
		{"active companion", func(c *enterworld.Character, box *domain.COSContainer) {
			c.ActiveCOS = &enterworld.CharacterCOS{Container: box}
		}},
		{"mercenary", func(c *enterworld.Character, box *domain.COSContainer) {
			c.Mercenaries = []*enterworld.CharacterCOS{nil, {}, {Container: box}}
		}},
		{"bag summon row", func(c *enterworld.Character, box *domain.COSContainer) {
			c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
				Slot: 22, Summon: &enterworld.CharacterCOS{Container: box},
			})
		}},
		{"avatar summon row", func(c *enterworld.Character, box *domain.COSContainer) {
			c.AvatarInventory = &domain.AvatarInventory{Rows: []enterworld.InventoryRow{
				{Slot: 0, Summon: &enterworld.CharacterCOS{Container: box}},
			}}
		}},
	}
	for _, site := range sites {
		t.Run(site.name, func(t *testing.T) {
			c := &enterworld.Character{Name: "Hunter"}
			box := bag()
			site.place(c, box)
			rt, clock := halloweenRuntime(t, c, halloweenTestWindow)
			clock.now = time.Date(1970, 1, 4, 0, 0, 0, 0, time.UTC)
			if !rt.RemoveExpiredHalloweenBoxes(c) {
				t.Fatal("no removal reported for a parked box")
			}
			if len(box.Rows) != 1 || box.Rows[0].Codename != "ITEM_ETC_HP_POTION_01" {
				t.Fatal("container after cleanup", box.Rows)
			}
			if rt.RemoveExpiredHalloweenBoxes(c) {
				t.Fatal("cleanup reported a second removal")
			}
		})
	}
}

/*
================
TestHalloweenBoxDropGates
================
*/
func TestHalloweenBoxDropGates(t *testing.T) {
	c := testCharacter()
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	ordinary := monster.Instance{Ref: monster.MonsterRef{MonsterType: 0}}
	unique := monster.Instance{Ref: monster.MonsterRef{MonsterType: 3}}
	at := simulation.Spawn{}

	rt.DropRoll = func() (uint32, error) { return 0, nil }
	if _, ok := rt.halloweenBoxDrop(c, ordinary, at, c.Name, time.UnixMilli(1_000_000)); !ok {
		t.Fatal("a winning draw dropped no box")
	}
	if _, ok := rt.halloweenBoxDrop(c, unique, at, c.Name, time.UnixMilli(1_000_000)); ok {
		t.Fatal("a unique dropped a box")
	}
	rt.DropRoll = func() (uint32, error) { return 32767, nil }
	if _, ok := rt.halloweenBoxDrop(c, ordinary, at, c.Name, time.UnixMilli(1_000_000)); ok {
		t.Fatal("a losing draw dropped a box")
	}
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	if _, ok := rt.halloweenBoxDrop(c, ordinary, at, c.Name, time.Date(1970, 1, 4, 0, 0, 0, 0, time.UTC)); ok {
		t.Fatal("a box dropped after the window")
	}
}

/*
================
TestHalloweenBoxDropCapAndGourd

Each cap gates its own source (#2950): the ordinary cap stops the
rolled drop but not a Gourd kill, the Gourd cap stops the Gourd, and
a day that has rolled over at 04:00 UTC opens both again. A Gourd
kill pays on a losing draw. The count lands on the winner's account
per committed box under the kill's allowance, restarts when the
settlement crosses the reset, and the mint that reaches a cap names
its owner exactly once.
================
*/
func TestHalloweenBoxDropCapAndGourd(t *testing.T) {
	c := testCharacter()
	c.AccountID = "cap-account"
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	ordinary := monster.Instance{Ref: monster.MonsterRef{MonsterType: 0}}
	gourd := monster.Instance{Ref: monster.MonsterRef{Codename: halloweenGourdCodename, MonsterType: 0}}
	at := simulation.Spawn{}
	inside := time.Date(1970, 1, 1, 12, 0, 0, 0, time.UTC)
	account := rt.deps.HalloweenAccount(c.AccountID)

	// At the ordinary cap an ordinary kill mints nothing, but the
	// Gourd draws on its own allowance (#2950): the wave still pays
	// a player who ground out the ordinary cap before it landed.
	account.Day = progression.HalloweenDayKey(inside)
	account.Count = progression.HalloweenBoxDailyCap
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	if _, ok := rt.halloweenBoxDrop(c, ordinary, at, c.Name, inside); ok {
		t.Fatal("a capped winner minted a box")
	}
	if _, ok := rt.halloweenBoxDrop(c, gourd, at, c.Name, inside); !ok {
		t.Fatal("the ordinary cap starved a gourd kill")
	}

	// At the Gourd cap the gourd pays nothing.
	account.GourdCount = progression.HalloweenGourdBoxDailyCap
	if _, ok := rt.halloweenBoxDrop(c, gourd, at, c.Name, inside); ok {
		t.Fatal("a gourd-capped winner's gourd paid a box")
	}

	// One under the Gourd cap: the gourd pays even on a losing draw.
	account.GourdCount = progression.HalloweenGourdBoxDailyCap - 1
	rt.DropRoll = func() (uint32, error) { return 32767, nil }
	box, ok := rt.halloweenBoxDrop(c, gourd, at, c.Name, inside)
	if !ok || box.Codename != progression.HalloweenBoxCodename {
		t.Fatal("the gourd paid no box on a losing draw", box, ok)
	}

	// The next day (after the 04:00 reset) the cap opens again.
	nextDay := time.Date(1970, 1, 2, 4, 0, 0, 0, time.UTC)
	account.Day = progression.HalloweenDayKey(inside)
	account.Count = progression.HalloweenBoxDailyCap
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	if _, ok := rt.halloweenBoxDrop(c, ordinary, at, c.Name, nextDay); !ok {
		t.Fatal("the cap stayed shut after the reset")
	}

	// Counting: two boxes land on the winner's account, then a
	// settlement across 04:00 UTC restarts the day before its box
	// lands (reset crossed mid-wave).
	winner := testCharacter()
	winner.AccountID = "count-account"
	owners := map[uint32]*enterworld.Character{enterworld.ObjectIDForCharacter(winner): winner}
	winnerBox := grounditem.Item{Codename: progression.HalloweenBoxCodename, OwnerJID: enterworld.ObjectIDForCharacter(winner)}
	counted := rt.deps.HalloweenAccount(winner.AccountID)
	if reached := rt.countHalloweenBoxes(owners, []grounditem.Item{
		winnerBox, winnerBox, {Codename: "ITEM_ETC_HP_POTION_01"},
	}, inside.UnixMilli(), false); len(reached) != 0 {
		t.Fatal("reached the cap at two boxes", reached)
	}
	if counted.Count != 2 || counted.Day != progression.HalloweenDayKey(inside) {
		t.Fatal("count after two boxes", counted.Day, counted.Count)
	}
	rt.countHalloweenBoxes(owners, []grounditem.Item{winnerBox},
		time.Date(1970, 1, 2, 4, 0, 1, 0, time.UTC).UnixMilli(), false)
	if counted.Count != 1 || counted.Day != progression.HalloweenDayKey(nextDay) {
		t.Fatal("count across the reset", counted.Day, counted.Count)
	}

	// The mint that reaches the cap names its owner once; the next
	// settlement the same day names nobody.
	counted.Day, counted.Count = progression.HalloweenDayKey(inside), progression.HalloweenBoxDailyCap-1
	reached := rt.countHalloweenBoxes(owners, []grounditem.Item{winnerBox}, inside.UnixMilli(), false)
	if len(reached) != 1 || reached[0].owner != winner || reached[0].gourd {
		t.Fatal("cap mint did not name the winner", reached)
	}
	if reached := rt.countHalloweenBoxes(owners, []grounditem.Item{winnerBox}, inside.UnixMilli(), false); len(reached) != 0 {
		t.Fatal("cap named twice in one day", reached)
	}

	// A Gourd settlement counts on the Gourd allowance alone: the
	// ordinary count does not move, and the Gourd cap names its
	// owner the same once-a-day way.
	counted.Day, counted.Count, counted.GourdCount = progression.HalloweenDayKey(inside), 0, progression.HalloweenGourdBoxDailyCap-1
	gourdReached := rt.countHalloweenBoxes(owners, []grounditem.Item{winnerBox}, inside.UnixMilli(), true)
	if len(gourdReached) != 1 || gourdReached[0].owner != winner || !gourdReached[0].gourd {
		t.Fatal("gourd cap mint did not name the winner", gourdReached)
	}
	if counted.Count != 0 || counted.GourdCount != progression.HalloweenGourdBoxDailyCap {
		t.Fatal("gourd counting moved the wrong allowance", counted.Count, counted.GourdCount)
	}
}

/*
================
TestHalloweenGourdBoxesPayEveryDamager

#2547: the Gourd pays every character who damaged it. The winner is
skipped (its box came from the drop), a damager at their account cap
gets nothing, a zero-damage name on the contribution list gets
nothing, a GM-spawned Gourd pays nobody, and two characters of one
account cannot both be promised the account's last box in one kill:
the winner's planned box takes it, so the same-account damager waits.
================
*/
func TestHalloweenGourdBoxesPayEveryDamager(t *testing.T) {
	winner := testCharacter()
	winner.AccountID = "shared-account"
	rt, _ := halloweenRuntime(t, winner, halloweenTestWindow)
	inside := time.Date(1970, 1, 1, 12, 0, 0, 0, time.UTC)
	gourd := monster.Instance{Ref: monster.MonsterRef{Codename: halloweenGourdCodename, MonsterType: 0}}
	at := simulation.Spawn{}

	damager := func(id int64, name, account string) *enterworld.Character {
		c := testCharacter()
		c.ID, c.Name, c.AccountID = id, name, account
		return c
	}
	sameAccount := damager(4, "alt", "shared-account")
	other := damager(5, "helper", "helper-account")
	capped := damager(6, "full", "full-account")
	actors := map[uint32]rewardActor{}
	for _, c := range []*enterworld.Character{winner, sameAccount, other, capped} {
		actors[enterworld.ObjectIDForCharacter(c)] = rewardActor{character: c}
	}
	contributions := []simulation.MonsterContribution{
		{CreditGID: enterworld.ObjectIDForCharacter(winner), Damage: 6},
		{CreditGID: enterworld.ObjectIDForCharacter(sameAccount), Damage: 3},
		{CreditGID: enterworld.ObjectIDForCharacter(other), Damage: 2},
		{CreditGID: enterworld.ObjectIDForCharacter(capped), Damage: 2},
		{CreditGID: 99, Damage: 0},
	}

	// The winner's account sits one under the Gourd cap with the
	// winner's own box already promised in the plan.
	shared := rt.deps.HalloweenAccount("shared-account")
	shared.Day, shared.GourdCount = progression.HalloweenDayKey(inside), progression.HalloweenGourdBoxDailyCap-1
	rt.deps.HalloweenAccount("full-account").Day = progression.HalloweenDayKey(inside)
	rt.deps.HalloweenAccount("full-account").GourdCount = progression.HalloweenGourdBoxDailyCap
	planned := []grounditem.Item{{Codename: progression.HalloweenBoxCodename, OwnerJID: enterworld.ObjectIDForCharacter(winner)}}
	boxes := rt.halloweenGourdBoxes(winner, gourd, planned, contributions, actors, at, inside)
	if len(boxes) != 1 || boxes[0].OwnerJID != enterworld.ObjectIDForCharacter(other) ||
		boxes[0].Codename != progression.HalloweenBoxCodename {
		t.Fatal("gourd paid the wrong damagers", boxes)
	}

	// A GM-spawned Gourd is conjured, not hunted: nobody is paid.
	gourd.GMSpawned = true
	if boxes := rt.halloweenGourdBoxes(winner, gourd, nil, contributions, actors, at, inside); len(boxes) != 0 {
		t.Fatal("a GM-spawned gourd paid damagers", boxes)
	}
}

/*
================
TestHalloweenGourdSettlementPaysDamagers

#2547 through a real settlement: the winner and one damager each
leave with an assigned box and one count on their own account; when
the damager's next box reaches their account cap, the cap message
goes to the damager once and only once; past the cap the Gourd pays
neither of them; and with the event off nothing mints or counts.
================
*/
func TestHalloweenGourdSettlementPaysDamagers(t *testing.T) {
	rt, clock, winner, target := newCombatTestRuntime(t, 11)
	winner.AccountID = "winner-account"
	damager := testCharacter()
	damager.ID, damager.Name, damager.AccountID = 4, "helper", "damager-account"
	level := int64(1)
	damager.Level, damager.MaxLevel = &level, &level
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {winner, damager}}
	items := rt.deps.ItemReferences().(staticItemSource)
	items[progression.HalloweenBoxCodename] = &enterworld.ItemRef{
		RefObjID: 3862, Codename: progression.HalloweenBoxCodename, TypeIDs: [4]int64{3, 3, 9, 0},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 50}),
	}
	t.Setenv(progression.EnvHalloweenEvent, "on")
	t.Setenv(progression.EnvHalloweenEventWindow, halloweenTestWindow)
	rt.Halloween = progression.HalloweenEventFromEnv()
	// The combat fixture nils the roll (monsterloot.go returns no plan
	// at all without one); a constant draw keeps the plan deterministic.
	rt.DropRoll = constantDropRoll(0)

	target.Ref.Codename = halloweenGourdCodename
	impact := simulation.MonsterDamageResult{
		Fatal:    true,
		Instance: target,
		Contributions: []simulation.MonsterContribution{
			{CreditGID: enterworld.ObjectIDForCharacter(winner), Damage: 6},
			{CreditGID: enterworld.ObjectIDForCharacter(damager), Damage: 5},
		},
	}
	settle := func() monsterSettlement {
		roster := rt.monsterRewardRoster(testDivision, winner, clock.NowMs())
		return rt.settleMonsterInsideDoorCounted(testDivision, winner, roster, impact, monster.Pose{}, clock.NowMs(), true)
	}
	boxesOf := func(settlement monsterSettlement) []grounditem.Item {
		var boxes []grounditem.Item
		for _, drop := range settlement.drops {
			if drop.Codename == progression.HalloweenBoxCodename {
				boxes = append(boxes, drop)
			}
		}
		return boxes
	}
	winnerAccount := rt.deps.HalloweenAccount("winner-account")
	damagerAccount := rt.deps.HalloweenAccount("damager-account")

	first := settle()
	boxes := boxesOf(first)
	if len(boxes) != 2 {
		t.Fatalf("first gourd paid %d boxes, want winner and damager", len(boxes))
	}
	owners := map[uint32]bool{}
	for _, box := range boxes {
		owners[box.OwnerJID] = true
	}
	if !owners[enterworld.ObjectIDForCharacter(winner)] || !owners[enterworld.ObjectIDForCharacter(damager)] {
		t.Fatal("first gourd boxes carry the wrong owners", boxes)
	}
	if winnerAccount.GourdCount != 1 || damagerAccount.GourdCount != 1 {
		t.Fatal("counts after the first gourd", winnerAccount.GourdCount, damagerAccount.GourdCount)
	}
	if winnerAccount.Count != 0 || damagerAccount.Count != 0 {
		t.Fatal("gourd boxes drew on the ordinary allowance", winnerAccount.Count, damagerAccount.Count)
	}
	if len(first.others) != 0 {
		t.Fatal("a cap message before the cap", first.others)
	}

	// The damager's next box reaches their cap: the message goes to
	// the damager, once.
	damagerAccount.GourdCount = progression.HalloweenGourdBoxDailyCap - 1
	second := settle()
	if len(boxesOf(second)) != 2 || damagerAccount.GourdCount != progression.HalloweenGourdBoxDailyCap {
		t.Fatal("second gourd miscounted", boxesOf(second), damagerAccount.GourdCount)
	}
	var capFrames []wire.Frame
	for _, other := range second.others {
		if other.CharacterID == damager.ID {
			capFrames = append(capFrames, other.Frames...)
		}
	}
	wantPayload := chat.EncodeChatNotice(fmt.Sprintf(halloweenGourdBoxCapBanner, progression.HalloweenGourdBoxDailyCap))
	if len(capFrames) != 1 || capFrames[0].Opcode != chat.OpChatBroadcast || !bytes.Equal(capFrames[0].Payload, wantPayload) {
		t.Fatal("cap message to the damager", capFrames)
	}

	// Past the cap the Gourd pays neither account again, and the
	// message does not repeat.
	winnerAccount.GourdCount = progression.HalloweenGourdBoxDailyCap
	third := settle()
	if len(boxesOf(third)) != 0 {
		t.Fatal("a capped gourd paid out", boxesOf(third))
	}
	for _, other := range third.others {
		if other.CharacterID == damager.ID {
			t.Fatal("the cap message repeated", third.others)
		}
	}

	// With the event off, nothing mints and nothing counts.
	off, offClock, offWinner, offTarget := newCombatTestRuntime(t, 11)
	off.DropRoll = constantDropRoll(0)
	offWinner.AccountID = "off-account"
	offTarget.Ref.Codename = halloweenGourdCodename
	offItems := off.deps.ItemReferences().(staticItemSource)
	offItems[progression.HalloweenBoxCodename] = items[progression.HalloweenBoxCodename]
	offImpact := simulation.MonsterDamageResult{
		Fatal:    true,
		Instance: offTarget,
		Contributions: []simulation.MonsterContribution{
			{CreditGID: enterworld.ObjectIDForCharacter(offWinner), Damage: 6},
		},
	}
	roster := off.monsterRewardRoster(testDivision, offWinner, offClock.NowMs())
	settlement := off.settleMonsterInsideDoorCounted(testDivision, offWinner, roster, offImpact, monster.Pose{}, offClock.NowMs(), true)
	for _, drop := range settlement.drops {
		if drop.Codename == progression.HalloweenBoxCodename {
			t.Fatal("a box minted with the event off", settlement.drops)
		}
	}
	if got := off.deps.HalloweenAccount("off-account"); got.Count != 0 {
		t.Fatal("a box counted with the event off", got)
	}
}

/*
================
TestHalloweenHelmetExchange

Sixty boxes buy the exact helmet row picked: too few answer the
no-box line with the bag untouched, the other sex's row is refused the
same way, and a fit grant consumes the price and lands the helmet.
================
*/
func TestHalloweenHelmetExchange(t *testing.T) {
	service := HalloweenPrizeServicePrefix + "ITEM_ETC_E071030_M_EGHEAD"

	// Too few boxes: the no-box line, nothing moved.
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 59)}
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	frames, err := rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, service)
	if err != nil || len(frames) != 2 ||
		!bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkNoBox)) {
		t.Fatal("short helmet exchange", frames, err)
	}
	if !bytes.Equal(frames[0].Payload, chat.EncodeChatNotice("That prize costs 60 Jewel Boxes. You have 59.")) {
		t.Fatal("short helmet banner", frames[0])
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 59 {
		t.Fatal("short helmet exchange touched the boxes", c.MissionInventory)
	}

	// The exact row at the price: sixty leave, the helmet lands.
	c = testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 60), halloweenBoxRow(21, 5)}
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	frames, err = rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, service)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("helmet exchange", frames, err)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 5 || bagCount(c, "ITEM_ETC_E071030_M_EGHEAD") != 1 {
		t.Fatal("helmet exchange bag", c.MissionInventory)
	}

	// A male character asking for the women's row is refused like a
	// short bag, and a female character is offered only her own rows.
	c = testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 60)}
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	frames, err = rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, HalloweenPrizeServicePrefix+"ITEM_ETC_E071030_W_EGHEAD")
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkNoBox)) {
		t.Fatal("cross-sex helmet exchange", frames, err)
	}
	female := int64(enterworld.GenderFemale)
	c.Gender = &female
	c.ModelCodename = "CHAR_CH_WOMAN_ADVENTURER"
	options := rt.HalloweenTalkOptions(halloweenSoOkCodename, c)
	if len(options) != 9 || options[1].Codename != HalloweenPrizeServicePrefix+"ITEM_ETC_E071030_W_EGHEAD" {
		t.Fatal("female helmet rows", options)
	}
}

/*
================
TestHalloweenElixirPrizeSale

Ten boxes (half a day at the cap) buy the exact Elixir the picked row
names: short of the price the refusal's banner names the price and the
bag is untouched, a full bag refuses the same untouched way, and the
rows carry no sex filter — a female character buys one too (#2548).
================
*/
func TestHalloweenElixirPrizeSale(t *testing.T) {
	service := HalloweenPrizeServicePrefix + "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B"
	price := int64(progression.HalloweenElixirPrice)

	// Short of the price: the no-box line, the banner names the price,
	// nothing moved.
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, price-1)}
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	frames, err := rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, service)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkNoBox)) {
		t.Fatal("short Elixir sale", frames, err)
	}
	want := fmt.Sprintf(halloweenPrizeShortBanner, progression.HalloweenElixirPrice, price-1)
	if !bytes.Equal(frames[0].Payload, chat.EncodeChatNotice(want)) {
		t.Fatalf("short Elixir sale banner %q, want %q", frames[0].Payload, want)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != int(price-1) ||
		bagCount(c, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B") != 0 {
		t.Fatal("short Elixir sale touched the bag", c.MissionInventory)
	}

	// At the price: ten leave, the Elixir lands, the banner names ten.
	c = testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, price+5)}
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	frames, err = rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, service)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("Elixir sale", frames, err)
	}
	if !bytes.Equal(frames[len(frames)-2].Payload,
		chat.EncodeChatNotice(fmt.Sprintf(halloweenPrizeDoneBanner, progression.HalloweenElixirPrice))) {
		t.Fatal("Elixir sale spent banner", frames)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 5 ||
		bagCount(c, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B") != 1 {
		t.Fatal("Elixir sale bag", c.MissionInventory)
	}

	// A full bag refuses with the boxes untouched (the grant is planned
	// against the bag as it stands, boxes still in it).
	c = testCharacter()
	c.MissionInventory = nil
	potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
	end := inventory.BagEnd(c)
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(end); slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename,
			TypeFlags: potion.TypeFlags(), StackCount: 50,
		})
	}
	c.MissionInventory[0] = halloweenBoxRow(c.MissionInventory[0].Slot, price)
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	frames, err = rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, service)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkBagFull)) {
		t.Fatal("full-bag Elixir sale", frames, err)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != int(price) ||
		bagCount(c, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B") != 0 {
		t.Fatal("full-bag Elixir refusal touched the bag", c.MissionInventory)
	}

	// No sex filter on the Elixir rows: a female character is offered
	// them and can buy.
	female := int64(enterworld.GenderFemale)
	c = testCharacter()
	c.Gender = &female
	c.ModelCodename = "CHAR_CH_WOMAN_ADVENTURER"
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, price)}
	rt, _ = halloweenRuntime(t, c, halloweenTestWindow)
	offered := false
	for _, option := range rt.HalloweenTalkOptions(halloweenSoOkCodename, c) {
		if option.Codename == service {
			offered = true
		}
	}
	if !offered {
		t.Fatal("Elixir row not offered to a female character")
	}
	frames, err = rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, service)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatal("female Elixir sale", frames, err)
	}
	if bagCount(c, "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B") != 1 {
		t.Fatal("female Elixir sale bag", c.MissionInventory)
	}
}

/*
================
TestHalloweenPriceAndGiftShownAtEveryBoxCount

The owner-facing matrix: with 0, 1, 59 and 60 boxes, a helmet row click
always shows the price (the short banner names the price and the holding,
the granted banner names the price spent) and the gift row always shows
a result (the no-box line at zero, the granted line and the counting
banner above it). Nothing moves on a refusal.
================
*/
func TestHalloweenPriceAndGiftShownAtEveryBoxCount(t *testing.T) {
	helmetService := HalloweenPrizeServicePrefix + "ITEM_ETC_E071030_M_EGHEAD"

	// Helmet rows, short of the price: the banner states the price and
	// the holding, the no-box line closes, the bag is untouched.
	for _, held := range []int64{0, 1, 59} {
		c := testCharacter()
		if held > 0 {
			c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, held)}
		}
		rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
		frames, err := rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, helmetService)
		if err != nil || len(frames) != 2 {
			t.Fatalf("helmet at %d boxes: %v %v", held, frames, err)
		}
		want := fmt.Sprintf(halloweenPrizeShortBanner, progression.HalloweenHelmetPrice, held)
		if !bytes.Equal(frames[0].Payload, chat.EncodeChatNotice(want)) {
			t.Fatalf("helmet at %d boxes: banner %q, want %q", held, frames[0].Payload, want)
		}
		if !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkNoBox)) {
			t.Fatalf("helmet at %d boxes: answer is not the no-box line", held)
		}
		if got := bagCount(c, progression.HalloweenBoxCodename); got != int(held) {
			t.Fatalf("helmet at %d boxes: bag holds %d after a refusal", held, got)
		}
		if bagCount(c, "ITEM_ETC_E071030_M_EGHEAD") != 0 {
			t.Fatalf("helmet at %d boxes: a helmet landed on a refusal", held)
		}
	}

	// Helmet row at the exact price: the helmet lands, every box leaves,
	// and the banner names the price spent.
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, progression.HalloweenHelmetPrice)}
	rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
	frames, err := rt.ExchangeHalloweenPrize(c, halloweenSoOkCodename, helmetService)
	if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
		t.Fatalf("helmet at the price: %v %v", frames, err)
	}
	if !bytes.Equal(frames[len(frames)-2].Payload, chat.EncodeChatNotice(fmt.Sprintf(halloweenPrizeDoneBanner, progression.HalloweenHelmetPrice))) {
		t.Fatal("helmet at the price: the spent banner is missing", frames)
	}
	if bagCount(c, progression.HalloweenBoxCodename) != 0 || bagCount(c, "ITEM_ETC_E071030_M_EGHEAD") != 1 {
		t.Fatal("helmet at the price: bag", c.MissionInventory)
	}

	// Gift row across the same counts: zero shows the no-box line alone;
	// every other count spends the whole bag and the banner names the gifts.
	gifts := []struct {
		boxes int64
		want  string
	}{
		{0, ""},
		{1, fmt.Sprintf(exchangeNamedBanner, "1 ITEM_ETC_E051123_EVATION_SCROLL")},
		{59, fmt.Sprintf(exchangeNamedBanner, "59 ITEM_ETC_E051123_EVATION_SCROLL")},
		{60, fmt.Sprintf(exchangeNamedBanner, "60 ITEM_ETC_E051123_EVATION_SCROLL")},
	}
	for _, tc := range gifts {
		c := testCharacter()
		if tc.boxes > 0 {
			c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, tc.boxes)}
		}
		rt, _ := halloweenRuntime(t, c, halloweenTestWindow)
		rt.DropRoll = func() (uint32, error) { return 0, nil }
		frames, err := rt.ExchangeHalloweenBox(c, halloweenSoOkCodename)
		if err != nil {
			t.Fatalf("gifts at %d boxes: %v", tc.boxes, err)
		}
		if tc.want == "" {
			if len(frames) != 1 || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkNoBox)) {
				t.Fatalf("gifts at 0 boxes: %v", frames)
			}
			continue
		}
		if !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(halloweenTalkGranted)) {
			t.Fatalf("gifts at %d boxes: answer is not the granted line", tc.boxes)
		}
		if !bytes.Equal(frames[len(frames)-2].Payload, chat.EncodeChatNotice(tc.want)) {
			t.Fatalf("gifts at %d boxes: banner %q, want %q", tc.boxes, frames[len(frames)-2].Payload, tc.want)
		}
		if bagCount(c, progression.HalloweenBoxCodename) != 0 ||
			bagCount(c, "ITEM_ETC_E051123_EVATION_SCROLL") != int(tc.boxes) {
			t.Fatalf("gifts at %d boxes: bag %v", tc.boxes, c.MissionInventory)
		}
	}
}
