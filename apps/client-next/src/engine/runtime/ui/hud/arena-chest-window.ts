/*
===========================================================================

arena-chest-window.ts - the Survival Arena reward chest, drawn

Port-only, not native: v1.150 has no such window, so it is built from the
client's own frame, tile and buttons. The server owns the chest;
arena-chest-hud.ts owns the page and the discard question. This file lays
them out and owns nothing. The words are arena-chest-copy.ts keys.

===========================================================================
*/

import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { ArenaChest } from "@/engine/foundation/gameplay/arena-chest";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import type { UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";
import { ARENA_ITEM_PREFIX, ARENA_PAGE_ITEMS, type ArenaChestHud, arenaChestPages } from "./arena-chest-hud";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";
import { drawItemCell, drawMessageTile, itemCell } from "./item-box";

const WIDTH = 460;
const HEIGHT = 432;
// Left of the centre, so the bag beside it stays in view.
const BAG_ROOM = 380;
const TITLE_HEIGHT = 34;
const TEXT_X = 24;
const TEXT_WIDTH = WIDTH - 2 * TEXT_X;
const COLUMNS = 8;
const GRID_X = 86;
const GRID_Y = 120;
const PAGE_Y = 274;
const PAGE_BUTTON_WIDTH = 100;
const BUTTON_Y = 394;
const LAST_STAGE = 5;
const SECOND_MS = 1000;
const MINUTE = 60;
const GOLD: UiQuad["color"] = [ 1, 0.84, 0.5, 1 ];
const RULE: UiQuad["color"] = [ 0.46, 0.4, 0.28, 0.8 ];
const MUTED: UiQuad["color"] = [ 0.82, 0.77, 0.66, 1 ];
const RED: UiQuad["color"] = [ 1, 0.45, 0.4, 1 ];
const CENTRED = 1;
const RIGHT = 2;

/*
================
ArenaChestPaint
================
*/
export interface ArenaChestPaint extends WindowButtonPaint, Pick<ItemCellPaint, "nativeItem"> {
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number], owner?: string ): void;
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; } ): void;
	label( frame: UiAuthoredFrame, spec: { value: string; x: number; y: number; } ): void;
}

/*
================
ArenaChestView

now is the simulation's time, which decisionEndsAt counts in. pending
locks the items while a bag change is on its way.
================
*/
export interface ArenaChestView {
	readonly chest: ArenaChest;
	readonly hud: ArenaChestHud;
	readonly now: number;
	readonly pending: boolean;
	readonly flexible: boolean;
	readonly itemSlots: HudItemSlotContext;
}

// The window's corner and what draws into it.
interface Placed {
	readonly frame: UiAuthoredFrame;
	readonly draw: ArenaChestPaint;
	readonly x: number;
	readonly y: number;
}

/*
================
line

One line of text in a rect given from the window's corner.
================
*/
function line( { frame, x, y }: Placed, value: string, r: UiRect, color: UiQuad["color"], hAlign: number ) {
	frame.quads.push(
		...frame.text.quads( value, [ x + r[0], y + r[1], r[2], r[3] ], frame.full, color, { hAlign } )
	);
}

/*
================
button

A button given from the window's corner; text is its caption's key.
================
*/
function button(
	{ frame, draw, x, y }: Placed,
	id: string,
	text: string,
	place: readonly [number, number, number],
	disabled = false
) {
	draw.button( frame, {
		id,
		value: frame.copy( text ),
		x: x + place[0],
		y: y + place[1],
		width: place[2],
		disabled
	} );
}

/*
================
hintText

What the player can do with the chest now.
================
*/
function hintText( copy: ( key: string ) => string, chest: ArenaChest, now: number ): string {
	if ( chest.phase === "claimable" ) return copy( "UIIT_PORT_ARENA_HINT_DRAG" );
	if ( chest.phase === "recoverable" ) return copy( "UIIT_PORT_ARENA_HINT_NPC" );
	const seconds = Math.max( 0, Math.ceil( (chest.decisionEndsAt - now) / SECOND_MS ) );
	return tooltipFormat(
		copy( "UIIT_PORT_ARENA_HINT_TIMER" ),
		Math.floor( seconds / MINUTE ),
		String( seconds % MINUTE ).padStart( 2, "0" )
	);
}

/*
================
noticeText

What happens to the chest next, or why the server refused.
================
*/
function noticeText( copy: ( key: string ) => string, chest: ArenaChest, discarding: boolean ): string {
	if ( discarding ) return copy( "UIIT_PORT_ARENA_NOTICE_DISCARD" );
	if ( chest.error !== undefined ) return chest.error;
	if ( chest.phase === "claimable" ) return copy( "UIIT_PORT_ARENA_NOTICE_SAVED" );
	return copy( chest.stage === LAST_STAGE ? "UIIT_PORT_ARENA_NOTICE_LAST" : "UIIT_PORT_ARENA_NOTICE_RISK" );
}

/*
================
drawHeader

The stage, its kills and the number of rewards.
================
*/
function drawHeader( at: Placed, chest: ArenaChest ) {
	const { frame, draw, x, y } = at;
	line(
		at,
		tooltipFormat( frame.copy( "UIIT_PORT_ARENA_STAGE" ), chest.stage ),
		[ TEXT_X, 46, TEXT_WIDTH, 20 ],
		GOLD,
		CENTRED
	);
	draw.label( frame, {
		value: tooltipFormat( frame.copy( "UIIT_PORT_ARENA_KILLS" ), chest.kills ),
		x: x + 30,
		y: y + 76
	} );
	line(
		at,
		tooltipFormat( frame.copy( "UIIT_PORT_ARENA_REWARDS" ), chest.items.length ),
		[ 260, 76, 170, 16 ],
		frame.white,
		RIGHT
	);
	button( at, "arena-inventory", "UIIT_PORT_ARENA_INVENTORY", [ WIDTH - 107, 44, 83 ] );
	draw.rect( frame, { r: [ x + 30, y + 100, WIDTH - 60, 1 ], color: RULE } );
}

