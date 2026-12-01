/*
===========================================================================

collectionbook.go - the Forgotten World Collection Book's native table

The v1.188 Collection Book (#4898) has four themes of eight talismans
each. The rows are the client's own collectionbook_theme.txt and
collectionbook_item.txt (research/findings/forgotten-world-collection-book-v1188.md,
sections 1 and 4): a theme names its completion count, and an item's
codename names the theme and the one-based slot it registers into. The
server never accepts a client-supplied theme or slot; it looks both up
from the used item's codename.

It is native to the v1.188 client and absent from v1.150. The
switch SRO_CAP110_TEMPLE ships it, so every caller gates on
SRO_CAP110_TEMPLE (monster.TempleEnabled) before it is consulted.

A book is one character's map of theme ID to a slot bitmask, bit slot-1
(section 3). Nothing in the game removes a registration.

===========================================================================
*/
package collectionbook

import "math/bits"

// The four themes, in the data's order. The code names are the
// collectionbook_theme.txt ThemeCodeName cells.
const (
	ThemeToguiRedBlood     uint32 = 1
	ThemeFlameBurningAbyss uint32 = 2
	ThemeWreckGreenDeepSea uint32 = 3
	ThemeWreckBlameSea     uint32 = 4
)

// SlotsPerTheme is CompleteNum on all four theme rows: a theme is
// accomplished when eight of its eight slots are registered.
const SlotsPerTheme = 8

/*
================
Theme

One collectionbook_theme.txt row: its ID, its code name and how many
slots complete it.
================
*/
type Theme struct {
	ID          uint32
	CodeName    string
	CompleteNum uint8
}

/*
================
Item

One collectionbook_item.txt row: the talisman's codename and the theme
and one-based slot it registers into.
================
*/
type Item struct {
	CodeName string
	ThemeID  uint32
	Slot     uint8
}

/*
================
themes

The four native theme rows, in ID order.
================
*/
var themes = []Theme{
	{ID: ThemeToguiRedBlood, CodeName: "THEME_GOD_TOGUI_RED_BLOOD", CompleteNum: SlotsPerTheme},
	{ID: ThemeFlameBurningAbyss, CodeName: "THEME_GOD_FLAME_BURNING_ABYSS", CompleteNum: SlotsPerTheme},
	{ID: ThemeWreckGreenDeepSea, CodeName: "THEME_GOD_WRECK_GREEN_DEEP_SEE", CompleteNum: SlotsPerTheme},
	{ID: ThemeWreckBlameSea, CodeName: "THEME_GOD_WRECK_BLAME_SEE", CompleteNum: SlotsPerTheme},
}

