/*
===========================================================================

quickbar-keys-hud.ts - the skill bars' keys: pressing and choosing them

Port-only, custom (Experimental "Custom skill bar keys", off by default).
Every skill bar key goes through here: with the row off the record in force
is the original's, so F1-F4, 1-0 and Space+1-0 act as v1.150 has them.

Keys are chosen on the bars themselves: Edit keys opens a small window, the
player points at a slot (or one of the window's bar buttons) and presses a
key. While it is open no key and no slot reaches the game. The rules are
foundation/ui/quickbar-keys.ts.

===========================================================================
*/
import type { UiEvent, UiQuad, UiRect } from "@/engine/contracts/ui";
import { hotbarSlot } from "@/engine/foundation/gameplay/quickslots";
import { CLICK_BAR_FIRST_SLOT, isClickBarSlot } from "@/engine/foundation/ui/click-bar";
import type { ExperimentalOptions } from "@/engine/foundation/ui/experimental-options";
import { inputLabels, type InputOptions } from "@/engine/foundation/ui/input-options";
import {
	assignQuickbarKey,
	clearQuickbarKey,
	CLICK_ACTION,
	clickKeysReleased,
	defaultQuickbarKeys,
	EXTENDED_ACTION,
	isDefaultKey,
	NEXT_PAGE_ACTION,
	NO_MODIFIER,
	PAGE_ACTION,
	pressedKey,
	PREVIOUS_PAGE_ACTION,
	QUICKBAR_PAGES,
	QUICKBAR_SLOTS,
	quickbarAction,
	quickbarKeyAllowed,
	quickbarKeyLabel,
	type QuickbarKeys,
	quickbarKeys,
	quickbarKeysRecord,
	type QuickbarPress,
	SLOT_ACTION,
	yieldQuickbarKeys
} from "@/engine/foundation/ui/quickbar-keys";
import type { QUICKBAR_KEYS_COPY } from "@/engine/foundation/ui/quickbar-keys-copy";
import { EXT_FIRST_SLOT, EXT_SECOND_FIRST_SLOT } from "@/engine/foundation/ui/under-menu-bar";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import type { createHudDraw } from "./hud-draw";

const OPTIONS_FRAME_INDEX = 4; // the options frame among the extended layouts
const WINDOW_WIDTH = 510;
const WINDOW_HEIGHT = 196;
const WINDOW_TOP = 96;
const EDGE = 8; // the frame's border over the dark body
const TEXT_INSET = 22;
const HELP_TOP = 44;
const ERASE_TOP = 60;
const MESSAGE_TOP = 82;
const LINE_HEIGHT = 16;
const BUTTON_TOP = 108;
const BUTTON_PITCH = 80;
const BUTTON_WIDTH = 76; // com_button
const FOOTER_TOP = 152;
const FOOTER_GAP = 12;
const BACKING: UiQuad["color"] = [ 0.04, 0.05, 0.07, 0.94 ];
const HELP_COLOR: UiQuad["color"] = [ 0.8, 0.8, 0.8, 1 ];
const MESSAGE_COLOR: UiQuad["color"] = [ 1, 0.84, 0.5, 1 ];
const CENTRED = { hAlign: 1, vAlign: 1 } as const;
// A slot's key mark, in its upper left corner.
const MARK_HEIGHT = 13;
const MARK_PADDING = 2;
const MARK_BACKING: UiQuad["color"] = [ 0, 0, 0, 0.68 ];
const MARK_COLOR: UiQuad["color"] = [ 1, 0.93, 0.7, 1 ];
const TARGET_TINT: UiQuad["color"] = [ 1, 0.84, 0.3, 0.38 ];
const WINDOW_PREFIX = "quickbar-keys-";
const ACTION_PREFIX = "quickbar-keys-action:";
const SLOT_PREFIX = "hotbar:";
const ERASE_KEYS = new Set( [ "Backspace", "Delete" ] );
// A chord's first key: nothing to assign yet.
const MODIFIER_CODE = /^(Shift|Control|Alt|Meta)(Left|Right)$|^Space$/;
// The window's own buttons: the actions no slot stands for.
const PAGE_BUTTONS = [
	...Array.from( { length: QUICKBAR_PAGES }, ( _, i ) => PAGE_ACTION + i ),
	PREVIOUS_PAGE_ACTION,
	NEXT_PAGE_ACTION
];

