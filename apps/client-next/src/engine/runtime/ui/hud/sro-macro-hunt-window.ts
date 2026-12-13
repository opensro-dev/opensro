/*
===========================================================================

sro-macro-hunt-window.ts - Auto-Hunt selectors shared by both skins

Kept apart from sro-macro-window.ts so that file stays under its size
ceiling; the page owns no state of its own.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { HUNT_MENU_ID, MACRO_HUNT_PREFERENCE_ID, MACRO_ID, type MacroHuntDropdownRow } from "./sro-macro-hud";

// The open Hunt list's opaque backing, so the page under it cannot show
// through between the choices. Both skins paint it.
export const HUNT_LIST_BACKING: UiQuad["color"] = [ .025, .02, .015, 1 ];

/*
================
huntSelectorId

Keep the original cycle routes unless direct selection is enabled.
================
*/
export function huntSelectorId( key: string, dropdowns: boolean ) {
	if ( dropdowns ) return HUNT_MENU_ID + key;
	return key.startsWith( "macro" ) ? MACRO_HUNT_PREFERENCE_ID + key : MACRO_ID + "hunt-group:" + key;
}

/*
================
drawHuntList

Paint last, inside the page, so the shell cannot intercept a choice.
================
*/
export function drawHuntList(
	row: MacroHuntDropdownRow,
	base: UiRect,
	body: UiRect,
	pitch: number,
	backing: ( rect: UiRect ) => void,
	draw: ( id: string, label: string, rect: UiRect ) => void
) {
	const bottom = body[1] + body[3];
	const top = Math.max( body[1], Math.min( base[1] + base[3] + 1, bottom - row.choices.length * pitch ) );
	backing( [ base[0], top, base[2], row.choices.length * pitch ] );
	row.choices.forEach( ( choice, i ) => {
		const id = HUNT_MENU_ID + row.key + ":" + String( choice.value );
		draw( id, choice.label, [ base[0], top + i * pitch, base[2], pitch ] );
	} );
}
