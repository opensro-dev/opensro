/*
===========================================================================

sook_christmas_test.go - So-Ok's Christmas Gift: the box drop, Santa
So-Ok's exchange, the box cleanup and the event groups

===========================================================================
*/
package action

import (
	"bytes"
	"math"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
sookChristmasRuntime

The Halloween fixture's items plus every 2006 gift; the Christmas switch
on (or off) in mode so_ok_2006 over the Halloween tests' 1970 window,
which covers the fixture clock.
================
*/
func sookChristmasRuntime(t *testing.T, c *enterworld.Character, on bool) *Runtime {
	t.Helper()
	items := withEarnedCard(halloweenTestItems())
	items[progression.SoOkChristmasBoxCodename].NativeFields = enterworld.NewNativeFields(map[string]float64{"maxStack": enterworld.JewelBoxStackCap})
	for i, gift := range progression.SoOkChristmasDefaultGifts() {
		items[gift.Codename] = &enterworld.ItemRef{
			RefObjID: uint32(40000 + i), Codename: gift.Codename, TypeIDs: [4]int64{3, 3, 13, 1},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 50}),
		}
	}
	rt, _ := newTestRuntime(c, items)
	setting := "off"
	if on {
		setting = "on"
	}
	t.Setenv(progression.EnvChristmasEvent, setting)
	t.Setenv(progression.EnvChristmasEventWindow, halloweenTestWindow)
	t.Setenv(progression.EnvChristmasEventMode, string(progression.ChristmasModeSoOk2006))
	rt.Christmas = progression.ChristmasEventFromEnv()
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	return rt
}

// sookChristmasMob is an ordinary level-1 monster, the fixture
// character's own level, so the native admission admits its drops.
var sookChristmasMob = monster.Instance{Ref: monster.MonsterRef{Codename: "MOB_CH_MANGNYANG", Level: 1, MaxHP: 50}}

/*
================
TestSoOkChristmasBoxDropRules

One roll per kill at the configured chance (1.5 % of 32768 is 491.52:
draw 491 pays, 492 does not), then the native admission; no box from a
unique, a GM-conjured kill, a monster far below the hunter, or with the
event off. The winter event's runtime field stays off in this mode.
================
*/
func TestSoOkChristmasBoxDropRules(t *testing.T) {
	c := testCharacter()
	rt := sookChristmasRuntime(t, c, true)
	if rt.Christmas.Enabled() {
		t.Fatal("so_ok_2006 mode: the winter event must stay off")
	}
	now := rt.Now()
	drop := func(rt *Runtime, mob monster.Instance, draws ...uint32) bool {
		t.Helper()
		rt.DropRoll = dropRollSequence(draws...)
		box, ok := rt.sookChristmasBoxDrop(c, mob, simulation.Spawn{}, now)
		if ok && box.Codename != progression.SoOkChristmasBoxCodename {
			t.Fatalf("dropped %s", box.Codename)
		}
		return ok
	}
	if !drop(rt, sookChristmasMob, 491, 0) {
		t.Fatal("draw 491 is inside 1.5 %")
	}
	if drop(rt, sookChristmasMob, 492, 0) {
		t.Fatal("draw 492 is outside 1.5 %")
	}
	unique := sookChristmasMob
	unique.Ref.MonsterType = 3
	if drop(rt, unique, 0, 0) {
		t.Fatal("a unique paid a box")
	}
	conjured := sookChristmasMob
	conjured.GMSpawned = true
	if drop(rt, conjured, 0, 0) {
		t.Fatal("a GM-conjured kill paid a box")
	}
	high := testCharacter()
	level := int64(90)
	high.Level = &level
	rt.DropRoll = dropRollSequence(0, 100)
	if _, ok := rt.sookChristmasBoxDrop(high, sookChristmasMob, simulation.Spawn{}, now); ok {
		t.Fatal("a level-90 hunter looted a box from a level-1 monster past the native gap")
	}
	t.Setenv(progression.EnvSoOkChristmasBoxChance, "100")
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	if !drop(rt, sookChristmasMob, 32767, 0) {
		t.Fatal("a configured 100 % pays every kill")
	}
	if drop(sookChristmasRuntime(t, c, false), sookChristmasMob, 0, 0) {
		t.Fatal("event off: a box dropped")
	}
}

