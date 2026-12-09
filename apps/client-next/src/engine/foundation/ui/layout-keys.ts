/*
===========================================================================

layout-keys.ts - a letter key as the player's keyboard layout names it

The retail client has no DirectInput or raw keyboard: its keys arrive as
WM_KEYDOWN virtual keys (user32 GetKeyState, GetKeyboardLayout and
TranslateMessage are its only keyboard imports), and Windows assigns a
letter's virtual key through the active layout. On AZERTY the key marked
A sends VK_A, so the inventory hotkey "I" is the key marked I wherever it
sits. A browser's KeyboardEvent.code names the physical (QWERTY) position
instead, which bound AZERTY and QWERTZ players to the wrong letters.

Every key event the client emits therefore carries the code of the
layout's letter: event.key when it is a single Latin letter, else the
physical code. Non-Latin layouts (Cyrillic, Greek) keep the physical code,
as Windows gives those keys their position's VK_A..VK_Z. Digits, function
keys and punctuation keep their codes too: the French layout's top row is
still VK_1..VK_0. The code a key went down with is remembered, so its key
up releases the same letter even when Shift or the layout changed between.

A click's CTRL follows the platform's convention too (clickCtrlHeld):
on a Mac, Cmd+click is the CTRL item action, since Ctrl+click there is
the system's secondary click (#6119).

===========================================================================
*/

// navigator.platform names every macOS browser "MacIntel" (Apple silicon too).
const MAC_PLATFORM_PREFIX = "Mac";

/*
================
clickCtrlHeld

Whether a click carries the CTRL item modifier: Ctrl anywhere, and on a
Mac Cmd as well. Port-only (macOS input, no native counterpart): a Mac
player reaches for Cmd+click, which the browser sends as a plain click
with metaKey, so the quick sale and the storage and pet moves never saw
CTRL (#6119). The Windows key stays apart from Ctrl elsewhere.
================
*/
export function clickCtrlHeld(
	event: { readonly ctrlKey: boolean; readonly metaKey: boolean; },
	platform: string
): boolean {
	return event.ctrlKey || event.metaKey && platform.startsWith( MAC_PLATFORM_PREFIX );
}

/*
================
upperLatin

The upper-case Latin letter `text` is (one character, A-Z either case),
or "".
================
*/
function upperLatin( text = "" ): string {
	if ( text.length !== 1 ) return "";
	const upper = text.toUpperCase();
	return upper >= "A" && upper <= "Z" ? upper : "";
}

/*
================
layoutCode

The code the key's layout letter has (KeyA for the key marked A).
================
*/
export function layoutCode( code = "", key = "" ): string {
	const letter = upperLatin( key );
	if ( code.length !== 4 || !code.startsWith( "Key" ) || !upperLatin( code[3]! ) || !letter ) return code;
	return "Key" + letter;
}

/*
================
createLayoutKeys

One event source's held keys: down resolves and remembers, up releases
what went down (or resolves afresh for a key that went down elsewhere).
held reads a physical key's state, as native GetKeyState does for the
Space modifier of the extended quickslot keys (68111A).
================
*/
export function createLayoutKeys() {
	const held = new Map<string, string>();
	return {
		held( code: string ): boolean {
			return held.has( code );
		},
		down( code = "", key = "" ): string {
			const resolved = layoutCode( code, key );
			held.set( code, resolved );
			return resolved;
		},
		up( code = "", key = "" ): string {
			const resolved = held.get( code ) ?? layoutCode( code, key );
			held.delete( code );
			return resolved;
		},
		clear() {
			held.clear();
		}
	};
}
