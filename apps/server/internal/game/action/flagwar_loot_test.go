/*
===========================================================================

flagwar_loot_test.go - Capture the Flag leads to no Seal of Sun

===========================================================================
*/
package action

import (
	"bytes"
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/instance"
)

// arenaLootSeeds is how many kills the Seal of Sun test rolls on each side.
const arenaLootSeeds = 400

// petSunSuffix ends the code name of every Seal of Sun pet piece.
const petSunSuffix = "_SUN"

/*
================
TestFlagWarTrophyExchangeRunsYearRound

Outside every event window, with earned cards on: three trophies buy three
gifts, none of them a card, and the Jewel Box beside them stays.
================
*/
func TestFlagWarTrophyExchangeRunsYearRound(t *testing.T) {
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
	last := flagWarTrophyGifts[len(flagWarTrophyGifts)-1].Codename
	if got, _ := earnedCards(c); got != 0 || len(*events) != 0 || bagCount(c, last) != 3 || bagCount(c, flagWarTrophyCodename) != 0 || bagCount(c, progression.SoOkChristmasBoxCodename) != 1 {
		t.Fatalf("bad trophy exchange %+v", c.MissionInventory)
	}
	frames, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename)
	if err != nil || len(frames) != 1 || !bytes.Equal(lastDialogue(t, frames), wire.EncodeNpcDialogAnswer("SN_TALK_CTF_TROPHY_EMPTY")) {
		t.Fatal("no trophy", frames, err)
	}
}