/*
================
TestSoOkChristmasBoxIgnoresTheDropRates

The beta drop rate scales a kill's ordinary passes, never the event's
box: a kill whose every roll succeeds at rate 20 leaves exactly one box.
================
*/
func TestSoOkChristmasBoxIgnoresTheDropRates(t *testing.T) {
	c := testCharacter()
	rt := sookChristmasRuntime(t, c, true)
	rt.DropPassRate = 20
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	boxes := 0
	drops, _ := rt.planMonsterKillLoot(c, sookChristmasMob, monster.Pose{}, rt.Now().UnixMilli())
	for _, item := range drops {
		if item.Codename == progression.SoOkChristmasBoxCodename {
			boxes++
			if item.OwnerJID != enterworld.ObjectIDForCharacter(c) {
				t.Fatal("the box is not the killer's")
			}
		}
	}
	if boxes != 1 {
		t.Fatalf("a kill at drop rate 20 left %d boxes, want 1", boxes)
	}
}

/*
================
TestSoOkChristmasExchangeAtSantaSoOk

The 2006 row only while the event runs and only at So-ok; no box
answers the no-box line; a bag too full for the gift answers the
bag-full line and keeps every box; three boxes buy three gifts.
================
*/
func TestSoOkChristmasExchangeAtSantaSoOk(t *testing.T) {
	c := testCharacter()
	if options := sookChristmasRuntime(t, c, false).SoOkChristmasTalkOptions(halloweenSoOkCodename, c); len(options) != 0 {
		t.Fatal("options offered with the event off")
	}
	rt := sookChristmasRuntime(t, c, true)
	if options := rt.ChristmasTalkOptions(halloweenSoOkCodename, c); len(options) != 0 {
		t.Fatal("the winter event's socks row is offered in so_ok_2006 mode")
	}
	options := rt.SoOkChristmasTalkOptions(halloweenSoOkCodename, c)
	if len(options) != 1 || options[0].Codename != SoOkChristmasExchangeService ||
		options[0].TitleSymbol != sookChristmasTalkOption || options[0].PromptSymbol != sookChristmasTalkPrompt {
		t.Fatal("talk options", options)
	}
	if options := rt.SoOkChristmasTalkOptions("NPC_CH_SMITH", c); len(options) != 0 {
		t.Fatal("options offered at another NPC")
	}

	c.MissionInventory = nil
	frames, err := rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename)
	if err != nil || len(frames) != 1 || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(sookChristmasTalkNoBox)) {
		t.Fatal("no-box exchange", frames, err)
	}

	potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(inventory.BagEnd(c)); slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename, TypeFlags: potion.TypeFlags(), StackCount: 50,
		})
	}
	c.MissionInventory[0] = halloweenBoxRow(c.MissionInventory[0].Slot, 250)
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	frames, err = rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename)
	if err != nil || len(frames) != 1 || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(sookChristmasTalkBagFull)) {
		t.Fatal("full-bag exchange", frames, err)
	}
	if bagCount(c, progression.SoOkChristmasBoxCodename) != 250 {
		t.Fatal("a full bag consumed a box", c.MissionInventory)
	}

	// One free slot fits fifty rewards. Preserve every unspent box.
	c.MissionInventory = c.MissionInventory[:len(c.MissionInventory)-1]
	first := progression.SoOkChristmasDefaultGifts()[0].Codename
	if _, err := rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename); err != nil {
		t.Fatal(err)
	}
	if bagCount(c, first) != 50 || bagCount(c, progression.SoOkChristmasBoxCodename) != 200 {
		t.Fatal("partial exchange lost items", c.MissionInventory)
	}

	for _, count := range []int{3, 10, 250} {
		c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, int64(count))}
		frames, err = rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename)
		if err != nil || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer(sookChristmasTalkGranted)) {
			t.Fatal("granted exchange", frames, err)
		}
		// Roll 0 lands on the table's first row, one item per box.
		if bagCount(c, progression.SoOkChristmasBoxCodename) != 0 || bagCount(c, first) != count {
			t.Fatal("expected one gift per box", count, c.MissionInventory)
		}
	}
}

