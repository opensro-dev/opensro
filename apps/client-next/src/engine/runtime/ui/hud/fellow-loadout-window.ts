/*
===========================================================================

fellow-loadout-window.ts - the Fellow loadout window and evolution chooser,
drawn

Port-only, later-native (v1.696; SRO_FELLOW_LOADOUT and
SRO_FELLOW_EVOLUTION, #4797). v1.696 lays the Fellow's gear and readied
skills into its own pet window; v1.150 has no such window, so this one is
built from the client's message box chrome (message-chrome.ts) and the
reverse return box's buttons, with v1.696's own text rows wherever it has
one (textuisystem UIIT_STT_PET2_*). fellow-loadout-hud.ts owns the state
and the clicks; this file lays them out and owns nothing.

Both windows are modal: drawFellowLoadout clears the frame's controls and
blocks the whole screen before it draws.

===========================================================================
*/

import type { CosRecord, GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiControl, UiRect } from "@/engine/contracts/ui";
import { FELLOW_EVOLUTION_GOLD, fellowEvolutionChoices } from "@/engine/foundation/gameplay/fellow-evolution";
import {
	FELLOW_GEAR_TEXT,
	FELLOW_REMOVAL_RONDO,
	FELLOW_SKILL_UNLOCK_LEVELS,
	type FellowLoadout,
	isFellowBagItem
} from "@/engine/foundation/gameplay/fellow-loadout";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { reverseReturnButton, reverseReturnLayout } from "@/engine/foundation/ui/party-proposal";
import type { UiAuthoredFrame, UiFrame } from "../frame/frame-contract";
import {
	FELLOW_ACTION,
	FELLOW_EVOLUTION_PREFIX,
	FELLOW_LOADOUT_PREFIX,
	type FellowEvolutionPick,
	type FellowLoadoutHud,
	type FellowWindowState,
	shownLoadout
} from "./fellow-loadout-hud";

// The window, centred; every rect below is from its top-left corner.
const WINDOW_WIDTH = 492;
const WINDOW_HEIGHT = 350;
const TAB_GEAR: UiRect = [ 18, 42, 105, 24 ];
const TAB_SKILLS: UiRect = [ 130, 42, 105, 24 ];
const CLOSE: UiRect = [ 397, 42, 75, 24 ];
// The position column: one row per gear position or readied slot.
const SLOT_ROW: UiRect = [ 18, 78, 217, 24 ];
const SLOT_PITCH = 27;
// The bag column: the items that fit the selected position, a page at a time.
const BAG_CAPTION_RECT: UiRect = [ 252, 78, 218, 19 ];
const BAG_ROW: UiRect = [ 252, 99, 220, 23 ];
const BAG_PITCH = 26;
const BAG_ROWS = 7;
const BAG_FIRST = 13;
const PREV: UiRect = [ 252, 287, 78, 22 ];
const NEXT: UiRect = [ 394, 287, 78, 22 ];
const REMOVE: UiRect = [ 18, 309, 217, 23 ];
const ACTION: UiRect = [ 252, 312, 220, 22 ];
// The COS inventory's open button, from the window's top-right corner.
const OPEN_FROM_RIGHT = 147;
const OPEN_TOP = 12;
const OPEN_WIDTH = 104;
const OPEN_HEIGHT = 22;
// The two tattoo positions share one tooltip row; the label numbers them.
const TATTOO_FIRST = 6;
const ROLE_FIRST = 3;
const CENTRED = { hAlign: 1, vAlign: 0 } as const;

