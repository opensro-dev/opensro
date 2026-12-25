/*
===========================================================================

quickbar-keys.ts - the player's own keys for the skill bars (port-only)

Port-only, custom (Experimental "Custom skill bar keys"). v1.150 fixes these keys: F1-F4 pick a bar, 1-0 use its slots and Space+1-0
the extended bar (Game_OnKeyDown 68111A). This file owns the actions, what
a key may be, how a press finds its action and how a key reads on a slot.
quickbar-keys-hud.ts owns the edited record; the browser keeps it.

===========================================================================
*/
import { bindingName, virtualKey } from "./input-options";

// The actions, in the order the record keeps them.
export const PAGE_ACTION = 0; // Bars 1-4.
export const PREVIOUS_PAGE_ACTION = 4;
export const NEXT_PAGE_ACTION = 5;
export const SLOT_ACTION = 6; // The bar's slots 1-10.
export const EXTENDED_ACTION = 16; // The extended bar's slots 1-10.
export const CLICK_ACTION = 26; // The Click bar's slots 1-10.
export const QUICKBAR_ACTION_COUNT = 36;
export const QUICKBAR_SLOTS = 10;
export const QUICKBAR_PAGES = 4;

// The key held with a binding's own key.
export const NO_MODIFIER = 0;
export const SHIFT_MODIFIER = 1;
export const SPACE_MODIFIER = 2;
export const CTRL_MODIFIER = 3;
export const ALT_MODIFIER = 4;

const RECORD_VERSION = 1;
const VK_F1 = 0x70;
const VK_DIGIT_ZERO = 0x30;
const VK_NUMPAD_ZERO = 0x60;
const MAX_VK = 255;
// Backspace, Enter, the modifiers themselves, Caps Lock, Escape, the
// arrows (they walk), and F5, F11 and F12, which the browser keeps.
const REFUSED_KEYS = [ 8, 13, 16, 17, 18, 20, 27, 32, 37, 38, 39, 40, 116, 122, 123 ] as const;
// Ctrl+T, N, W and Tab never reach a page; Alt+Tab and Alt+F4 are the system's.
const REFUSED_CTRL_KEYS = [ 9, 78, 84, 87 ] as const;
const REFUSED_ALT_KEYS = [ 9, 0x73 ] as const;
// Numpad keys the native table has no names for.
const NUMPAD_KEYS = {
	NumpadMultiply: 106,
	NumpadAdd: 107,
	NumpadSubtract: 109,
	NumpadDecimal: 110,
	NumpadDivide: 111
} as const;
const NUMPAD_NAMES = { 106: "N*", 107: "N+", 109: "N-", 110: "N.", 111: "N/" } as const;
// Prefixes by modifier: short on a slot, in full in a sentence.
const SHORT_PREFIXES = [ "", "S+", "Sp+", "C+", "A+" ] as const;
const FULL_PREFIXES = [ "", "Shift+", "Space+", "Ctrl+", "Alt+" ] as const;

/*
================
QuickbarKey

key is a Windows virtual key, 0 for none.
================
*/
export interface QuickbarKey {
	readonly key: number;
	readonly modifier: number;
}
export type QuickbarKeys = readonly QuickbarKey[];

/*
================
QuickbarPress
================
*/
export interface QuickbarPress {
	readonly code: string;
	readonly shift?: boolean;
	readonly ctrl?: boolean;
	readonly alt?: boolean;
	readonly space?: boolean;
}

const UNBOUND = { key: 0, modifier: 0 } as const;

/*
================
digitKeys

1-9 then 0, as the bar numbers its slots.
================
*/
function digitKeys( modifier: number ): QuickbarKey[] {
	return Array.from(
		{ length: QUICKBAR_SLOTS },
		( _, i ) => ({ key: VK_DIGIT_ZERO + (i + 1) % QUICKBAR_SLOTS, modifier })
	);
}

/*
================
defaultQuickbarKeys

The original client's keys; the Click bar has none.
================
*/
export function defaultQuickbarKeys(): QuickbarKeys {
	return [
		...Array.from( { length: QUICKBAR_PAGES }, ( _, i ) => ({ key: VK_F1 + i, modifier: NO_MODIFIER }) ),
		UNBOUND,
		UNBOUND,
		...digitKeys( NO_MODIFIER ),
		...digitKeys( SPACE_MODIFIER ),
		...Array.from( { length: QUICKBAR_SLOTS }, () => UNBOUND )
	];
}

/*
================
quickbarVirtualKey

The native table plus the numpad, which v1.150 never binds.
================
*/
export function quickbarVirtualKey( code: string ): number {
	if ( /^Numpad[0-9]$/.test( code ) ) return VK_NUMPAD_ZERO + Number( code.slice( "Numpad".length ) );
	return (NUMPAD_KEYS as Readonly<Record<string, number>>)[code] ?? virtualKey( code );
}

/*
================
included
================
*/
function included( keys: readonly number[], key: number ): boolean {
	return keys.includes( key );
}

/*
================
quickbarKeyAllowed
================
*/
export function quickbarKeyAllowed( { key, modifier }: QuickbarKey ): boolean {
	if ( !Number.isInteger( key ) || key <= 0 || key > MAX_VK || included( REFUSED_KEYS, key ) ) return false;
	if ( modifier === CTRL_MODIFIER ) return !included( REFUSED_CTRL_KEYS, key );
	if ( modifier === ALT_MODIFIER ) return !included( REFUSED_ALT_KEYS, key );
	return modifier === NO_MODIFIER || modifier === SHIFT_MODIFIER || modifier === SPACE_MODIFIER;
}