/*
================
TestSoOkChristmasGiftsFollowTheirWeights

Every one of the roll's 32768 draws, once: each gift's share is its
weight's, to the roll's own resolution; a configured table replaces the
default one.
================
*/
func TestSoOkChristmasGiftsFollowTheirWeights(t *testing.T) {
	rt := sookChristmasRuntime(t, testCharacter(), true)
	gifts := rt.SoOkChristmas.Gifts()
	counts := map[string]int{}
	draw := uint32(0)
	rt.DropRoll = func() (uint32, error) { d := draw; draw++; return d, nil }
	for range sookChristmasChanceScale {
		gift, err := rt.rollExchangeGift(gifts)
		if err != nil {
			t.Fatal(err)
		}
		counts[gift.Codename]++
	}
	total := 0.0
	for _, gift := range gifts {
		total += gift.Weight
	}
	for _, gift := range gifts {
		share := float64(counts[gift.Codename]) / sookChristmasChanceScale
		if math.Abs(share-gift.Weight/total) > 0.001 {
			t.Fatalf("%s: share %.4f, weight %.4f", gift.Codename, share, gift.Weight/total)
		}
	}

	t.Setenv(progression.EnvSoOkChristmasGifts, "ITEM_ETC_E051123_HIT_SCROLL=1")
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 2)}
	rt.DropRoll = func() (uint32, error) { return 32767, nil }
	if _, err := rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename); err != nil || bagCount(c, "ITEM_ETC_E051123_HIT_SCROLL") != 2 {
		t.Fatal("the configured table", c.MissionInventory, err)
	}
}

/*
================
TestSoOkChristmasBoxesStayWhileEitherEventRuns

The box is Halloween's token too. Inside the 2006 window the entry
keeps every box even though Halloween's window has long ended; after the
2006 window the entry takes them. In winter mode the Christmas window
says nothing about boxes.
================
*/
func TestSoOkChristmasBoxesStayWhileEitherEventRuns(t *testing.T) {
	character := func() *enterworld.Character {
		c := testCharacter()
		c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 4)}
		return c
	}
	t.Setenv(progression.EnvHalloweenEvent, "on")
	t.Setenv(progression.EnvHalloweenEventWindow, "1969-10-30T00:00:00Z/1969-11-02T00:00:00Z")
	halloween := progression.HalloweenEventFromEnv()

	inside := character()
	rt := sookChristmasRuntime(t, inside, true)
	rt.Halloween = halloween
	if rt.RemoveExpiredEventItems(inside) || bagCount(inside, progression.SoOkChristmasBoxCodename) != 4 {
		t.Fatal("inside the 2006 window the boxes must stay")
	}

	after := character()
	rt = sookChristmasRuntime(t, after, true)
	t.Setenv(progression.EnvChristmasEventWindow, "1969-12-26T00:00:00Z/1969-12-31T00:00:00Z")
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	if !rt.RemoveExpiredEventItems(after) || bagCount(after, progression.SoOkChristmasBoxCodename) != 0 {
		t.Fatal("after the 2006 window the boxes must leave")
	}

	winter := character()
	rt = sookChristmasRuntime(t, winter, true)
	t.Setenv(progression.EnvChristmasEventMode, string(progression.ChristmasModeWinter))
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	if rt.RemoveExpiredEventItems(winter) || bagCount(winter, progression.SoOkChristmasBoxCodename) != 4 {
		t.Fatal("winter mode: an ended Christmas window must not take Halloween's boxes")
	}
}

