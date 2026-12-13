/*
===========================================================================

sro-macro-hunt-window.ts - the Auto-Hunt dropdown page of the fallback skin

Kept apart from sro-macro-window.ts so that file stays under its size
ceiling; the page owns no state of its own.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { MacroSettings } from "@/engine/foundation/gameplay/sro-macro";
import { BUTTON_HEIGHT, HUNT_DROPDOWN_GAP, type MacroWindowView, type Pen } from "./sro-macro-window";
import { HUNT_MENU_ID, MACRO_ID, macroHuntDropdownRows } from "./sro-macro-hud";

/*
================
huntDropdownTab

The Auto Hunt page with the dropdown option on. The closed rows are the
same settings as the native radios and checks — a press opens the row's
list, a pick applies it — laid out in two columns so all of them fit where
the radios put five rows. The open list stays inside the page body, over
the rows below it.
================
*/
export function huntDropdownTab( pen: Pen, view: MacroWindowView, draft: MacroSettings, body: UiRect ) {
	const preferences = { ...view.huntPreferences, ...view.hud.huntPreferenceDraft };
	const rows = macroHuntDropdownRows( preferences, draft.hunt );
	const [x, y, width, height] = body;
	const gap = HUNT_DROPDOWN_GAP, pitch = BUTTON_HEIGHT + HUNT_DROPDOWN_GAP;
	const column = Math.floor( (width - gap) / 2 );
	const perColumn = Math.ceil( rows.length / 2 );
	const rectOf = ( i: number ): UiRect => [
		x + (i < perColumn ? 0 : column + gap),
		y + 8 + (i % perColumn) * pitch,
		column,
		BUTTON_HEIGHT
	];
	const menuId = HUNT_MENU_ID.slice( MACRO_ID.length );
	const open = rows.findIndex( row => row.key === view.hud.huntMenu );
	rows.forEach( ( row, i ) => {
		const r = rectOf( i );
		pen.button( menuId + row.key, row.caption + ": " + row.choice, r[0], r[1], r[2] );
	} );
	if ( open < 0 ) return;
	const row = rows[open]!;
	const base = rectOf( open );
	const listHeight = row.choices.length * (BUTTON_HEIGHT + 1);
	const top = Math.max( y, Math.min( base[1] + base[3] + 1, y + height - listHeight ) );
	row.choices.forEach( ( choice, i ) => {
		pen.button(
			menuId + row.key + ":" + String( choice.value ),
			choice.label,
			base[0],
			top + i * (BUTTON_HEIGHT + 1),
			base[2]
		);
	} );
}