/*
================
QuickbarKeysDeps

claim hands the browser guard the keys in force, or null while the row is
off; capture is on while the player is choosing.
================
*/
export interface QuickbarKeysDeps {
	draw: ReturnType<typeof createHudDraw>;
	options(): Pick<ExperimentalOptions, "clickBar" | "quickbarKeys">;
	hudCopy( key: string ): string;
	page(): number;
	extendedSlot( index: number ): number;
	altSlot( key: number ): number | null;
	bindings(): InputOptions;
	load(): unknown;
	save( record: unknown ): void;
	claim( keys: QuickbarKeys | null, capture: boolean ): void;
}

/*
================
slotAction

The action a slot number stands for on whichever bar shows it, or -1: the
mouse slot has its key in the Option window, the v1.696 second bar has Alt.
================
*/
function slotAction( slot: number ): number {
	if ( isClickBarSlot( slot ) ) return CLICK_ACTION + slot - CLICK_BAR_FIRST_SLOT;
	if ( !Number.isInteger( slot ) || slot <= 0 || slot >= EXT_SECOND_FIRST_SLOT ) return -1;
	if ( slot >= EXT_FIRST_SLOT ) return EXTENDED_ACTION + (slot - EXT_FIRST_SLOT) % QUICKBAR_SLOTS;
	return SLOT_ACTION + (slot - 1) % QUICKBAR_SLOTS;
}

/*
================
controlAction
================
*/
function controlAction( id: string | null ): number {
	if ( id?.startsWith( SLOT_PREFIX ) ) return slotAction( Number( id.slice( SLOT_PREFIX.length ) ) );
	if ( id?.startsWith( ACTION_PREFIX ) ) return Number( id.slice( ACTION_PREFIX.length ) );
	if ( id === "hotbar-prev" ) return PREVIOUS_PAGE_ACTION;
	return id === "hotbar-next" ? NEXT_PAGE_ACTION : -1;
}