/*
================
TestSoOkChristmasEventGroups

Inside the window an entry lists the decoration and the town carols
group, and the native snow group only during a snowfall (the winter
event's timetable: the even UTC hours); outside it, nothing. Each edge goes out once.
================
*/
func TestSoOkChristmasEventGroups(t *testing.T) {
	rt, clock := waveTestRuntime(t, false)
	start := time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC)
	t.Setenv(progression.EnvChristmasEvent, "on")
	t.Setenv(progression.EnvChristmasEventMode, string(progression.ChristmasModeSoOk2006))
	t.Setenv(progression.EnvChristmasEventWindow, "2026-12-26T00:00:00Z/2027-01-09T00:00:00Z")
	rt.Christmas = progression.ChristmasEventFromEnv()
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()

	at := func(offset time.Duration, want ...uint32) {
		t.Helper()
		*clock = start.Add(offset)
		got := rt.EntryEventGroups()
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Fatalf("at +%v: groups %v, want %v", offset, got, want)
		}
	}
	at(-time.Minute)
	at(5*time.Minute, ChristmasEventGroup, ChristmasDecorationEventGroup, ChristmasTownCarolsEventGroup)
	at(59*time.Minute+59*time.Second, ChristmasEventGroup, ChristmasDecorationEventGroup, ChristmasTownCarolsEventGroup)
	at(time.Hour, ChristmasDecorationEventGroup, ChristmasTownCarolsEventGroup)
	at(4*time.Hour+30*time.Minute, ChristmasDecorationEventGroup, ChristmasTownCarolsEventGroup)
	at(26*time.Hour+3*time.Minute, ChristmasEventGroup, ChristmasDecorationEventGroup, ChristmasTownCarolsEventGroup)
	at(14 * 24 * time.Hour)

	// The snow edges: one 0x3347 for group 1 at 01:00 and again at 02:00.
	*clock = start.Add(10 * time.Minute)
	rt.advanceEventGroups(0)
	edge := func(at time.Time, on bool) {
		t.Helper()
		*clock = at
		out := rt.advanceEventGroups(0)
		if len(out) != 1 || len(out[0].Frames) != 1 || !bytes.Equal(out[0].Frames[0].Payload, EventGroupStatePayload(ChristmasEventGroup, on)) {
			t.Fatalf("at %v: %+v", at, out)
		}
		if again := rt.advanceEventGroups(0); len(again) != 0 {
			t.Fatalf("at %v: the change went out twice", at)
		}
	}
	edge(start.Add(time.Hour), false)
	edge(start.Add(2*time.Hour), true)
}

/*
================
TestEverySoOkChristmasItemIsInShippedData

The box and every default gift by codename, in the shipped data, as the
2006 talk rows are.
================
*/
func TestEverySoOkChristmasItemIsInShippedData(t *testing.T) {
	clientdata.RequireGameData(t)
	items := enterworld.NewTextdataItems(clientdata.RetailTextdataDir(t))
	codenames := []string{progression.SoOkChristmasBoxCodename}
	for _, gift := range progression.SoOkChristmasDefaultGifts() {
		codenames = append(codenames, gift.Codename)
	}
	for _, codename := range codenames {
		if ref, ok := items.ItemRefByCodename(codename); !ok || ref == nil {
			t.Fatalf("%s is not in shipped data", codename)
		}
	}
}

func TestFlagWarTrophiesUseJewelBoxRewardsYearRound(t *testing.T) {
	c := testCharacter()
	rt := sookChristmasRuntime(t, c, false)
	rt.GachaEarnSources = true
	if options := rt.FlagWarTrophyTalkOptions(halloweenSoOkCodename, c); len(options) != 0 {
		t.Fatal("exchange visible by default")
	}
	if _, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename); err == nil {
		t.Fatal("exchange allowed by default")
	}
	rt.FlagWar.TrophyExchange = true
	items := rt.deps.ItemReferences().(staticItemSource)
	items[flagWarTrophyCodename] = flagWarMatchTestItems()[flagWarTrophyCodename]
	if options := rt.FlagWarTrophyTalkOptions(halloweenSoOkCodename, c); len(options) != 1 || options[0].Codename != FlagWarTrophyExchangeService || !options[0].Immediate {
		t.Fatal(options)
	}
	if _, err := rt.ExchangeFlagWarTrophies(c, "NPC_CH_SMITH"); err == nil {
		t.Fatal("wrong NPC accepted trophies")
	}
	trophy := enterworld.InventoryRow{Slot: 21, RefObjID: 23353, Codename: flagWarTrophyCodename, TypeFlags: items[flagWarTrophyCodename].TypeFlags(), StackCount: 3}
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, 1), trophy}
	events := watchCards(rt)
	rt.DropRoll = func() (uint32, error) { return 32767, nil }
	if _, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename); err != nil {
		t.Fatal(err)
	}
	if got, bound := earnedCards(c); got != 3 || !bound || len(*events) != 3 || (*events)[0].Source != "ctf-trophy" || bagCount(c, flagWarTrophyCodename) != 0 || bagCount(c, progression.SoOkChristmasBoxCodename) != 1 {
		t.Fatalf("bad trophy exchange %+v", c.MissionInventory)
	}
	frames, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename)
	if err != nil || len(frames) != 1 || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer("SN_TALK_CTF_TROPHY_EMPTY")) {
		t.Fatal("no trophy", frames, err)
	}
}