/*
================
items

The 32 native item rows, in collectionbook_item.txt order (the four
themed sets of eight, in slot order within each theme).
================
*/
var items = []Item{
	{CodeName: "ITEM_TALISMAN_TOGUI_RED_TEARS", ThemeID: ThemeToguiRedBlood, Slot: 1},
	{CodeName: "ITEM_TALISMAN_TOGUI_WESTERN_SCRIPTURES", ThemeID: ThemeToguiRedBlood, Slot: 2},
	{CodeName: "ITEM_TALISMAN_TOGUI_TOGUI_MASK", ThemeID: ThemeToguiRedBlood, Slot: 3},
	{CodeName: "ITEM_TALISMAN_TOGUI_RED_TALISMAN", ThemeID: ThemeToguiRedBlood, Slot: 4},
	{CodeName: "ITEM_TALISMAN_TOGUI_PUPPETS", ThemeID: ThemeToguiRedBlood, Slot: 5},
	{CodeName: "ITEM_TALISMAN_TOGUI_KITCHEN_KNIFE", ThemeID: ThemeToguiRedBlood, Slot: 6},
	{CodeName: "ITEM_TALISMAN_TOGUI_SPELL_PAPERS", ThemeID: ThemeToguiRedBlood, Slot: 7},
	{CodeName: "ITEM_TALISMAN_TOGUI_ELDER_STAFF", ThemeID: ThemeToguiRedBlood, Slot: 8},
	{CodeName: "ITEM_TALISMAN_FLAME_FIRE_FLOWER", ThemeID: ThemeFlameBurningAbyss, Slot: 1},
	{CodeName: "ITEM_TALISMAN_FLAME_HORNED_CATTLE", ThemeID: ThemeFlameBurningAbyss, Slot: 2},
	{CodeName: "ITEM_TALISMAN_FLAME_FLAME_OF_OBLIVION", ThemeID: ThemeFlameBurningAbyss, Slot: 3},
	{CodeName: "ITEM_TALISMAN_FLAME_FLAME_PAPERS", ThemeID: ThemeFlameBurningAbyss, Slot: 4},
	{CodeName: "ITEM_TALISMAN_FLAME_HEARTHSTONE_FLAME", ThemeID: ThemeFlameBurningAbyss, Slot: 5},
	{CodeName: "ITEM_TALISMAN_FLAME_ENCHANTRESS_NECKLACE", ThemeID: ThemeFlameBurningAbyss, Slot: 6},
	{CodeName: "ITEM_TALISMAN_FLAME_HONGHAEAH_ARMOR", ThemeID: ThemeFlameBurningAbyss, Slot: 7},
	{CodeName: "ITEM_TALISMAN_FLAME_FIRE_DRAGON_SWORD", ThemeID: ThemeFlameBurningAbyss, Slot: 8},
	{CodeName: "ITEM_TALISMAN_WRECK_A_SILVER_PENDANT", ThemeID: ThemeWreckGreenDeepSea, Slot: 1},
	{CodeName: "ITEM_TALISMAN_WRECK_A_COBALT_EMERALD", ThemeID: ThemeWreckGreenDeepSea, Slot: 2},
	{CodeName: "ITEM_TALISMAN_WRECK_A_LOGBOOK", ThemeID: ThemeWreckGreenDeepSea, Slot: 3},
	{CodeName: "ITEM_TALISMAN_WRECK_A_LOVE_LETTER", ThemeID: ThemeWreckGreenDeepSea, Slot: 4},
	{CodeName: "ITEM_TALISMAN_WRECK_A_PORTRAIT_WOMAN", ThemeID: ThemeWreckGreenDeepSea, Slot: 5},
	{CodeName: "ITEM_TALISMAN_WRECK_A_JEWELRY_BOX", ThemeID: ThemeWreckGreenDeepSea, Slot: 6},
	{CodeName: "ITEM_TALISMAN_WRECK_A_DIAMOND_WATCHES", ThemeID: ThemeWreckGreenDeepSea, Slot: 7},
	{CodeName: "ITEM_TALISMAN_WRECK_A_MERMAID_TEARS", ThemeID: ThemeWreckGreenDeepSea, Slot: 8},
	{CodeName: "ITEM_TALISMAN_WRECK_B_BROKEN_KEY", ThemeID: ThemeWreckBlameSea, Slot: 1},
	{CodeName: "ITEM_TALISMAN_WRECK_B_LARGE_TONGS", ThemeID: ThemeWreckBlameSea, Slot: 2},
	{CodeName: "ITEM_TALISMAN_WRECK_B_PHANTOM_HALF", ThemeID: ThemeWreckBlameSea, Slot: 3},
	{CodeName: "ITEM_TALISMAN_WRECK_B_EVIL_HEART", ThemeID: ThemeWreckBlameSea, Slot: 4},
	{CodeName: "ITEM_TALISMAN_WRECK_B_REVENGEFUL_SPIRIT_BEADS", ThemeID: ThemeWreckBlameSea, Slot: 5},
	{CodeName: "ITEM_TALISMAN_WRECK_B_HOOK_HAND", ThemeID: ThemeWreckBlameSea, Slot: 6},
	{CodeName: "ITEM_TALISMAN_WRECK_B_COMMANDER_PATCH", ThemeID: ThemeWreckBlameSea, Slot: 7},
	{CodeName: "ITEM_TALISMAN_WRECK_B_SERENITY_TEARS", ThemeID: ThemeWreckBlameSea, Slot: 8},
}

