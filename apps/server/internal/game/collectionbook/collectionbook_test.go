/*
===========================================================================

collectionbook_test.go - the Collection Book's table and predicates

The table is native data (research/findings/forgotten-world-collection-book-v1188.md,
sections 1 and 4), so the test pins its shape: four themes of eight, the
32 talisman codenames the item importer stages
(scripts/content/temple_talisman_import.py), every theme-slot pair once, and the
two predicates the theme-reward quests will read.

===========================================================================
*/
package collectionbook

import "testing"

// talismanCodenames is the item importer's list (scripts/content/temple_talisman_import.py
// ITEMS), in staging order. The book rows must name exactly these.
var talismanCodenames = []string{
	"ITEM_TALISMAN_TOGUI_RED_TEARS",
	"ITEM_TALISMAN_TOGUI_WESTERN_SCRIPTURES",
	"ITEM_TALISMAN_TOGUI_TOGUI_MASK",
	"ITEM_TALISMAN_TOGUI_RED_TALISMAN",
	"ITEM_TALISMAN_TOGUI_PUPPETS",
	"ITEM_TALISMAN_TOGUI_KITCHEN_KNIFE",
	"ITEM_TALISMAN_TOGUI_SPELL_PAPERS",
	"ITEM_TALISMAN_TOGUI_ELDER_STAFF",
	"ITEM_TALISMAN_FLAME_FIRE_FLOWER",
	"ITEM_TALISMAN_FLAME_HORNED_CATTLE",
	"ITEM_TALISMAN_FLAME_FLAME_OF_OBLIVION",
	"ITEM_TALISMAN_FLAME_FLAME_PAPERS",
	"ITEM_TALISMAN_FLAME_HEARTHSTONE_FLAME",
	"ITEM_TALISMAN_FLAME_ENCHANTRESS_NECKLACE",
	"ITEM_TALISMAN_FLAME_HONGHAEAH_ARMOR",
	"ITEM_TALISMAN_FLAME_FIRE_DRAGON_SWORD",
	"ITEM_TALISMAN_WRECK_A_SILVER_PENDANT",
	"ITEM_TALISMAN_WRECK_A_COBALT_EMERALD",
	"ITEM_TALISMAN_WRECK_A_LOGBOOK",
	"ITEM_TALISMAN_WRECK_A_LOVE_LETTER",
	"ITEM_TALISMAN_WRECK_A_PORTRAIT_WOMAN",
	"ITEM_TALISMAN_WRECK_A_JEWELRY_BOX",
	"ITEM_TALISMAN_WRECK_A_DIAMOND_WATCHES",
	"ITEM_TALISMAN_WRECK_A_MERMAID_TEARS",
	"ITEM_TALISMAN_WRECK_B_BROKEN_KEY",
	"ITEM_TALISMAN_WRECK_B_LARGE_TONGS",
	"ITEM_TALISMAN_WRECK_B_PHANTOM_HALF",
	"ITEM_TALISMAN_WRECK_B_EVIL_HEART",
	"ITEM_TALISMAN_WRECK_B_REVENGEFUL_SPIRIT_BEADS",
	"ITEM_TALISMAN_WRECK_B_HOOK_HAND",
	"ITEM_TALISMAN_WRECK_B_COMMANDER_PATCH",
	"ITEM_TALISMAN_WRECK_B_SERENITY_TEARS",
}

/*
================
TestThemeByCodeNameAndRegisteredCount

The quest scripts name a theme by codename (LuaSetTalismanMissionData), and
the theme-reward quests read its registered count as their progress. An
unknown codename or theme resolves nothing.
================
*/
func TestThemeByCodeNameAndRegisteredCount(t *testing.T) {
	t.Parallel()

	theme, ok := ThemeByCodeName("THEME_GOD_WRECK_GREEN_DEEP_SEE")
	if !ok || theme.ID != ThemeWreckGreenDeepSea || theme.CompleteNum != SlotsPerTheme {
		t.Fatalf("theme = %+v, %v", theme, ok)
	}
	if _, ok := ThemeByCodeName("THEME_GOD_NOT_IN_THE_BOOK"); ok {
		t.Fatal("an unknown theme codename resolved")
	}
	if got := RegisteredCount(nil, ThemeWreckGreenDeepSea); got != 0 {
		t.Fatalf("empty book count = %d, want 0", got)
	}
	book, _ := Register(nil, uint8(ThemeWreckGreenDeepSea), 3)
	book, _ = Register(book, uint8(ThemeWreckGreenDeepSea), 6)
	if got := RegisteredCount(book, ThemeWreckGreenDeepSea); got != 2 {
		t.Fatalf("count = %d, want 2", got)
	}
	if got := RegisteredCount(book, ThemeToguiRedBlood); got != 0 {
		t.Fatalf("unregistered theme count = %d, want 0", got)
	}
	if got := RegisteredCount(book, 99); got != 0 {
		t.Fatalf("unknown theme count = %d, want 0", got)
	}
	if ThemeAccomplished(book, ThemeWreckGreenDeepSea) {
		t.Fatal("two of eight reads accomplished")
	}
}