// v1.696's own rows (textuisystem).
const ROLE_TEXT = [ "UIIT_STT_PET2_PETTYPE_ASS", "UIIT_STT_PET2_PETTYPE_PRO", "UIIT_STT_PET2_PETTYPE_ENC" ];
const UNNAMED_TEXT = "UIIT_STT_PET2_UNTITLE";
const GEAR_TAB_TEXT = "UIIT_CTL_WK_COS_PET2_ITEM";
const SKILLS_TAB_TEXT = "UIIT_STT_PET2_INFO_STRING_6";
const STORED_SP_TEXT = "UIIT_STT_PET2_INFO_STRING_2";
const LEVEL_TEXT = "UIIT_STT_PET2_LEVEL";
const FORGET_TEXT = "UIIT_STT_PET2_INTERACTION_2";
const EVOLUTION_TITLE_TEXT = "UIIT_STT_PET2_UI_TITLE_1";
const EVOLUTION_PRICE_TEXT = "UIIT_STT_PET2_NEED_MONEY";
const CANCEL_TEXT = "UIIT_CTL_CANCEL";
// Port-only captions: v1.696 moves gear by drag and has no rows for these.
const BAG_CAPTION = "Bag";
const RETURN_CAPTION = "Return to Bag";
const ENABLE_CAPTION = "Enable Skill";
const DISABLE_CAPTION = "Disable Skill";
const WITHDRAW_CAPTION = "Withdraw";
const PREV_CAPTION = "<";
const NEXT_CAPTION = ">";
const SELECTED_MARK = "> ";
const OFF_MARK = " (off)";
const EMPTY_MARK = "-";

/*
================
FellowPaint

The frame's primitives, handed in by ui.ts (its frame.ts module).
================
*/
export type FellowMark = readonly [number, number, number, number];
export interface FellowPaint {
	beginWindow( frame: UiFrame ): FellowMark;
	endWindow( frame: UiFrame, mark: FellowMark, owner?: string ): void;
	authoredLabeledButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; caption: string; disabled?: boolean; }
	): void;
	// frame/message-chrome.ts: the box is a message-box.ts layout.
	messageChrome(
		frame: UiFrame,
		box: { readonly frame: UiRect; readonly background: UiRect; readonly title: UiRect; },
		caption: string
	): void;
}

/*
================
at

A rect given from the window's corner, placed on the screen.
================
*/
function at( x: number, y: number, r: UiRect, row = 0, pitch = 0 ): UiRect {
	return [ x + r[0], y + r[1] + row * pitch, r[2], r[3] ];
}

/*
================
button
================
*/
function button(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	spec: { id: string; caption: string; r: UiRect; disabled?: boolean; }
) {
	paint.authoredLabeledButton( frame, {
		node: reverseReturnButton( spec.r ),
		ox: 0,
		oy: 0,
		id: spec.id,
		caption: spec.caption,
		disabled: spec.disabled ?? false
	} );
}

/*
================
gearName
================
*/
function gearName( frame: UiAuthoredFrame, index: number ): string {
	const name = frame.copy( FELLOW_GEAR_TEXT[index]! );
	return index >= TATTOO_FIRST ? `${name} ${index - TATTOO_FIRST + 1}` : name;
}

/*
================
slotCaption

One position row: the selection mark, the position's name, and what it
holds, or the Fellow level that opens a locked readied slot.
================
*/
function slotCaption( frame: UiAuthoredFrame, loadout: FellowLoadout, state: FellowWindowState, index: number ) {
	const item = (state.skills ? loadout.skills : loadout.gear)[index];
	const name = state.skills ? String( index + 1 ) : gearName( frame, index );
	const locked = state.skills && index >= loadout.unlocked;
	const off = state.skills && (loadout.disabledSkills & (1 << index)) !== 0;
	const level = `${frame.copy( LEVEL_TEXT )} ${(index + 1) * FELLOW_SKILL_UNLOCK_LEVELS}`;
	const detail = locked ? level : item ? item.name + (off ? OFF_MARK : "") : EMPTY_MARK;
	return `${index === state.position ? SELECTED_MARK : ""}${name}: ${detail}`;
}

/*
================
fitsFellow

A bag item that fits the selected position and the Fellow's role (the
item's reqGender column names the role, 0x6e2430's PET2_ERR1).
================
*/
function fitsFellow( item: InventoryItem, loadout: FellowLoadout, state: FellowWindowState ): boolean {
	const role = item.nativeFields?.reqGender;
	return item.slot >= BAG_FIRST && isFellowBagItem( item.typeFlags, state.position, state.skills ) &&
		(role === undefined || role === loadout.role);
}

/*
================
drawSlots
================
*/
function drawSlots(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	view: { x: number; y: number; loadout: FellowLoadout; state: FellowWindowState; }
) {
	const { x, y, loadout, state } = view;
	const slots = state.skills ? loadout.skills : loadout.gear;
	slots.forEach( ( _, index ) =>
		button( frame, paint, {
			id: FELLOW_LOADOUT_PREFIX + FELLOW_ACTION.position + index,
			caption: slotCaption( frame, loadout, state, index ),
			r: at( x, y, SLOT_ROW, index, SLOT_PITCH ),
			disabled: state.skills && index >= loadout.unlocked
		} )
	);
}

