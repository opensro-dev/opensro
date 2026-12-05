/*
===========================================================================

dock.ts - the character dock: choosing, creating and deleting characters

The dock draws its title and bottom-row buttons, then the panels the
chosen character brings (its information, the deletion timer), the
names over the characters, the status line and the warning dialog, and
last the phase's fade over all of it.

===========================================================================
*/
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import type { CharacterRecord } from "@/engine/contracts/session";
import { bottomButtonRect, button, LEFT_SLOT, MIDDLE_SLOT, RIGHT_SLOT } from "./button";
import { drawCharacterInfo } from "./dock-info";
import { drawDeletionTimer } from "./dock-deletion";
import { drawDockDialog } from "./dock-dialog";
import { drawDockNames } from "./dock-names";
import { drawDockStatus } from "./dock-status";
import { fill, picture, type TitleFrame } from "./frame";

// The bottom row's buttons keep this far inside the bar and the sides.
const BUTTON_ROW_INSET = 8;
// The arrival's shade over the dock: half black, fading out.
const ARRIVAL_SHADE = 128 / 255;

/*
================
drawDock
================
*/
export function drawDock( frame: TitleFrame ) {
	const state = frame.state, view = frame.view;
	const chromeAlpha = state.phase === "dock-arrival" ? state.alpha : 1;
	picture( frame, "GDR_STA_TITLE", undefined, chromeAlpha );
	frame.pending = frame.pending || !!state.cameraMoving;
	const selected = view.selectedCharacter ?? "",
		chosen = view.roster?.find( row => row.name === selected );
	drawDockButtons( frame, chosen, chromeAlpha );
	if ( chosen ) drawCharacterInfo( frame, chosen );
	if ( state.camera ) drawDockNames( frame );
	if ( chosen?.deletePending ) drawDeletionTimer( frame, chosen );
	drawDockStatus( frame, chosen );
	if ( state.dialog ) drawDockDialog( frame, state.dialog );
	drawDockFade( frame );
}

/*
================
drawDockButtons

Start, delete or restore and back for a chosen character; create and
leave otherwise. The row fits inside the bottom bar.
================
*/
function drawDockButtons( frame: TitleFrame, chosen: CharacterRecord | undefined, chromeAlpha: number ) {
	const { w, h, bottom } = frame;
	const firstQuad = frame.quads.length, firstControl = frame.controls.length;
	if ( chosen ) drawChosenButtons( frame, chosen );
	else drawEmptyButtons( frame, chromeAlpha );
	fitUiGroup(
		frame.quads,
		frame.controls,
		firstQuad,
		firstControl,
		[ BUTTON_ROW_INSET, bottom + BUTTON_ROW_INSET, w - 2 * BUTTON_ROW_INSET, h - bottom - 2 * BUTTON_ROW_INSET ],
		frame.full
	);
}

/*
================
active

The dock takes input only while it rests with no dialog open.
================
*/
function active( frame: TitleFrame ) {
	return frame.state.phase === "dock" && !frame.state.dialog;
}

/*
================
drawChosenButtons
================
*/
function drawChosenButtons( frame: TitleFrame, chosen: CharacterRecord ) {
	const interactive = active( frame ), inhibited = frame.pending, restore = chosen.deletePending;
	button( frame, {
		name: "GDR_BTN_START",
		id: "enter",
		rect: bottomButtonRect( frame, LEFT_SLOT ),
		alpha: 1,
		interactive,
		inhibited,
		unavailable: chosen.deletePending
	} );
	button( frame, {
		name: restore ? "GDR_BTN_RESTORE" : "GDR_BTN_DELETE",
		id: restore ? "dock:restore" : "dock:delete",
		rect: bottomButtonRect( frame, MIDDLE_SLOT ),
		alpha: 1,
		interactive,
		inhibited
	} );
	button( frame, {
		name: "GDR_BTN_BACK2",
		id: "dock:back",
		rect: bottomButtonRect( frame, RIGHT_SLOT ),
		alpha: 1,
		interactive,
		inhibited
	} );
}

/*
================
drawEmptyButtons
================
*/
function drawEmptyButtons( frame: TitleFrame, alpha: number ) {
	const interactive = active( frame ), inhibited = frame.pending;
	button( frame, {
		name: "GDR_BTN_CREATE",
		id: "frontend:create",
		rect: bottomButtonRect( frame, MIDDLE_SLOT ),
		alpha,
		interactive,
		inhibited
	} );
	button( frame, {
		name: "GDR_BTN_BACK",
		id: "frontend:leave",
		rect: bottomButtonRect( frame, RIGHT_SLOT ),
		alpha,
		interactive,
		inhibited
	} );
}

/*
================
drawDockFade

The phase's fade over the whole dock: black while it loads, a lifting
half shade on arrival, and fades to black on leaving.
================
*/
function drawDockFade( frame: TitleFrame ) {
	const { state, full } = frame, phase = state.phase;
	if ( phase === "loading-dock" ) fill( frame, full );
	if ( phase === "dock-arrival" ) fill( frame, full, (1 - state.alpha) * ARRIVAL_SHADE );
	if ( phase === "departing" ) fill( frame, full, state.alpha );
	if ( phase === "title-exit" || phase === "title-logout" ) fill( frame, full, state.alpha );
}