/*
================
sameKey
================
*/
function sameKey( a: QuickbarKey, b: QuickbarKey ): boolean {
	return a.key === b.key && a.modifier === b.modifier;
}

/*
================
quickbarKeys

A stored record, checked whole: a damaged one is refused, never half read.
================
*/
export function quickbarKeys( value: unknown ): QuickbarKeys {
	const record = value as { version?: unknown; keys?: unknown; } | null;
	if ( record?.version !== RECORD_VERSION || !Array.isArray( record.keys ) ) {
		throw Error( "Invalid skill bar keys" );
	}
	if ( record.keys.length !== QUICKBAR_ACTION_COUNT ) throw Error( "Invalid skill bar key count" );
	const keys = record.keys.map( ( entry: Partial<QuickbarKey> | null ) =>
		entry?.key === 0 ? UNBOUND : { key: Number( entry?.key ), modifier: Number( entry?.modifier ) }
	);
	const bound = keys.filter( entry => entry.key !== 0 );
	if ( !bound.every( quickbarKeyAllowed ) ) throw Error( "Invalid skill bar key" );
	if ( new Set( bound.map( entry => entry.key + ":" + entry.modifier ) ).size !== bound.length ) {
		throw Error( "Duplicate skill bar key" );
	}
	return keys;
}

/*
================
quickbarKeysRecord
================
*/
export function quickbarKeysRecord( keys: QuickbarKeys ) {
	return { version: RECORD_VERSION, keys };
}

/*
================
pressedKey

The key a press names with the one modifier it carries. Space comes first,
as the native digit reads it, then Shift, Ctrl and Alt.
================
*/
export function pressedKey( press: QuickbarPress ): QuickbarKey {
	const key = quickbarVirtualKey( press.code );
	if ( press.space ) return { key, modifier: SPACE_MODIFIER };
	if ( press.shift ) return { key, modifier: SHIFT_MODIFIER };
	if ( press.ctrl ) return { key, modifier: CTRL_MODIFIER };
	return { key, modifier: press.alt ? ALT_MODIFIER : NO_MODIFIER };
}

/*
================
assignQuickbarKey

One key serves one action: the action that had it loses it.
================
*/
export function assignQuickbarKey( keys: QuickbarKeys, action: number, next: QuickbarKey ): QuickbarKeys {
	return keys.map( ( entry, index ) => {
		if ( index === action ) return next;
		return next.key !== 0 && sameKey( entry, next ) ? UNBOUND : entry;
	} );
}

/*
================
clearQuickbarKey
================
*/
export function clearQuickbarKey( keys: QuickbarKeys, action: number ): QuickbarKeys {
	return assignQuickbarKey( keys, action, UNBOUND );
}

/*
================
clickKeysReleased

The keys without the Click bar's, for while that bar is off.
================
*/
export function clickKeysReleased( keys: QuickbarKeys ): QuickbarKeys {
	return keys.map( ( entry, action ) => action >= CLICK_ACTION ? UNBOUND : entry );
}

/*
================
isDefaultKey
================
*/
export function isDefaultKey( keys: QuickbarKeys, action: number ): boolean {
	return sameKey( keys[action]!, defaultQuickbarKeys()[action]! );
}

/*
================
quickbarAction

The action a press runs, or -1. A held modifier with no binding of its own
leaves the plain key, as a native digit ignores Shift. nativeKeys is the
Option window's table: a key the player gave to a window there beats the
original F1-F4, and a key they chose here beats the window.
================
*/
export function quickbarAction( keys: QuickbarKeys, press: QuickbarPress, nativeKeys: readonly number[] ): number {
	const pressed = pressedKey( press );
	if ( pressed.key === 0 ) return -1;
	const chord = pressed.modifier === NO_MODIFIER ? -1 : keys.findIndex( entry => sameKey( entry, pressed ) );
	if ( chord >= 0 ) return chord;
	const plain = keys.findIndex( entry => entry.key === pressed.key && entry.modifier === NO_MODIFIER );
	if ( plain < 0 ) return -1;
	return isDefaultKey( keys, plain ) && nativeKeys.includes( pressed.key ) ? -1 : plain;
}

/*
================
yieldQuickbarKeys

The Option window just gave these keys to windows: the last choice wins,
so a skill bar key among them is dropped.
================
*/
export function yieldQuickbarKeys( keys: QuickbarKeys, taken: readonly number[] ): QuickbarKeys {
	const lost = ( entry: QuickbarKey, action: number ) =>
		entry.key !== 0 && entry.modifier === NO_MODIFIER && taken.includes( entry.key ) &&
		!isDefaultKey( keys, action );
	return keys.some( lost ) ? keys.map( ( entry, action ) => lost( entry, action ) ? UNBOUND : entry ) : keys;
}

/*
================
keyName
================
*/
function keyName( key: number ): string {
	const named = (NUMPAD_NAMES as Readonly<Record<number, string>>)[key];
	if ( named ) return named;
	const numpad = key - VK_NUMPAD_ZERO;
	return numpad >= 0 && numpad < QUICKBAR_SLOTS ? "N" + numpad : bindingName( key );
}

/*
================
quickbarKeyLabel

"S+Q" on a slot, "Shift+Q" in a sentence, "" for no key.
================
*/
export function quickbarKeyLabel( { key, modifier }: QuickbarKey, full = false ): string {
	if ( key === 0 ) return "";
	return (full ? FULL_PREFIXES : SHORT_PREFIXES)[modifier]! + keyName( key );
}