func TestFlagWarTrophyShippedGiftsAndFullBag(t *testing.T) {
	c := testCharacter()
	items := shippedItems(t)
	rt, _ := newTestRuntime(c, items)
	rt.GachaEarnSources = true
	rt.FlagWar.TrophyExchange = true
	ref, ok := items.ItemRefByCodename(flagWarTrophyCodename)
	if !ok {
		t.Fatal("missing CTF trophy")
	}
	trophy := enterworld.InventoryRow{Slot: 20, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1}
	gifts := rt.sookChristmasGifts()
	total := 0.0
	for _, gift := range gifts {
		total += gift.Weight
	}
	start := 0.0
	for _, gift := range gifts {
		draw := uint32((start + gift.Weight/2) * 32767 / total)
		rt.DropRoll = func() (uint32, error) { return draw, nil }
		start += gift.Weight
		c.MissionInventory = []enterworld.InventoryRow{trophy}
		if _, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename); err != nil {
			t.Fatalf("%s: %v", gift.Codename, err)
		}
		if got := bagTokens(c, gift.Codename); got != uint32(gift.Count) || bagTokens(c, flagWarTrophyCodename) != 0 {
			t.Fatalf("%s: got %d from trophy", gift.Codename, got)
		}
	}
	c.MissionInventory = nil
	for s := int64(inventory.EquipmentSlotEnd); s < int64(inventory.BagEnd(c)); s++ {
		row := trophy
		row.Slot = s
		row.StackCount = 50
		c.MissionInventory = append(c.MissionInventory, row)
	}
	before := bagTokens(c, flagWarTrophyCodename)
	frames, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename)
	if err != nil || before == 0 || bagTokens(c, flagWarTrophyCodename) != before || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer("SN_TALK_CTF_TROPHY_FULL")) {
		t.Fatal("full bag did not preserve trophies", err)
	}
}

/*
================
TestJewelBoxCardsStopAtTheAccountsLimit

Every roll lands on the card while it is in the pool. One bag of boxes
pays the account its three and then other gifts, one gift a box; a
second character of the account gets none; another account and the next
honor day get theirs again. A bag too full to commit counts nothing.
================
*/
func TestJewelBoxCardsStopAtTheAccountsLimit(t *testing.T) {
	const boxes = 10
	c := testCharacter()
	rt := sookChristmasRuntime(t, c, true)
	rt.GachaEarnSources = true
	dayMs := int64(24 * time.Hour / time.Millisecond)
	nowMs := 100 * dayMs
	rt.earnCaps.now = func() int64 { return nowMs }
	rt.DropRoll = func() (uint32, error) { return 32767, nil } // the pool's last row
	limitLine := exchangeBanner("Your account has its 3 Gacha Cards for today. Boxes give other gifts until 04:00 UTC.")
	exchange := func(account string, slots int) (cards, left int, told bool) {
		t.Helper()
		c.AccountID = account
		first := int64(inventory.EquipmentSlotEnd)
		c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(first, boxes)}
		potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
		for slot := first + int64(slots); slot < int64(inventory.BagEnd(c)); slot++ {
			c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
				Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename, TypeFlags: potion.TypeFlags(), StackCount: 50,
			})
		}
		frames, err := rt.ExchangeSoOkChristmasBoxes(c, halloweenSoOkCodename)
		if err != nil {
			t.Fatal(err)
		}
		for _, frame := range frames {
			told = told || bytes.Equal(frame.Payload, limitLine.Payload)
		}
		return bagCount(c, gacha.CardCodename), bagCount(c, progression.SoOkChristmasBoxCodename), told
	}
	roomy := 12
	if cards, left, told := exchange("main", 1); cards != 0 || left != boxes || told {
		t.Fatalf("a full bag took %d cards and left %d boxes", cards, left)
	}
	if cards, left, told := exchange("main", roomy); cards != jewelBoxCardsDailyLimit || left != 0 || !told {
		t.Fatalf("first bag: %d cards, %d boxes left, limit told %t", cards, left, told)
	}
	if cards, left, _ := exchange("main", roomy); cards != 0 || left != 0 {
		t.Fatalf("same account again: %d cards, %d boxes left", cards, left)
	}
	if cards, _, _ := exchange("other", roomy); cards != jewelBoxCardsDailyLimit {
		t.Fatalf("another account: %d cards", cards)
	}
	nowMs += dayMs
	if cards, _, _ := exchange("main", roomy); cards != jewelBoxCardsDailyLimit {
		t.Fatalf("next day: %d cards", cards)
	}
}
