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
import type { UiAuthoredFrame } from "../frame/frame-contract";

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
export interface GuildGrantPaint {
	readonly frame: UiAuthoredFrame;
	authoredText( node: AuthoredControl, ox: number, oy: number, value: string, fit?: boolean ): void;
	authoredImage( node: AuthoredControl, ox: number, oy: number, path?: string ): void;
	authoredLabeledButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled?: boolean
	): void;
	nativePage( layout: AuthoredLayout, ox: number, oy: number, exclude?: readonly number[] ): void;
	image( r: UiRect, path: string, color?: Color ): void;
}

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
export function drawGuildGrantPanel( paint: GuildGrantPaint, view: GuildGrantView ) {
	const frame = paint.frame, { page, slot, x: ox, y: oy, editable, rows, rowCount, rights, copy } = view;
	const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
		slotAt = ( id: number ) => Object.values( slot ).find( n => n.id === id )!,
		list = at( 6 );
	paint.nativePage( page, ox, oy, [ 4, 5 ] );
	paint.authoredImage( at( 11 ), ox, oy );
	paint.authoredText( at( 11 ), ox, oy, copy( at( 11 ).text ) );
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
		paint.authoredText( slotAt( 10 ), rx, ry, row.name );
		rights.forEach( ( right, column ) => {
			const box = slotAt( 11 + column ), boxRect = authoredRect( box, rx, ry );
			// ifcheckbox owns the mark; com_checkbutton02 has no _on sibling.
			paint.authoredImage( box, rx, ry );
			if ( mask & right ) paint.image( [ boxRect[0], boxRect[1], 16, 16 ], tickBoxArt( "check", true ) );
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
	paint.authoredLabeledButton( at( 4 ), ox, oy, "guild-grant-ok", copy( at( 4 ).text ), !editable );
	paint.authoredLabeledButton( at( 5 ), ox, oy, "guild-grant-cancel", copy( at( 5 ).text ) );
}
