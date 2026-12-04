/*
===========================================================================

party-match-columns.ts - the Party Matching list's short columns, centered

Port-only, not native (owner 2026-12-04: "the UI / UX alignment are ugly
... fix this, even if its non native"). The original ifpartymatchslot.txt
cells are narrower than their own text: GDR_PARTYMATCH_SLOT_RACE is 31
pixels wide and "Chinese" draws 47, so it runs to within two pixels of the
leader's name and the row reads "Chinese Bapior"; OBJECT is 37 wide and
"Hunting" draws 43. Both clients draw the text left-aligned from those
cells (v1.150 63D040, v1.696 B31270 set control 0xC's text).

Here the race and purpose values are centered across their header
column instead: from the header button's left edge to the next header
button's (ifpartymatch.txt, 48 pixels each), the slot's own cell giving
the row's top and height. Every other column keeps its authored cell.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";

// The slot value whose cell becomes its header column: the header button
// that starts the column, and the one that starts the next column.
export const PARTY_MATCH_CENTERED_COLUMNS = {
	RACE: [ "GDR_PARTYMATCH_SLOTLIST_RACE_BTN", "GDR_PARTYMATCH_SLOTLIST_NAME_BTN" ],
	OBJECT: [ "GDR_PARTYMATCH_SLOTLIST_OBJECT_BTN", "GDR_PARTYMATCH_SLOTLIST_NUM_BTN" ]
} as const;
// The text alignment that centers a value in its cell (GlyphStyle.hAlign).
export const PARTY_MATCH_CENTER_ALIGN = 1;

/*
================
partyMatchColumnCell

The cell a slot value draws in, and its alignment: the header column,
centered, for a key in PARTY_MATCH_CENTERED_COLUMNS whose two header
buttons the window carries; the authored cell and alignment otherwise.
windowX is the window's left edge, the origin of its header buttons.
================
*/
export function partyMatchColumnCell(
	key: string,
	cell: UiRect,
	hAlign: number,
	page: Readonly<Record<string, AuthoredControl | undefined>>,
	windowX: number
): { rect: UiRect; hAlign: number; } {
	const column: readonly [string, string] | undefined =
		(PARTY_MATCH_CENTERED_COLUMNS as Readonly<Record<string, readonly [string, string]>>)[key];
	const first = column && page[column[0]], next = column && page[column[1]];
	if ( !first || !next || next.rect[0] <= first.rect[0] ) return { rect: cell, hAlign };
	return {
		rect: [ windowX + first.rect[0], cell[1], next.rect[0] - first.rect[0], cell[3] ],
		hAlign: PARTY_MATCH_CENTER_ALIGN
	};
}