// itemsByCode resolves the used item's codename to its row. The table
// is fixed data, so a repeated codename or an out-of-range slot is a
// build defect: package init refuses it (apps/server/AGENTS.md).
var itemsByCode = func() map[string]Item {
	byCode := make(map[string]Item, len(items))
	for _, item := range items {
		if _, exists := byCode[item.CodeName]; exists {
			panic("collectionbook: repeated codename " + item.CodeName)
		}
		if item.Slot < 1 || item.Slot > SlotsPerTheme {
			panic("collectionbook: slot out of range for " + item.CodeName)
		}
		byCode[item.CodeName] = item
	}
	if len(byCode) != len(themes)*SlotsPerTheme {
		panic("collectionbook: the item table does not hold one row per theme slot")
	}
	for _, theme := range themes {
		slots := 0
		for _, item := range items {
			if item.ThemeID == theme.ID {
				slots++
			}
		}
		if slots != int(theme.CompleteNum) {
			panic("collectionbook: theme " + theme.CodeName + " does not hold CompleteNum rows")
		}
	}
	return byCode
}()

/*
================
Themes

The four native themes, in ID order. Read-only: the slice is the
package's own table.
================
*/
func Themes() []Theme {
	return themes
}

/*
================
ThemeByCodeName

The theme the script names (LuaSetTalismanMissionData's theme argument,
the collectionbook_theme.txt ThemeCodeName cell). The second result is
false for a codename the book does not name: the native quest loader logs
"false Talisman Code in Quest" and refuses the quest (the theme-reward
quest finding, claim 1.4).
================
*/
func ThemeByCodeName(codeName string) (Theme, bool) {
	for _, theme := range themes {
		if theme.CodeName == codeName {
			return theme, true
		}
	}
	return Theme{}, false
}

/*
================
themeByID

The theme row one ID names; false when the table has none.
================
*/
func themeByID(themeID uint32) (Theme, bool) {
	for _, theme := range themes {
		if theme.ID == themeID {
			return theme, true
		}
	}
	return Theme{}, false
}

/*
================
Items

The 32 native item rows, in table order. Read-only.
================
*/
func Items() []Item {
	return items
}

/*
================
Lookup

The theme and one-based slot an item's codename registers into
(collectionbook_item.txt). The second result is false for a codename
the book does not name: the native item-use arm answers error 2.
================
*/
func Lookup(codename string) (themeID, slot uint8, ok bool) {
	item, found := itemsByCode[codename]
	if !found {
		return 0, 0, false
	}
	return uint8(item.ThemeID), item.Slot, true
}

/*
================
slotBit

The mask bit one one-based slot owns, bit slot-1 (section 3).
================
*/
func slotBit(slot uint8) uint32 {
	return uint32(1) << (slot - 1)
}

/*
================
Register

Set a slot's bit in the character's book map, creating the map when the
character has registered nothing yet. The second result is false when
the slot already stands, already-registered being the native error
0x1818 arm; the book is then unchanged. A slot outside 1..CompleteNum
cannot be set and answers false.
================
*/
func Register(book map[uint32]uint32, themeID, slot uint8) (map[uint32]uint32, bool) {
	if slot < 1 || slot > SlotsPerTheme {
		return book, false
	}
	if book == nil {
		book = map[uint32]uint32{}
	}
	bit := slotBit(slot)
	if book[uint32(themeID)]&bit != 0 {
		return book, false
	}
	book[uint32(themeID)] |= bit
	return book, true
}

/*
================
ItemRegistered

Whether the codename's theme-slot bit stands in the book, the native
item predicate (section 4).
================
*/
func ItemRegistered(book map[uint32]uint32, codename string) bool {
	item, found := itemsByCode[codename]
	if !found {
		return false
	}
	return book[item.ThemeID]&slotBit(item.Slot) != 0
}

/*
================
RegisteredCount

How many of the theme's slots stand registered: the popcount of its mask
over SlotsPerTheme bits (section 3). A theme the table does not name is
zero, as is a book with nothing registered.
================
*/
func RegisteredCount(book map[uint32]uint32, themeID uint32) uint32 {
	if _, known := themeByID(themeID); !known {
		return 0
	}
	return uint32(bits.OnesCount32(book[themeID] & ((1 << SlotsPerTheme) - 1)))
}

/*
================
ThemeAccomplished

Whether the theme's registered count equals its CompleteNum, the native
theme predicate (section 4). A theme the table does not name is never
accomplished.
================
*/
func ThemeAccomplished(book map[uint32]uint32, themeID uint32) bool {
	theme, known := themeByID(themeID)
	if !known {
		return false
	}
	return RegisteredCount(book, themeID) == uint32(theme.CompleteNum)
}