/*
================
TestFlagWarTrophyShippedGiftsAndFullBag

Every gift is in the shipped data and rolled at its own weight; a full bag
keeps its trophies.
================
*/
func TestFlagWarTrophyShippedGiftsAndFullBag(t *testing.T) {
	c := testCharacter()
	items := shippedItems(t)
	rt, _ := newTestRuntime(c, items)
	rt.FlagWar.TrophyExchange = true
	ref, ok := items.ItemRefByCodename(flagWarTrophyCodename)
	if !ok {
		t.Fatal("missing CTF trophy")
	}
	trophy := enterworld.InventoryRow{Slot: 20, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1}
	gifts := flagWarTrophyGifts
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
TestFlagWarTrophyExchangeNamesItsGifts

Two scrolls that join stacks already in the bag: the client prints no gain
line for them, so the top line has to name them. What does not fit one
notice is counted, and a full bag's line says what is left.
================
*/
func TestFlagWarTrophyExchangeNamesItsGifts(t *testing.T) {
	c := testCharacter()
	items := shippedItems(t)
	rt, _ := newTestRuntime(c, items)
	rt.FlagWar.TrophyExchange = true
	row := func(slot int64, codename string, count int64) enterworld.InventoryRow {
		ref, ok := items.ItemRefByCodename(codename)
		if !ok {
			t.Fatal("missing", codename)
		}
		return enterworld.InventoryRow{Slot: slot, RefObjID: ref.RefObjID, Codename: codename, TypeFlags: ref.TypeFlags(), StackCount: count}
	}
	const trigger, dodging = "ITEM_ETC_E051123_AGILITY_SCROLL", "ITEM_ETC_E051123_EVATION_SCROLL"
	c.MissionInventory = []enterworld.InventoryRow{row(20, flagWarTrophyCodename, 2), row(21, trigger, 5), row(22, dodging, 5)}
	total, draws := 0.0, map[string]uint32{}
	for _, gift := range flagWarTrophyGifts {
		total += gift.Weight
	}
	start := 0.0
	for _, gift := range flagWarTrophyGifts {
		draws[gift.Codename] = uint32((start + gift.Weight/2) * 32767 / total)
		start += gift.Weight
	}
	order := []string{trigger, dodging}
	rt.DropRoll = func() (uint32, error) {
		next := order[0]
		order = order[1:]
		return draws[next], nil
	}
	frames, err := rt.ExchangeFlagWarTrophies(c, halloweenSoOkCodename)
	if err != nil {
		t.Fatal(err)
	}
	want := chat.EncodeChatNotice("You received: 1 Trigger Scroll, 1 Dodging Scroll")
	if got := frames[len(frames)-2].Payload; !bytes.Equal(got, want) {
		t.Fatalf("banner %q", got)
	}
	ex := rt.flagWarTrophyExchange()
	given := []inventory.Item{{Codename: trigger, Quantity: 1}}
	if got := rt.giftsBanner(ex, given, 3); got != fmt.Sprintf(flagWarTrophyLeftBanner, 1, 3) {
		t.Fatalf("full bag: %q", got)
	}
	for _, gift := range flagWarTrophyGifts {
		given = append(given, inventory.Item{Codename: gift.Codename, Quantity: uint16(gift.Count)})
	}
	if got := rt.giftsBanner(ex, given, 0); got != fmt.Sprintf(flagWarTrophyDoneBanner, len(given)) {
		t.Fatalf("too long to name: %q", got)
	}
}

/*
================
TestFlagWarTrophyGiftsLeadToNoSeal

Neither the Gacha Card nor the two gifts that summon monsters are among them.
================
*/
func TestFlagWarTrophyGiftsLeadToNoSeal(t *testing.T) {
	barred := []string{gacha.CardCodename, progression.SoOkChristmasBoxCodename, "ITEM_ETC_E060526_SUMMON_PARTY_SCROLL_A", "ITEM_ETC_E060517_MON_GENERATION_BOX"}
	for _, gift := range flagWarTrophyGifts {
		if slices.Contains(barred, gift.Codename) {
			t.Errorf("a trophy buys %s", gift.Codename)
		}
	}
}

/*
================
TestNoSealOfSunFallsInTheArena

The same rolls on the same unique leave Seals of Sun in the field, on gear and
on the pet pieces that follow it, and none inside a match, where the Stars stay.
================
*/
func TestNoSealOfSunFallsInTheArena(t *testing.T) {
	rt, c, mob := newEnragedSealRuntime(t)
	rt.AttackPetExpansion, rt.PetGearDropFactor = true, 1
	petSuns := addPetSuns(t, rt.deps.ItemReferences().(staticItemSource))
	kills := func() (suns, pets, stars int) {
		for seed := range uint64(arenaLootSeeds) {
			source := rand.New(rand.NewPCG(seed, seed+1))
			rt.DropRoll = func() (uint32, error) { return uint32(source.IntN(dropRollDomain)), nil }
			drops, _ := rt.planMonsterKillLoot(c, mob, poseOfSpawn(mob), rt.Now().UnixMilli())
			suns += countSeals(rt, drops, enterworld.SealSun)
			stars += countSeals(rt, drops, enterworld.SealStar)
			for _, drop := range drops {
				if petSuns[drop.RefObjID] {
					pets++
				}
			}
		}
		return suns, pets, stars
	}
	if suns, pets, _ := kills(); suns == 0 || pets == 0 {
		t.Fatalf("the field left %d Suns and %d pet Suns: the test proves nothing", suns, pets)
	}
	arena := uint32(instance.Pack(flagWarWorldDefinition, 1))
	c.World.PackedInstance = &arena
	if instance.ID(domain.CharacterWorldInstance(c)).Definition() != flagWarWorldDefinition {
		t.Fatal("the character does not stand in the arena")
	}
	if suns, pets, stars := kills(); suns != 0 || pets != 0 || stars == 0 {
		t.Fatalf("the arena left %d Suns, %d pet Suns and %d Stars, want no Sun", suns, pets, stars)
	}
}

/*
================
addPetSuns

Every Seal of Sun pet piece of the design as an item reference, by its code
name's ending, and the set of their IDs.
================
*/
func addPetSuns(t *testing.T, refs staticItemSource) map[uint32]bool {
	t.Helper()
	ids := map[uint32]bool{}
	for _, degree := range companion.D.Gear {
		for _, piece := range degree.Items {
			code := piece.Codename + petSunSuffix
			if _, _, ok := companion.GearByCodename(code); !ok {
				continue
			}
			addBonusPetCollar(t, refs, code)
			ids[refs[code].RefObjID] = true
		}
	}
	return ids
}

/*
================
countSeals
================
*/
func countSeals(rt *Runtime, drops []grounditem.Item, want int) int {
	n := 0
	for _, drop := range drops {
		if tier, sealed := rt.sealTierOf(drop); sealed && tier == want {
			n++
		}
	}
	return n
}