/*
================
drawBag

The bag's page of items that fit, with the pager under it. A readied
slot takes a book only while it is open and empty.
================
*/
function drawBag(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	view: {
		x: number;
		y: number;
		loadout: FellowLoadout;
		state: FellowWindowState;
		game: GameplayState;
		hud: FellowLoadoutHud;
	}
) {
	const { x, y, loadout, state, game } = view;
	const worn = (state.skills ? loadout.skills : loadout.gear)[state.position];
	const eligible = game.inventory.filter( item => fitsFellow( item, loadout, state ) );
	const last = Math.max( 0, Math.ceil( eligible.length / BAG_ROWS ) - 1 );
	const page = view.hud.clampPage( last + 1 );
	const blocked = !!game.inventoryPending || state.skills && (!!worn || state.position >= loadout.unlocked);
	frame.quads.push( ...frame.text.quads( BAG_CAPTION, at( x, y, BAG_CAPTION_RECT ), frame.full, frame.white ) );
	eligible.slice( page * BAG_ROWS, (page + 1) * BAG_ROWS ).forEach( ( item, index ) =>
		button( frame, paint, {
			id: FELLOW_LOADOUT_PREFIX + FELLOW_ACTION.bag + item.slot,
			caption: item.name ?? item.codename ?? String( item.refObjId ),
			r: at( x, y, BAG_ROW, index, BAG_PITCH ),
			disabled: blocked
		} )
	);
	const pager = FELLOW_LOADOUT_PREFIX;
	button( frame, paint, {
		id: pager + FELLOW_ACTION.prev,
		caption: PREV_CAPTION,
		r: at( x, y, PREV ),
		disabled: page === 0
	} );
	button( frame, paint, {
		id: pager + FELLOW_ACTION.next,
		caption: NEXT_CAPTION,
		r: at( x, y, NEXT ),
		disabled: page >= last
	} );
}

/*
================
drawActions

Remove (a gear piece back to the bag, or a readied skill forgotten with
a Removal Rondo), then the readied skill's toggle or the stored skill
EXP's withdrawal.
================
*/
function drawActions(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	view: { x: number; y: number; loadout: FellowLoadout; state: FellowWindowState; game: GameplayState; }
) {
	const { x, y, loadout, state, game } = view;
	const worn = (state.skills ? loadout.skills : loadout.gear)[state.position];
	const rondo = game.inventory.some( item => item.codename === FELLOW_REMOVAL_RONDO );
	const pending = !!game.inventoryPending;
	button( frame, paint, {
		id: FELLOW_LOADOUT_PREFIX + FELLOW_ACTION.remove,
		caption: state.skills ? frame.copy( FORGET_TEXT ) : RETURN_CAPTION,
		r: at( x, y, REMOVE ),
		disabled: !worn || state.skills && !rondo || pending
	} );
	if ( state.skills ) {
		const off = (loadout.disabledSkills & (1 << state.position)) !== 0;
		const caption = off ? ENABLE_CAPTION : DISABLE_CAPTION;
		button( frame, paint, {
			id: FELLOW_LOADOUT_PREFIX + FELLOW_ACTION.toggle,
			caption,
			r: at( x, y, ACTION ),
			disabled: !worn
		} );
		return;
	}
	button( frame, paint, {
		id: FELLOW_LOADOUT_PREFIX + FELLOW_ACTION.withdraw,
		caption: `${WITHDRAW_CAPTION} ${frame.copy( STORED_SP_TEXT )} (${loadout.storedSp})`,
		r: at( x, y, ACTION ),
		disabled: loadout.storedSp === 0
	} );
}