/*
================
drawRewards

One page of the chest. Its items can be dragged out only while the chest
can be claimed.
================
*/
function drawRewards( at: Placed, view: ArenaChestView ) {
	const { frame, draw, x, y } = at, { chest, hud } = view;
	const page = hud.page( chest ), pages = arenaChestPages( chest );
	const locked = chest.phase !== "claimable" || view.pending;
	const cell = ( index: number ) => itemCell( x + GRID_X, y + GRID_Y, index, COLUMNS );
	for ( let index = 0; index < ARENA_PAGE_ITEMS; index++ ) drawItemCell( frame, draw, cell( index ) );
	const shown = chest.items.slice( page * ARENA_PAGE_ITEMS, (page + 1) * ARENA_PAGE_ITEMS );
	for ( const [index, item] of shown.entries() ) {
		draw.nativeItem( frame, view.itemSlots, {
			id: ARENA_ITEM_PREFIX + item.slot,
			item,
			r: cell( index ),
			disabled: false
		} );
		const last = frame.controls.length - 1;
		if ( locked ) frame.controls[last] = { ...frame.controls[last]!, draggable: false, carry: false };
	}
	button( at, "arena-prev", "UIIT_PORT_PREVIOUS", [ 50, PAGE_Y, PAGE_BUTTON_WIDTH ], page === 0 );
	button( at, "arena-next", "UIIT_PORT_ARENA_NEXT", [ 310, PAGE_Y, PAGE_BUTTON_WIDTH ], page >= pages - 1 );
	line(
		at,
		tooltipFormat( frame.copy( "UIIT_PORT_PAGE" ), page + 1, pages ),
		[ 160, PAGE_Y + 5, 140, 20 ],
		frame.white,
		CENTRED
	);
}

/*
================
drawChoices

The buttons under the chest: take, throw away or leave it once it can be
claimed; before that, end the run or go on.
================
*/
function drawChoices( at: Placed, chest: ArenaChest, discarding: boolean ) {
	if ( chest.phase === "claimable" ) {
		button( at, "arena-claim", "UIIT_PORT_ARENA_TAKE", [ 24, BUTTON_Y, 130 ] );
		button(
			at,
			"arena-discard",
			discarding ? "UIIT_PORT_ARENA_DISCARD_CONFIRM" : "UIIT_PORT_ARENA_DISCARD",
			[ 165, BUTTON_Y, 130 ]
		);
		button( at, "arena-close", "UIIT_PORT_ARENA_CLOSE", [ 306, BUTTON_Y, 130 ] );
		return;
	}
	const more = chest.stage < LAST_STAGE;
	button( at, "arena-claim", "UIIT_PORT_ARENA_TAKE_END", [ more ? 42 : 150, BUTTON_Y, 160 ] );
	if ( more ) button( at, "arena-continue", "UIIT_PORT_ARENA_CONTINUE", [ 258, BUTTON_Y, 160 ] );
	if ( chest.phase === "recoverable" ) button( at, "arena-close", "UIIT_PORT_ARENA_CLOSE", [ WIDTH - 74, 5, 62 ] );
}

/*
================
drawArenaChest

At a checkpoint the fight waits, so the fixed layout blocks the screen
behind the window; the flexible one never does.
================
*/
export function drawArenaChest( frame: UiAuthoredFrame, draw: ArenaChestPaint, view: ArenaChestView ) {
	const { chest, hud } = view;
	const title = frame.copy( "UIIT_PORT_ARENA_TITLE" );
	const mark = draw.beginWindow( frame );
	const [x, y] = draw.windowOrigin( frame, {
		name: title,
		initial: [
			Math.max( 0, Math.floor( (frame.w - WIDTH - BAG_ROOM) / 2 ) ),
			Math.floor( (frame.h - HEIGHT) / 2 ),
			WIDTH,
			HEIGHT
		]
	} );
	const at: Placed = { frame, draw, x, y };
	frame.controls.push( {
		id: "arena-chest-body",
		label: frame.copy( "UIIT_PORT_ARENA_BODY" ),
		kind: "region",
		rect: [ x, y + TITLE_HEIGHT, WIDTH, HEIGHT - TITLE_HEIGHT ]
	} );
	if ( chest.phase === "checkpoint" && !view.flexible ) frame.blocks.push( frame.full );
	draw.windowBox( frame, { title, x, y, width: WIDTH, height: HEIGHT } );
	drawMessageTile( frame, [ x + 16, y + 40, WIDTH - 32, HEIGHT - 56 ] );
	drawHeader( at, chest );
	drawRewards( at, view );
	const discarding = hud.discarding( chest );
	line( at, hintText( frame.copy, chest, view.now ), [ TEXT_X, 312, TEXT_WIDTH, 20 ], frame.white, CENTRED );
	line(
		at,
		tooltipFormat( frame.copy( "UIIT_PORT_ARENA_GOLD" ), BigInt( chest.gold ).toLocaleString( "en-US" ) ),
		[ TEXT_X, 334, TEXT_WIDTH, 20 ],
		GOLD,
		CENTRED
	);
	line(
		at,
		noticeText( frame.copy, chest, discarding ),
		[ TEXT_X, 357, TEXT_WIDTH, 24 ],
		chest.error ? RED : MUTED,
		CENTRED
	);
	drawChoices( at, chest, discarding );
	draw.endWindow( frame, mark, "arena-chest" );
}
