/*
===========================================================================

combo-popup-list.ts - draws a combo box's open list

CIFComboBox_OpenList (51EA20): the list under its box, one button per
visible row (<prefix>-choice:<index>) and the scroll bar
(<prefix>-combo-scroll) when the entries outrun the rows. The Magic POP
selection and the stall network open it; each keeps which box is open and
where its list stands.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import {
	comboListLayout,
	POPUP_LIST_HOVER_BAR,
	POPUP_LIST_HOVER_TEXT,
	POPUP_LIST_PRESSED_TEXT,
	popupListRowBar
} from "@/engine/foundation/ui/combo-box";
import { stretchRing, stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import type { UiFrame } from "../frame/frame-contract";

const RING_ART = "Media/interface/ifcommon/com_blacksquare_";
const BLACK = [ 0, 0, 0, 1 ] as const;
const WHOLE: UiRect = [ 0, 0, 1, 1 ];

/*
================
ComboPopupList

anchor is the closed box, rows the most it shows at once, first the row its
list starts on and lineHeight the text's height.
================
*/
export interface ComboPopupList {
	readonly anchor: UiRect;
	readonly entries: readonly string[];
	readonly rows: number;
	readonly first: number;
	readonly prefix: string;
	readonly lineHeight: number;
}

/*
================
rowColor

The popup list's row look (combo-box.ts POPUP_LIST_*): pressed text blue,
hovered pale yellow, else white.
================
*/
function rowColor( frame: UiFrame, id: string ): UiQuad["color"] {
	if ( frame.pressed === id ) return POPUP_LIST_PRESSED_TEXT;
	return frame.hover === id ? POPUP_LIST_HOVER_TEXT : frame.white;
}

/*
================
drawRow

One entry, with a bar behind it under the pointer.
================
*/
function drawRow( frame: UiFrame, spec: { id: string; entry: string; r: UiRect; lineHeight: number; } ) {
	const { id, entry, r, lineHeight } = spec;
	if ( frame.hover === id || frame.pressed === id ) {
		frame.quads.push( {
			rect: popupListRowBar( r, lineHeight ),
			uv: WHOLE,
			color: POPUP_LIST_HOVER_BAR,
			rightColor: POPUP_LIST_HOVER_BAR,
			texture: "",
			clip: frame.full
		} );
	}
	frame.quads.push( ...frame.text.quads( entry, r, r, rowColor( frame, id ) ) );
	frame.controls.push( { id, label: entry, rect: r, kind: "button" } );
}

/*
================
drawComboPopupList

Returns the list's scroll range.
================
*/
export function drawComboPopupList( frame: UiFrame, list: ComboPopupList ): number {
	const { anchor, entries, rows, first, prefix, lineHeight } = list, { full, resources } = frame;
	const layout = comboListLayout( anchor, entries.length, rows, lineHeight, first );
	const art = stretchRingParts().map( part => nativeImage( RING_ART + part + ".ddj" ) );
	const ring = stretchRing( layout.popup, art, resources.size, full );

	frame.quads.push( { rect: layout.popup, color: BLACK, texture: "", uv: WHOLE, clip: full } );
	frame.paths.push( ...ring.paths );
	frame.quads.push( ...ring.quads );
	frame.blocks.push( layout.popup );
	for ( const { index, rect } of layout.rows ) {
		drawRow( frame, { id: prefix + "-choice:" + index, entry: entries[index]!, r: rect, lineHeight } );
	}
	if ( !layout.track ) return layout.range;
	const scroll = chatScrollbar(
		prefix + "-combo-scroll",
		layout.track,
		entries.length,
		rows,
		layout.range - layout.first,
		resources.size,
		full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
	return layout.range;
}
