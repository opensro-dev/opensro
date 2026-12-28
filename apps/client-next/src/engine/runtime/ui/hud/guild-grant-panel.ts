/*
===========================================================================

guild-grant-panel.ts - the guild window's grant-powers panel

The authored grant page (ifguildgrantpower) drawn over its slot layout:
one row per member with a checkbox for each right, and the OK and Cancel
buttons. ui.ts keeps the panel state and the copies; this module draws it.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import { authoredRect, type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

const ROOT = "Media/";
// Inference from the authored list/slot extents: five 402x24 bar children.
// The count is the HUD's own (GRANT_VISIBLE_ROWS) and comes in the view.
const GRANT_ROW_STEP = 23;
const GRANT_ROW_WIDTH = 402;
const GRANT_ROW_HEIGHT = 24;

/*
================
GuildGrantPaint

The frame's own drawing steps, lent by ui.ts: the authored page, its
controls and the authored nodes and picture this panel draws.
================
*/
export type GuildGrantPaint = Pick<
	AuthoredControlPaint,
	"authoredText" | "authoredImage" | "authoredLabeledButton" | "nativePage" | "image"
>;

/*
================
GuildGrantRow

One member's row: its id and name, and the right bits it is granted.
================
*/
export interface GuildGrantRow {
	readonly row: { readonly id: number; readonly name: string; };
	readonly mask: number;
}

/*
================
GuildGrantView

The panel's page and slot layouts, where they stand, the visible rows,
the right bits in their column order and the text lookup.
================
*/
export interface GuildGrantView {
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly x: number;
	readonly y: number;
	readonly editable: boolean;
	readonly rows: readonly GuildGrantRow[];
	// How many bar rows the page carries, drawn whether or not a member fills them.
	readonly rowCount: number;
	readonly rights: readonly number[];
	readonly copy: ( key: string ) => string;
}

/*
================
drawGuildGrantPanel

The grant panel: the title, the five row bars, each member's name and
checkbox columns, and the OK (disabled without the right) and Cancel.
================
*/
export function drawGuildGrantPanel( frame: UiAuthoredFrame, draw: GuildGrantPaint, view: GuildGrantView ) {
	const { page, slot, x: ox, y: oy, editable, rows, rowCount, rights, copy } = view;
	const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
		slotAt = ( id: number ) => Object.values( slot ).find( n => n.id === id )!,
		list = at( 6 );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: [ 4, 5 ] } );
	draw.authoredImage( frame, { node: at( 11 ), ox, oy } );
	draw.authoredText( frame, { node: at( 11 ), ox, oy, value: copy( at( 11 ).text ) } );
	for ( let i = 0; i < rowCount; i++ ) {
		const bar = barChrome(
			[ ox + list.rect[0], oy + list.rect[1] + i * GRANT_ROW_STEP, GRANT_ROW_WIDTH, GRANT_ROW_HEIGHT ],
			barParts().map( part => nativeImage( ROOT + "interface/ifcommon/com_bar01_" + part + ".ddj" ) ),
			frame.resources.size,
			frame.full
		);
		frame.paths.push( ...bar.paths );
		frame.quads.push( ...bar.quads );
	}
	rows.forEach( ( { row, mask }, i ) => {
		const rx = ox + list.rect[0], ry = oy + list.rect[1] + i * GRANT_ROW_STEP;
		draw.authoredText( frame, { node: slotAt( 10 ), ox: rx, oy: ry, value: row.name } );
		rights.forEach( ( right, column ) => {
			const box = slotAt( 11 + column ), boxRect = authoredRect( box, rx, ry );
			// ifcheckbox owns the mark; com_checkbutton02 has no _on sibling.
			draw.authoredImage( frame, { node: box, ox: rx, oy: ry } );
			if ( mask & right ) {
				draw.image( frame, { r: [ boxRect[0], boxRect[1], 16, 16 ], path: tickBoxArt( "check", true ) } );
			}
			frame.controls.push( {
				id: "guild-grant:" + row.id + ":" + right,
				label: copy( at( 12 + column ).text ),
				rect: authoredRect( box, rx, ry ),
				kind: "button",
				selected: !!(mask & right),
				disabled: !editable
			} );
		} );
	} );
	draw.authoredLabeledButton( frame, {
		node: at( 4 ),
		ox,
		oy,
		id: "guild-grant-ok",
		caption: copy( at( 4 ).text ),
		disabled: !editable
	} );
	draw.authoredLabeledButton( frame, {
		node: at( 5 ),
		ox,
		oy,
		id: "guild-grant-cancel",
		caption: copy( at( 5 ).text )
	} );
}