/*
================
drawWindow
================
*/
function drawWindow(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	view: { loadout: FellowLoadout; state: FellowWindowState; game: GameplayState; hud: FellowLoadoutHud; }
) {
	const { loadout, state, game } = view;
	const pet = game.cosRecords?.find( row => row.gid === loadout.gid );
	const box = messageBox( frame.w, frame.h, WINDOW_WIDTH, WINDOW_HEIGHT ), [x, y] = box.frame;
	const role = frame.copy( ROLE_TEXT[loadout.role - ROLE_FIRST]! );
	const mark = paint.beginWindow( frame );
	paint.messageChrome( frame, box, `${pet?.name || frame.copy( UNNAMED_TEXT )} - ${role}` );
	const tab = FELLOW_LOADOUT_PREFIX;
	button( frame, paint, {
		id: tab + FELLOW_ACTION.gear,
		caption: frame.copy( GEAR_TAB_TEXT ),
		r: at( x, y, TAB_GEAR ),
		disabled: !state.skills
	} );
	button( frame, paint, {
		id: tab + FELLOW_ACTION.skills,
		caption: frame.copy( SKILLS_TAB_TEXT ),
		r: at( x, y, TAB_SKILLS ),
		disabled: state.skills
	} );
	button( frame, paint, { id: tab + FELLOW_ACTION.close, caption: frame.copy( CANCEL_TEXT ), r: at( x, y, CLOSE ) } );
	drawSlots( frame, paint, { x, y, loadout, state } );
	drawBag( frame, paint, { x, y, loadout, state, game, hud: view.hud } );
	drawActions( frame, paint, { x, y, loadout, state, game } );
	paint.endWindow( frame, mark, "fellow-loadout" );
}

/*
================
drawEvolution

The chooser: the reverse return box's geometry with a row per
destination the potion names, the price as its question, and Cancel.
================
*/
function drawEvolution( frame: UiAuthoredFrame, paint: FellowPaint, pick: FellowEvolutionPick ) {
	const choices = fellowEvolutionChoices( pick.potionCode );
	const box = reverseReturnLayout( frame.w, frame.h, choices.length );
	const price = frame.copy( EVOLUTION_PRICE_TEXT ).replace( "%d", FELLOW_EVOLUTION_GOLD.toLocaleString( "en-US" ) );
	const mark = paint.beginWindow( frame );
	paint.messageChrome( frame, box, frame.copy( EVOLUTION_TITLE_TEXT ) );
	frame.quads.push( ...frame.text.quads( price, box.question, frame.full, frame.white, CENTRED ) );
	choices.forEach( ( choice, index ) =>
		button( frame, paint, { id: FELLOW_EVOLUTION_PREFIX + index, caption: choice, r: box.points[index]! } )
	);
	button( frame, paint, {
		id: FELLOW_EVOLUTION_PREFIX + FELLOW_ACTION.cancel,
		caption: frame.copy( CANCEL_TEXT ),
		r: box.refuse
	} );
	paint.endWindow( frame, mark, "fellow-evolution" );
}

/*
================
drawFellowLoadout

The modal windows, when either is open. Returns the frame's new control
list, which the caller keeps as its own.
================
*/
export function drawFellowLoadout(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	view: { hud: FellowLoadoutHud; game: GameplayState | null | undefined; }
): UiControl[] {
	const { hud, game } = view;
	if ( !frame.gameWindows ) {
		frame.controls = [];
		frame.blocks.push( frame.full );
	}
	const pick = hud.evolution();
	if ( pick ) drawEvolution( frame, paint, pick );
	const state = hud.windowState( game ), loadout = shownLoadout( game );
	if ( state && loadout && game ) drawWindow( frame, paint, { loadout, state, game, hud } );
	return frame.controls;
}

/*
================
drawFellowOpenButton

The COS inventory's button that opens the window, on the Fellow whose
loadout the snapshot holds. right and top are the inventory window's
top-right corner.
================
*/
export function drawFellowOpenButton(
	frame: UiAuthoredFrame,
	paint: FellowPaint,
	view: { game: GameplayState | null | undefined; record: CosRecord | undefined; right: number; top: number; }
) {
	const loadout = view.game?.fellowLoadout, record = view.record;
	if ( !loadout || !record || loadout.gid !== record.gid || loadout.ref !== record.refObjId ) return;
	button( frame, paint, {
		id: FELLOW_LOADOUT_PREFIX + FELLOW_ACTION.open,
		caption: frame.copy( GEAR_TAB_TEXT ),
		r: [ view.right - OPEN_FROM_RIGHT, view.top + OPEN_TOP, OPEN_WIDTH, OPEN_HEIGHT ]
	} );
}