/*
================
TestTableShape

Four themes, eight slots each, every pair once, and the codenames equal
the importer's 32.
================
*/
func TestTableShape(t *testing.T) {
	t.Parallel()

	if len(Themes()) != 4 {
		t.Fatalf("themes: %d, want 4", len(Themes()))
	}
	if len(Items()) != 32 {
		t.Fatalf("items: %d, want 32", len(Items()))
	}
	seen := map[[2]uint8]bool{}
	for _, theme := range Themes() {
		if theme.CompleteNum != SlotsPerTheme {
			t.Fatalf("%s completes at %d, want %d", theme.CodeName, theme.CompleteNum, SlotsPerTheme)
		}
	}
	for _, item := range Items() {
		pair := [2]uint8{uint8(item.ThemeID), item.Slot}
		if seen[pair] {
			t.Fatalf("%s repeats theme %d slot %d", item.CodeName, item.ThemeID, item.Slot)
		}
		seen[pair] = true
	}
	if len(seen) != 32 {
		t.Fatalf("theme-slot pairs: %d, want 32", len(seen))
	}
	got := make(map[string]bool, len(Items()))
	for _, item := range Items() {
		got[item.CodeName] = true
	}
	for _, code := range talismanCodenames {
		if !got[code] {
			t.Errorf("book does not name %s", code)
		}
		delete(got, code)
	}
	if len(got) != 0 {
		t.Errorf("book names codenames the importer does not stage: %v", got)
	}
}

/*
================
TestLookup

An item resolves to its theme and slot; a codename the book does not
name is refused (the native error 2 arm).
================
*/
func TestLookup(t *testing.T) {
	t.Parallel()

	for _, item := range Items() {
		themeID, slot, ok := Lookup(item.CodeName)
		if !ok || themeID != uint8(item.ThemeID) || slot != item.Slot {
			t.Fatalf("%s: got (%d,%d,%t), want (%d,%d,true)", item.CodeName, themeID, slot, ok, item.ThemeID, item.Slot)
		}
	}
	if _, _, ok := Lookup("ITEM_TALISMAN_NOT_IN_THE_BOOK"); ok {
		t.Fatal("an unknown codename resolved")
	}
}

/*
================
TestRegisterAndDuplicate

One registration sets one bit; the same slot again is refused and leaves
the map as it was (the native 0x1818 arm).
================
*/
func TestRegisterAndDuplicate(t *testing.T) {
	t.Parallel()

	book, ok := Register(nil, uint8(ThemeToguiRedBlood), 1)
	if !ok || book[ThemeToguiRedBlood] != 1 {
		t.Fatalf("first registration: %v %#x", ok, book)
	}
	again, ok := Register(book, uint8(ThemeToguiRedBlood), 1)
	if ok || again[ThemeToguiRedBlood] != 1 {
		t.Fatalf("duplicate registration was accepted: %v %#x", ok, again)
	}
	if _, ok := Register(book, uint8(ThemeToguiRedBlood), 0); ok {
		t.Fatal("slot 0 was accepted")
	}
	if _, ok := Register(book, uint8(ThemeToguiRedBlood), 9); ok {
		t.Fatal("slot 9 was accepted")
	}
}

/*
================
TestItemRegisteredAndThemeAccomplished

The item predicate reads its own bit. The theme predicate holds only at
CompleteNum (8), never at seven.
================
*/
func TestItemRegisteredAndThemeAccomplished(t *testing.T) {
	t.Parallel()

	var book map[uint32]uint32
	for slot := uint8(1); slot < SlotsPerTheme; slot++ {
		book, _ = Register(book, uint8(ThemeWreckBlameSea), slot)
	}
	last := Item{CodeName: "ITEM_TALISMAN_WRECK_B_SERENITY_TEARS", ThemeID: ThemeWreckBlameSea, Slot: 8}
	if ItemRegistered(book, last.CodeName) {
		t.Fatal("the eighth item reads registered before it is")
	}
	if ThemeAccomplished(book, ThemeWreckBlameSea) {
		t.Fatal("a theme with seven of eight reads accomplished")
	}
	book, _ = Register(book, uint8(last.ThemeID), last.Slot)
	if !ItemRegistered(book, last.CodeName) {
		t.Fatal("the eighth item reads unregistered after its registration")
	}
	if !ThemeAccomplished(book, ThemeWreckBlameSea) {
		t.Fatal("a complete theme reads unaccomplished")
	}
	if ThemeAccomplished(book, ThemeToguiRedBlood) {
		t.Fatal("an empty theme reads accomplished")
	}
	if ThemeAccomplished(book, 99) {
		t.Fatal("an unknown theme reads accomplished")
	}
}
