/*
===========================================================================

system-menu.ts - Escape menu geometry and its experimental entry

Native 5D1920 (v1.150) and BF5540 (v1.696) load ifsystemwnd, hide the
customer support row (12) and stack Options, Game Guide, Restart and Exit
(10, 11, 13, 14) 0x22 apart. The approved Experimental entry adds one row
below Options in the same art. Nothing else: the port-only windows and the
later client's Collection Book and Title open from the feature menu beside
the minimap (platform/feature-menu.ts) or, with the v1.696 interface on,
from its under menu bar, where the later client opens them.

===========================================================================
*/
import type { AuthoredLayout } from "./authored-layout";
import type { UiRect } from "@/engine/contracts/ui";

export const SYSTEM_MENU_HEIGHT = 246; // the native frame plus the Experimental row
export const EXPERIMENTAL_MENU_ID = 15;
const ROW_HEIGHT = 34; // 0x22, 5D1920's row pitch
const MENU_ROWS = [ 10, 15, 11, 13, 14 ] as const; // 15 is EXPERIMENTAL_MENU_ID
const OPTION_ROW_ID = 10; // the row whose art the Experimental row borrows
const MENU_WIDTH = 214; // ifsystemwnd frame width
const NATIVE_INNER_HEIGHT = 151; // GDR_SYSTEM_FRAME for the four native rows
const NATIVE_TILE_HEIGHT = 112; // GDR_SYSTEM_BGTILE for the four native rows
const ROW_LEFT = 31; // the rows' x inside the frame
const FIRST_ROW_TOP = 58; // slot 0's y inside the frame

/*
================
systemMenu

The native rows plus the Experimental row, which borrows the Option
row's art.
================
*/
export function systemMenu( layout: AuthoredLayout, x: number, y: number ) {
	const at = ( a: number, b: number, w: number, h: number ): UiRect => [ x + a, y + b, w, h ];
	const frame = layout.GDR_SYSTEM_FRAME!, tile = layout.GDR_SYSTEM_BGTILE!;
	return {
		frame: at( 0, 0, MENU_WIDTH, SYSTEM_MENU_HEIGHT ),
		inner: at( frame.rect[0], frame.rect[1], frame.rect[2], NATIVE_INNER_HEIGHT + ROW_HEIGHT ),
		tile: at( tile.rect[0], tile.rect[1], tile.rect[2], NATIVE_TILE_HEIGHT + ROW_HEIGHT ),
		buttons: MENU_ROWS.map( ( id, index ) => {
			const node = Object.values( layout ).find( n =>
				n.id === (id === EXPERIMENTAL_MENU_ID ? OPTION_ROW_ID : id)
			);
			if ( !node ) throw Error( "Missing System menu control" );
			return { ...node, id, rect: [ ROW_LEFT, FIRST_ROW_TOP + ROW_HEIGHT * index, ...node.size ] as UiRect };
		} )
	};
}
