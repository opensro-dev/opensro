/*
===========================================================================

system-menu.ts - Escape menu geometry and its experimental entry

Native 5D1920 removes customer support and compacts four controls. The
approved Experimental entry adds one row below Options using the same art.
Port-only entries (the Event Calendar's, #3532; the Unique Status window's,
#3531; the Consignment Market's, #3529; the Job Honor Rank window's, #3530;
the Attendance Calendar's, #3255; the Main Menu's, #4961 - shown while any
Main Menu child's Experimental row is on; the Main Menu entries',
#4962) add their rows below that while their Experimental rows are on, in the same
art; with none on, the menu is exactly the native-plus-Experimental one.
The Collection Book's row (#4898, a v1.188 port, not a port-only feature)
stands in the same place whenever the shard runs the book: its own icon
rides the row, and with the shard's switch off no row exists.

===========================================================================
*/
import type { AuthoredLayout } from "./authored-layout";
import type { UiRect } from "@/engine/contracts/ui";

export const SYSTEM_MENU_HEIGHT = 246;
export const EXPERIMENTAL_MENU_ID = 15;
export const EVENT_CALENDAR_MENU_ID = 16;
export const UNIQUE_STATUS_MENU_ID = 17;
export const MARKET_MENU_ID = 18;
export const JOB_HONOR_MENU_ID = 19;
export const ATTENDANCE_CALENDAR_MENU_ID = 20;
export const COLLECTION_BOOK_MENU_ID = 21;
export const MAIN_MENU_MENU_ID = 22;
// Port-only, not native (#4962). The Main Menu entries (Event Schedule,
// Achievements, Changelog) are System-menu rows in the same art as the
// other port-only rows; the shard sides them with SRO_MAIN_MENU, and off
// on either setting no row is added. They stand after the Main Menu's own
// row (#4961), which took 22 first.
export const EVENT_SCHEDULE_MENU_ID = 23;
export const ACHIEVEMENTS_MENU_ID = 24;
export const CHANGELOG_MENU_ID = 25;
const ROW_HEIGHT = 34;

/*
================
systemMenuHeight

The frame's height for the rows shown: SYSTEM_MENU_HEIGHT carries the
Experimental row; each extra row adds one more.
================
*/
export function systemMenuHeight( extras: number ): number {
	return SYSTEM_MENU_HEIGHT + extras * ROW_HEIGHT;
}

/*
================
systemMenu

extras lists the menu ids of the extra rows, inserted after the
Experimental row in list order; each borrows the Option row's art, as
the Experimental row does. The native row ids are 10, 11, 13 and 14;
anything else in the list is an extra.
================
*/
export function systemMenu( layout: AuthoredLayout, x: number, y: number, extras: readonly number[] ) {
	const at = ( a: number, b: number, w: number, h: number ): UiRect => [ x + a, y + b, w, h ];
	const frame = layout.GDR_SYSTEM_FRAME!, tile = layout.GDR_SYSTEM_BGTILE!;
	const added = (1 + extras.length) * ROW_HEIGHT;
	const ids = [ 10, EXPERIMENTAL_MENU_ID, ...extras, 11, 13, 14 ];
	return {
		frame: at( 0, 0, 214, systemMenuHeight( extras.length ) ),
		inner: at( frame.rect[0], frame.rect[1], frame.rect[2], 151 + added ),
		tile: at( tile.rect[0], tile.rect[1], tile.rect[2], 112 + added ),
		buttons: ids.map( ( id, index ) => {
			const native = id === 10 || id === 11 || id === 13 || id === 14;
			const node = Object.values( layout ).find( n => n.id === (native ? id : 10) );
			if ( !node ) throw Error( "Missing System menu control" );
			return { ...node, id, rect: [ 31, 58 + ROW_HEIGHT * index, ...node.size ] as UiRect };
		} )
	};
}