/*
================
createQuickbarKeysHud
================
*/
export function createQuickbarKeysHud( deps: QuickbarKeysDeps ) {
	const original = defaultQuickbarKeys();
	let chosen = original, loaded = false;
	let released = original, releasedFrom = original;
	let claimed: QuickbarKeys | null = null, captured = false;
	let editing = false, target = -1, message = "";
	/*
	================
	quickbarKeysText

	The window's words: %s is the first value, %k the second.
	================
	*/
	function quickbarKeysText(
		key: keyof typeof QUICKBAR_KEYS_COPY,
		value: string | number = "",
		chord = ""
	): string {
		return deps.hudCopy( key ).replace( "%s", String( value ) ).replace( "%k", chord );
	}
	/*
	================
	actionName
	================
	*/
	function actionName( action: number ): string {
		if ( action < PREVIOUS_PAGE_ACTION ) {
			return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_BAR", action - PAGE_ACTION + 1 );
		}
		if ( action === PREVIOUS_PAGE_ACTION ) return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_PREVIOUS" );
		if ( action === NEXT_PAGE_ACTION ) return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_NEXT" );
		if ( action < EXTENDED_ACTION ) {
			return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_SLOT", action - SLOT_ACTION + 1 );
		}
		if ( action < CLICK_ACTION ) {
			return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_EXTENDED", action - EXTENDED_ACTION + 1 );
		}
		return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_CLICK", action - CLICK_ACTION + 1 );
	}
	/*
	================
	shortName
	================
	*/
	function shortName( action: number ): string {
		if ( action === PREVIOUS_PAGE_ACTION ) return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_PREVIOUS_SHORT" );
		return action === NEXT_PAGE_ACTION ?
			quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_NEXT_SHORT" ) :
			actionName( action );
	}
	/*
	================
	keys

	The keys in force: the player's own, else the original's.
	================
	*/
	function keys(): QuickbarKeys {
		if ( !deps.options().quickbarKeys ) return original;
		if ( loaded ) return chosen;
		loaded = true;
		try {
			const stored = deps.load();
			if ( stored ) chosen = quickbarKeys( stored );
		} catch {
			// A damaged record: the original keys, until the player saves again.
			chosen = defaultQuickbarKeys();
		}
		return chosen;
	}
	/*
	================
	liveKeys

	The keys that act now. With the Click bar off its keys are free
	for the game again; the saved record keeps them for its return. One
	record gives one list, so claim can tell a change by identity.
	================
	*/
	function liveKeys(): QuickbarKeys {
		const all = keys();
		if ( deps.options().clickBar ) return all;
		if ( all !== releasedFrom ) {
			releasedFrom = all;
			released = clickKeysReleased( all );
		}
		return released;
	}
	/*
	================
	claim

	Tell the browser guard what changed. Never from an option's arrival: the
	platform hands the saved options over while it is still being built, before
	it can answer (runtime.ts), so the first claim comes from a drawn frame.
	================
	*/
	function claim(): void {
		const next = deps.options().quickbarKeys ? liveKeys() : null;
		if ( next === claimed && editing === captured ) return;
		claimed = next;
		captured = editing;
		deps.claim( claimed, captured );
	}
	/*
	================
	save
	================
	*/
	function save( next: QuickbarKeys ): void {
		if ( next === chosen ) return;
		chosen = next;
		deps.save( quickbarKeysRecord( chosen ) );
		claim();
	}
	/*
	================
	press

	The control a key press activates, or null when it is no skill bar key.
	Game_OnKeyDown 68111A: with Space held (GetKeyState(VK_SPACE)) the digit
	is offset by 0x28, and 572990 takes a key above 10 as the slot itself, so
	Space+1..0 uses the extended bar (41..50) on any F1-F4 page; a bare digit
	stays on the page.
	================
	*/
	function press( event: QuickbarPress ): string | null {
		const digit = /^Digit([0-9])$/.exec( event.code );
		const live = liveKeys(), chord = quickbarAction( live, event, deps.bindings().keys );
		// Port-only, not native (v1.696 interface, #5118): Alt digits address the second bar.
		// Only a chord the player chose comes before them, never the original Space+digit.
		const second = event.alt && digit ? deps.altSlot( Number( digit[1] ) || QUICKBAR_SLOTS ) : null;
		const chosenChord = chord >= 0 && live[chord]!.modifier !== NO_MODIFIER && !isDefaultKey( live, chord );
		if ( second !== null && !chosenChord ) return SLOT_PREFIX + second;
		if ( chord < 0 ) return null;
		if ( chord < PREVIOUS_PAGE_ACTION ) return "hotbar-page:" + (chord - PAGE_ACTION);
		if ( chord === PREVIOUS_PAGE_ACTION ) return "hotbar-prev";
		if ( chord === NEXT_PAGE_ACTION ) return "hotbar-next";
		if ( chord < EXTENDED_ACTION ) return SLOT_PREFIX + hotbarSlot( deps.page(), chord - SLOT_ACTION + 1 );
		if ( chord < CLICK_ACTION ) return SLOT_PREFIX + deps.extendedSlot( chord - EXTENDED_ACTION );
		return SLOT_PREFIX + (CLICK_BAR_FIRST_SLOT + chord - CLICK_ACTION);
	}
	/*
	================
	nativeText
	================
	*/
	function nativeText( index: number ): string {
		return quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_NATIVE", deps.hudCopy( inputLabels()[index]! ) );
	}
	/*
	================
	assign

	Give the pressed key to the target and say what else the key did.
	================
	*/
	function assign( event: QuickbarPress ): void {
		if ( target < 0 ) {
			message = quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_AIM" );
			return;
		}
		const next = pressedKey( event ), label = quickbarKeyLabel( next, true );
		if ( !quickbarKeyAllowed( next ) ) {
			message = quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_REFUSED" );
			return;
		}
		const holder = keys().findIndex( ( entry, action ) =>
			action !== target && entry.key === next.key && entry.modifier === next.modifier
		);
		const native = next.modifier === NO_MODIFIER ? deps.bindings().keys.indexOf( next.key ) : -1;
		save( assignQuickbarKey( keys(), target, next ) );
		message = quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_SET", actionName( target ), label );
		if ( holder >= 0 ) message += " " + quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_CLEARED", actionName( holder ) );
		else if ( native >= 0 ) message += " " + nativeText( native );
	}
	/*
	================
	editKey
	================
	*/
	function editKey( event: QuickbarPress ): void {
		if ( event.code === "Escape" ) endEdit();
		else if ( ERASE_KEYS.has( event.code ) && target >= 0 ) {
			save( clearQuickbarKey( keys(), target ) );
			message = quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_CLEARED", actionName( target ) );
		} else if ( !MODIFIER_CODE.test( event.code ) ) assign( event );
	}
	/*
	================
	endEdit
	================
	*/
	function endEdit(): void {
		if ( !editing ) return;
		editing = false;
		target = -1;
		claim();
	}
	/*
	================
	choose
	================
	*/
	function choose( id: string ): boolean {
		if ( id === WINDOW_PREFIX + "done" || id === WINDOW_PREFIX + "close" ) endEdit();
		else if ( id === WINDOW_PREFIX + "reset" ) {
			save( defaultQuickbarKeys() );
			message = quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_RESTORED" );
		} else if ( controlAction( id ) >= 0 ) target = controlAction( id );
		else return id.startsWith( SLOT_PREFIX );
		return true;
	}
	/*
	================
	event

	While choosing, take every key and every press on a bar; the rest of the
	interface keeps working. Hovering only names the target.
	================
	*/
	function event( next: UiEvent ): boolean {
		if ( !editing ) return false;
		switch ( next.kind ) {
			case "key":
				editKey( next );
				return true;
			case "hover":
				if ( controlAction( next.id ) >= 0 ) target = controlAction( next.id );
				return false;
			case "activate":
			case "right-activate":
			case "double-activate":
				return choose( next.id );
			case "drag":
			case "drag-end":
				return next.id.startsWith( SLOT_PREFIX );
		}
		return false;
	}
	/*
	================
	mark

	A slot's key, drawn over it: always while choosing, else only where it is
	not the original's, whose digits the bar's art already shows. True when
	drawn, so the bar leaves its own digit out.
	================
	*/
	function mark( frame: UiAuthoredFrame, slot: number, r: UiRect ): boolean {
		const action = slotAction( slot );
		if ( action < 0 || !deps.options().quickbarKeys ) return false;
		if ( editing && action === target ) deps.draw.rect( frame, r, TARGET_TINT );
		if ( !editing && isDefaultKey( keys(), action ) ) return false;
		const label = quickbarKeyLabel( keys()[action]! );
		if ( !label ) return true;
		const width = Math.min( r[2], frame.text.run( label ).width + MARK_PADDING * 2 );
		const box: UiRect = [ r[0], r[1], width, MARK_HEIGHT ];
		deps.draw.rect( frame, box, MARK_BACKING );
		frame.quads.push( ...frame.text.quads( label, box, frame.full, MARK_COLOR, CENTRED ) );
		return true;
	}
	/*
	================
	line
	================
	*/
	function line( frame: UiAuthoredFrame, value: string, x: number, y: number, color: UiQuad["color"] ): void {
		const r: UiRect = [ x + TEXT_INSET, y, WINDOW_WIDTH - TEXT_INSET * 2, LINE_HEIGHT ];
		frame.quads.push( ...frame.text.quads( value, r, frame.full, color, CENTRED ) );
	}
	/*
	================
	draw

	The key window, over the bars, near the top so it hides none of them.
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ): void {
		if ( !deps.options().quickbarKeys ) endEdit();
		claim();
		if ( !editing || !view.hudData ) return;
		const node = Object.values( view.hudData.extended[OPTIONS_FRAME_INDEX]! )[0]!;
		const x = Math.max( 0, Math.trunc( (frame.w - WINDOW_WIDTH) / 2 ) ), y = Math.min( WINDOW_TOP, frame.h / 4 );
		const plate = { ...node, rect: [ 0, 0, WINDOW_WIDTH, WINDOW_HEIGHT ] as const };
		frame.blocks.push( [ x, y, WINDOW_WIDTH, WINDOW_HEIGHT ] );
		deps.draw.rect( frame, [ x + EDGE, y + EDGE, WINDOW_WIDTH - EDGE * 2, WINDOW_HEIGHT - EDGE * 2 ], BACKING );
		deps.draw.nativeFrame(
			frame,
			plate,
			x,
			y,
			quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_TITLE" ),
			"quickbar-keys-close"
		);
		line( frame, quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_HELP" ), x, y + HELP_TOP, HELP_COLOR );
		line( frame, quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_ERASE" ), x, y + ERASE_TOP, HELP_COLOR );
		const now = target < 0 ?
			"" :
			quickbarKeyLabel( keys()[target]!, true ) || quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_NONE" );
		line( frame, message || (now && actionName( target ) + ": " + now), x, y + MESSAGE_TOP, MESSAGE_COLOR );
		const left = x + Math.trunc( (WINDOW_WIDTH - BUTTON_PITCH * PAGE_BUTTONS.length) / 2 );
		PAGE_BUTTONS.forEach( ( action, index ) => {
			const key = quickbarKeyLabel( keys()[action]! ) || "-";
			const name = shortName( action );
			const at = left + index * BUTTON_PITCH, id = ACTION_PREFIX + action;
			deps.draw.button(
				frame,
				id,
				name + ": " + key,
				at,
				y + BUTTON_TOP,
				BUTTON_WIDTH,
				false,
				action === target
			);
		} );
		const footer = x + Math.trunc( WINDOW_WIDTH / 2 ), top = y + FOOTER_TOP;
		deps.draw.button(
			frame,
			WINDOW_PREFIX + "reset",
			quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_RESET" ),
			footer - BUTTON_WIDTH - FOOTER_GAP / 2,
			top,
			BUTTON_WIDTH
		);
		deps.draw.button(
			frame,
			WINDOW_PREFIX + "done",
			quickbarKeysText( "UIIT_PORT_QUICKBAR_KEYS_DONE" ),
			footer + FOOTER_GAP / 2,
			top,
			BUTTON_WIDTH
		);
	}
	return {
		press,
		event,
		mark,
		draw,
		endEdit,
		/*
		================
		applied

		The Experimental window was confirmed; choosing when its Keys button did.
		================
		*/
		applied( choosing: boolean ): void {
			editing = choosing && deps.options().quickbarKeys;
			target = -1;
			message = "";
			claim();
		},
		/*
		================
		nativeBound

		The Option window's keys, just confirmed: one it newly gave to a window
		leaves the skill bars. Returns the options for the caller to keep.
		================
		*/
		nativeBound( before: InputOptions, next: InputOptions ): InputOptions {
			const taken = next.keys.filter( ( key, index ) => key !== 0 && key !== before.keys[index] );
			if ( deps.options().quickbarKeys ) save( yieldQuickbarKeys( keys(), taken ) );
			return next;
		}
	};
}
