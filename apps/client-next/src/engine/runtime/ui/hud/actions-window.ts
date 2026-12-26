/*
===========================================================================

actions-window.ts - draws the Actions page of the main popup

CIFAction (resinfo ifaction.txt): the page's own art, and one icon per
offered action in its authored slot. ui.ts opens the popup around it and
takes the clicks and drags.

===========================================================================
*/
import { authoredRect, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { ActionSlot } from "@/engine/foundation/ui/action-layout";
import type { createIconPaths } from "@/engine/foundation/ui/icon";
import type { UiRect } from "@/engine/contracts/ui";
import { MOVEMENT_MODE_SEATED } from "@/engine/contracts/world";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

const SLOT_TYPE = "CIFSlotWithHelp";
// The two actions whose icon names what the next press does.
const SIT_ACTION = 1000;
const WALK_ACTION = 1001;
// EntityState.movementMode of a walking character: the press then runs.
const MOVEMENT_MODE_WALKING = 2;

/*
================
ActionsView

pane is the popup's content area, selected the action last clicked, and
movementMode the player's own.
================
*/
interface ActionsView {
	readonly page: AuthoredLayout;
	readonly pane: UiRect;
	readonly actions: readonly ActionSlot[];
	readonly selected: number;
	readonly movementMode: number | undefined;
	readonly iconPath: ReturnType<typeof createIconPaths>;
}

/*
================
actionIcon
================
*/
function actionIcon( action: ActionSlot, movementMode: number | undefined ): string {
	if ( action.id === SIT_ACTION ) {
		return `action/icon_cha_${movementMode === MOVEMENT_MODE_SEATED ? "stand" : "sit"}.ddj`;
	}
	if ( action.id === WALK_ACTION ) {
		return `action/icon_cha_${movementMode === MOVEMENT_MODE_WALKING ? "run" : "walk"}.ddj`;
	}
	return action.icon;
}

/*
================
drawActionsPage
================
*/
export function drawActionsPage(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	view: ActionsView
) {
	const [ox, oy] = view.pane;
	const slots = Object.values( view.page ).filter( node => node.type === SLOT_TYPE );

	draw.nativePage( frame, { layout: view.page, px: ox, py: oy } );
	for ( const action of view.actions ) {
		const node = slots.find( slot => slot.id === action.slot );
		if ( !node ) throw Error( "Missing authored action slot" );
		const r = authoredRect( node, ox, oy ), path = view.iconPath( actionIcon( action, view.movementMode ) );
		if ( path ) draw.image( frame, { r, path } );
		frame.controls.push( {
			id: "action:" + action.id,
			label: frame.copy( action.name ),
			rightActivate: true,
			rect: r,
			kind: "button",
			draggable: true,
			selected: view.selected === action.id
		} );
	}
}
