/*
===========================================================================

quickbar-keys-text.ts - the words of the skill bar key window

Port-only, custom. The fixed text the client has no rows for, by
UIIT_PORT_* key.

===========================================================================
*/
const QUICKBAR_KEYS_COPY = {
	UIIT_PORT_QUICKBAR_KEYS_TITLE: "Skill bar keys",
	UIIT_PORT_QUICKBAR_KEYS_HELP: "Point at a slot and press a key, alone or with Shift, Ctrl, Alt or Space.",
	UIIT_PORT_QUICKBAR_KEYS_ERASE: "Backspace clears a slot's key. Esc closes this window.",
	UIIT_PORT_QUICKBAR_KEYS_AIM: "Point at a slot first, then press the key.",
	UIIT_PORT_QUICKBAR_KEYS_REFUSED: "The game or the browser keeps that key. Try another.",
	UIIT_PORT_QUICKBAR_KEYS_SET: "%s is now %k.",
	UIIT_PORT_QUICKBAR_KEYS_CLEARED: "%s has no key now.",
	UIIT_PORT_QUICKBAR_KEYS_NATIVE: "It no longer opens %s.",
	UIIT_PORT_QUICKBAR_KEYS_NONE: "no key",
	UIIT_PORT_QUICKBAR_KEYS_RESTORED: "Back to F1-F4, 1-0 and Space+1-0.",
	UIIT_PORT_QUICKBAR_KEYS_RESET: "Reset all",
	UIIT_PORT_QUICKBAR_KEYS_DONE: "Done",
	UIIT_PORT_QUICKBAR_KEYS_BAR: "Bar %s",
	UIIT_PORT_QUICKBAR_KEYS_PREVIOUS: "Previous bar",
	UIIT_PORT_QUICKBAR_KEYS_NEXT: "Next bar",
	UIIT_PORT_QUICKBAR_KEYS_PREVIOUS_SHORT: "Prev",
	UIIT_PORT_QUICKBAR_KEYS_NEXT_SHORT: "Next",
	UIIT_PORT_QUICKBAR_KEYS_SLOT: "Slot %s",
	UIIT_PORT_QUICKBAR_KEYS_EXTENDED: "Extended slot %s",
	UIIT_PORT_QUICKBAR_KEYS_CLICK: "Click bar slot %s"
} as const;

export type QuickbarKeysText = keyof typeof QUICKBAR_KEYS_COPY;

/*
================
quickbarKeysText

%s is the first value, %k the second.
================
*/
export function quickbarKeysText( key: QuickbarKeysText, value: string | number = "", chord = "" ): string {
	return QUICKBAR_KEYS_COPY[key].replace( "%s", String( value ) ).replace( "%k", chord );
}
