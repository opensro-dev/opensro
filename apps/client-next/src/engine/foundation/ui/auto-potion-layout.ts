/*
===========================================================================

auto-potion-layout.ts - the Auto Potion window's larger, tabbed layout

Port-only, not native. With the companion recovery option on, the window
grows two tabs and the vigor rows. Its controls keep their authored art and
take these places, in native pixels, instead of the authored ones.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl, AuthoredLayout } from "./authored-layout";

const PAGE = "GDR_AUTO_POTION_";
const SLOT = "GDR_AUTOPOTION_SLOT_";

const PAGE_RECTS = [
	[ "FRAME_2", [ 24, 75, 366, 114 ] ],
	[ "SLOT_HP", [ 23, 201, 367, 73 ] ],
	[ "SLOT_MP", [ 23, 281, 367, 73 ] ],
	[ "ABNORMAL_CHECKBOX", [ 30, 529, 16, 16 ] ],
	[ "ABNORMAL_NAME", [ 53, 531, 105, 16 ] ],
	[ "ABNORMAL_QUICKSLOT_BELT_STA", [ 156, 531, 45, 12 ] ],
	[ "ABNORMAL_QUICKSLOT_STA", [ 270, 531, 50, 12 ] ],
	[ "ABNORMAL_QUICKSLOT_BELT_COMBOBOX", [ 208, 527, 57, 20 ] ],
	[ "ABNORMAL_QUICKSLOT_COMBOBOX", [ 326, 527, 57, 20 ] ],
	[ "DELAY_CHECKBOX", [ 30, 567, 16, 16 ] ],
	[ "DELAY_NAME", [ 53, 570, 180, 16 ] ],
	[ "DELAY_VERTSPINCTRL", [ 326, 564, 58, 25 ] ]
] as const;
const VIGOR_HP = [ 23, 361, 367, 73 ] as const;
const VIGOR_MP = [ 23, 441, 367, 73 ] as const;
// The frame and its tile end this far above the window's own bottom.
const FRAME_BOTTOM = 75;
const TILE_BOTTOM = 99;

// How far each control of a row moves right, and its new width (null keeps the authored one).
const SLOT_MOVES = [
	[ "NAME", -2, 56 ],
	[ "DATA", 31, null ],
	[ "DATA_UNIT_STA", 31, null ],
	[ "QUICKSLOT_BELT_STA", 20, null ],
	[ "QUICKSLOT_STA", 20, null ],
	[ "QUICKSLOT_BELT_COMBOBOX", 20, null ],
	[ "QUICKSLOT_COMBOBOX", 21, null ],
	[ "SLIDERCTRL", 0, 354 ],
	[ "CENTER_STA", 10, null ],
	[ "MAX_STA", 20, null ]
] as const;
const VALUE_BOX_LEFT = 85;

/*
================
placed
================
*/
function placed( node: AuthoredControl, rect: UiRect ): AuthoredControl {
	return { ...node, rect };
}

/*
================
expandedPotionPage
================
*/
export function expandedPotionPage( page: AuthoredLayout, height: number ): AuthoredLayout {
	const out: Record<string, AuthoredControl> = { ...page };
	for ( const [name, rect] of PAGE_RECTS ) out[PAGE + name] = placed( page[PAGE + name]!, rect );
	out[PAGE + "FRAME_1"] = placed( page[PAGE + "FRAME_1"]!, [ 13, 62, 388, height - FRAME_BOTTOM ] );
	out[PAGE + "BG_1"] = placed( page[PAGE + "BG_1"]!, [ 25, 74, 364, height - TILE_BOTTOM ] );
	out[PAGE + "SLOT_VIGORHP"] = placed( page[PAGE + "SLOT_HP"]!, VIGOR_HP );
	out[PAGE + "SLOT_VIGORMP"] = placed( page[PAGE + "SLOT_MP"]!, VIGOR_MP );
	return out;
}

/*
================
expandedPotionSlot
================
*/
export function expandedPotionSlot( slot: AuthoredLayout ): AuthoredLayout {
	const out: Record<string, AuthoredControl> = { ...slot };
	for ( const [name, right, width] of SLOT_MOVES ) {
		const node = slot[SLOT + name]!, r = node.rect;
		out[SLOT + name] = placed( node, [ r[0] + right, r[1], width ?? r[2], r[3] ] );
	}
	// Only x moves: the box keeps its authored y of 8, so the value (authored
	// y 11) puts its ink 6 px under the box's top edge, as retail does.
	const box = slot[SLOT + "DATA_BOX"]!;
	out[SLOT + "DATA_BOX"] = placed( box, [ VALUE_BOX_LEFT, box.rect[1], 0, 0 ] );
	return out;
}
