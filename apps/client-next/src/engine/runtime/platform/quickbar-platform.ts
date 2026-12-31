/*
===========================================================================

quickbar-platform.ts - the browser's side of the skill bar options

Port-only, custom. Keeps the Click bar (click-bar.ts) and the player's own
skill bar keys (quickbar-keys.ts) in local storage, and stops the browser
from acting on those keys: Alt+D would leave the game for the address bar.
Only a key that is bound, with the modifier it is bound to, is held back,
and never while the player types.

===========================================================================
*/
import {
	type ClickBarOptions,
	type ClickBarRecord,
	clickBarRecord,
	type ClickBarRow,
	defaultClickBar,
	withClickBar
} from "@/engine/foundation/ui/click-bar";
import { layoutCode } from "@/engine/foundation/ui/layout-keys";
import { pressedKey, type QuickbarKeys } from "@/engine/foundation/ui/quickbar-keys";

const CLICK_BAR_KEY = "sro:v1150:click-bar:1";
const QUICKBAR_KEYS_KEY = "sro:v1150:quickbar-keys:1";
// The browser's own ways out, left to it even while a key is being chosen.
const BROWSER_CODES = new Set( [ "F5", "F11", "F12" ] );
const TYPING = "input:not([type=range]), textarea, select, [contenteditable=true]";

export type QuickbarPlatform = ReturnType<typeof createQuickbarPlatform>;

/*
================
createQuickbarPlatform

report tells the player a save failed.
================
*/
export function createQuickbarPlatform( signal: AbortSignal, report: ( message: string ) => void ) {
	let claimed: QuickbarKeys | null = null, capturing = false;
	/*
	================
	read
	================
	*/
	function read( key: string ): unknown {
		const stored = localStorage.getItem( key );
		return stored === null ? null : JSON.parse( stored );
	}
	/*
	================
	write
	================
	*/
	function write( key: string, value: unknown ): void {
		try {
			localStorage.setItem( key, JSON.stringify( value ) );
		} catch ( error ) {
			report( "Skill bar options could not be saved: " + String( error ) );
		}
	}
	/*
	================
	storedClickBar
	================
	*/
	function storedClickBar(): ClickBarRecord {
		try {
			return clickBarRecord( read( CLICK_BAR_KEY ) );
		} catch {
			return defaultClickBar();
		}
	}
	/*
	================
	guard
	================
	*/
	function guard( event: KeyboardEvent ): void {
		if ( !claimed || event.isComposing || BROWSER_CODES.has( event.code ) ) return;
		if ( event.target instanceof Element && event.target.closest( TYPING ) ) return;
		const { shiftKey: shift, ctrlKey: ctrl, altKey: alt } = event;
		const pressed = pressedKey( { code: layoutCode( event.code, event.key ), shift, ctrl, alt } );
		const bound = claimed.some( entry => entry.key === pressed.key && entry.modifier === pressed.modifier );
		if ( capturing || pressed.key !== 0 && bound ) event.preventDefault();
	}
	window.addEventListener( "keydown", guard, { signal, capture: true } );
	return {
		loadClickBar: () => read( CLICK_BAR_KEY ),
		/*
		================
		saveClickBar

		Read again first: another tab may have saved another character.
		================
		*/
		saveClickBar( options: ClickBarOptions, scope: string, rows: readonly ClickBarRow[] ): void {
			write( CLICK_BAR_KEY, withClickBar( storedClickBar(), options, scope, rows ) );
		},
		loadQuickbarKeys: () => read( QUICKBAR_KEYS_KEY ),
		saveQuickbarKeys: ( record: unknown ) => write( QUICKBAR_KEYS_KEY, record ),
		/*
		================
		claimQuickbarKeys
		================
		*/
		claimQuickbarKeys( keys: QuickbarKeys | null, capture: boolean ): void {
			claimed = keys;
			capturing = capture;
		}
	};
}
