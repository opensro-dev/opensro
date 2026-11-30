/*
===========================================================================

collection-book.ts - the Collection Book's shapes (v1.188 port, #4898)

With SRO_CAP110_TEMPLE on, the shard keeps every entered session told of
the character's registered Collection Book slots: the port's own snapshot
(0x3FD4) goes out once at enter-world and again after every registration
(port choice 3; natively the book rides the player serialization,
research/findings/forgotten-world-collection-book-v1188.md, section 3).
A theme's mask carries bit slot-1 of every registered talisman, and the
published catalogue (assets/data/collection-book.json) names the four
themes and their 32 talismans.

===========================================================================
*/

/*
================
CollectionBookThemeState

One theme's registered slots: bit slot-1 of `mask` stands for slot
`slot` (1-based). Only a theme with a registered slot is carried.
================
*/
export interface CollectionBookThemeState {
	readonly themeId: number;
	readonly mask: number;
}

/*
================
CollectionBookFeed

The latest snapshot. `revision` rises with every snapshot and never
resets, so a window repaints when the same masks land again.
================
*/
export interface CollectionBookFeed {
	readonly themes: readonly CollectionBookThemeState[];
	readonly revision: number;
}

/*
================
CollectionBookTheme

One catalogue theme: its display-name and description keys (textdata,
resolved by the HUD's copy), its codename, and how many registered slots
complete it (8 in the shipped data).
================
*/
export interface CollectionBookTheme {
	readonly id: number;
	readonly codeName: string;
	readonly nameKey: string;
	readonly descKey: string;
	readonly completeNum: number;
}

/*
================
CollectionBookItem

One catalogue row: the talisman's codename (the server's own key), the
theme and slot it fills, its story key and its big icon below
`imageRoot`.
================
*/
export interface CollectionBookItem {
	readonly codeName: string;
	readonly themeId: number;
	readonly slot: number;
	readonly storyKey: string;
	readonly bigIcon: string;
}

/*
================
CollectionBookCatalog

The published data file (temple_talisman_import.py's publish step).
================
*/
export interface CollectionBookCatalog {
	readonly format: "opensro-collection-book-v1";
	readonly imageRoot: string;
	readonly underbarIcon: string;
	readonly themes: readonly CollectionBookTheme[];
	readonly items: readonly CollectionBookItem[];
}

/*
================
CollectionBookSlotModel

One slot of a theme as the window draws it: the registered flag comes
from the snapshot's mask, everything else from the catalogue. `nameKey`
is the item's display-name symbol, which the later client's item rows
carry as SN_<codename> (itemdata_* column 5, e.g.
SN_ITEM_TALISMAN_TOGUI_RED_TEARS); the catalogue itself names only the
codename the server keys on.
================
*/
export interface CollectionBookSlotModel {
	readonly slot: number;
	readonly codeName: string;
	readonly nameKey: string;
	readonly storyKey: string;
	readonly icon: string;
	readonly registered: boolean;
}

/*
================
CollectionBookThemeModel

One theme with its slots: `count` registered of `completeNum`, and
`accomplished` only at the full count (the server's own predicate,
finding section 4).
================
*/
export interface CollectionBookThemeModel {
	readonly id: number;
	readonly codeName: string;
	readonly nameKey: string;
	readonly descKey: string;
	readonly completeNum: number;
	readonly count: number;
	readonly accomplished: boolean;
	readonly slots: readonly CollectionBookSlotModel[];
}

/*
================
CollectionBookModel

Every catalogue theme in file order. A snapshot's theme the catalogue
does not name is ignored, as the native load skips an unknown theme.
================
*/
export interface CollectionBookModel {
	readonly themes: readonly CollectionBookThemeModel[];
}

/*
================
CollectionBookAsk

The bag row the Collection Book's use-confirm box asks about, revalidated
when Yes answers.
================
*/
export interface CollectionBookAsk {
	readonly slot: number;
	readonly refObjId: number;
}

/*
================
CollectionBookHudState

What the window draws: the published catalogue, the catalogue joined with
the snapshot's masks (null before either arrives), the selected theme, the
open story slot and the use-confirm row.
================
*/
export interface CollectionBookHudState {
	readonly catalog: CollectionBookCatalog | null;
	readonly model: CollectionBookModel | null;
	readonly theme: number;
	readonly story: number | null;
	readonly ask: CollectionBookAsk | null;
}
