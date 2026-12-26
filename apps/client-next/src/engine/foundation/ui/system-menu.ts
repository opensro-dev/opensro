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
import { nativeImagePrefix } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredControl, AuthoredLayout } from "./authored-layout";

export const SYSTEM_MENU_HEIGHT = 246; // the native frame plus the Experimental row
const MENU_FRAME = "Media/interface/frame/mframe_wnd_"; // the main frame every window wears
const ROW_HEIGHT = 34; // 0x22, 5D1920's row pitch
const MENU_WIDTH = 214; // ifsystemwnd frame width
const NATIVE_INNER_HEIGHT = 151; // GDR_SYSTEM_FRAME for the four native rows
const NATIVE_TILE_HEIGHT = 112; // GDR_SYSTEM_BGTILE for the four native rows
const ROW_LEFT = 31; // the rows' x inside the frame
const FIRST_ROW_TOP = 58; // slot 0's y inside the frame

// The rows from the top, each with the control whose art it wears. The
// Experimental row borrows the Option button and brings its own caption.
const MENU_ROWS = [
	{ row: "option", control: 10, caption: null },
	{ row: "experimental", control: 10, caption: "Experimental" },
	{ row: "guide", control: 11, caption: null },
	{ row: "restart", control: 13, caption: null },
	{ row: "exit", control: 14, caption: null }
] as const;
export type SystemMenuRow = typeof MENU_ROWS[number]["row"];

/*
================
withHeight
================
*/
function withHeight( node: AuthoredControl, height: number ): AuthoredControl {
	return { ...node, rect: [ node.rect[0], node.rect[1], node.rect[2], height ] };
}

/*
================
systemMenu

The menu's controls, each placed from the window's corner: the main frame,
the page's ring and tile grown by the added row, and the buttons.
================
*/
export function systemMenu( layout: AuthoredLayout ) {
	const ring = layout.GDR_SYSTEM_FRAME!, tile = layout.GDR_SYSTEM_BGTILE!;
	const frame: AuthoredControl = {
		...ring,
		texture: nativeImagePrefix( MENU_FRAME ),
		rect: [ 0, 0, MENU_WIDTH, SYSTEM_MENU_HEIGHT ]
	};
	const chrome: AuthoredLayout = {
		GDR_SYSTEM_FRAME: withHeight( ring, NATIVE_INNER_HEIGHT + ROW_HEIGHT ),
		GDR_SYSTEM_BGTILE: withHeight( tile, NATIVE_TILE_HEIGHT + ROW_HEIGHT )
	};
	const buttons = MENU_ROWS.map( ( { row, control, caption }, index ) => {
		const art = Object.values( layout ).find( node => node.id === control );
		if ( !art ) throw Error( "Missing System menu control" );
		const node: AuthoredControl = {
			...art,
			rect: [ ROW_LEFT, FIRST_ROW_TOP + ROW_HEIGHT * index, ...art.size ]
		};
		return { row, node, caption };
	} );
	return { frame, chrome, buttons };
}
