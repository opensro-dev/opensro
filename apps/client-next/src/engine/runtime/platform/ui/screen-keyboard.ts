/*
===========================================================================

screen-keyboard.ts - text edits and the on-screen keyboard of a phone

A key of an on-screen keyboard names no physical key: Chrome on Android
reports its code as "". The bridge reads game keys by their code and drops
an event without one, so Enter on a phone never sent a chat line
(BR-261227-1352-1FAD).

===========================================================================
*/

// The chat edits end in this: the chat line, a stall's chat, the global chat.
const CHAT_EDIT_SUFFIX = "chat-text";

/*
================
configureEnterKey

What the keyboard shows on its Enter key. Without it a keyboard may show
"next" there, which moves to another edit and sends no Enter.
================
*/
export function configureEnterKey( element: HTMLInputElement, id: string ): void {
	element.enterKeyHint = id.endsWith( CHAT_EDIT_SUFFIX ) ? "send" : "done";
}

/*
================
screenEnter

Whether a key event is Enter on an on-screen keyboard.
================
*/
export function screenEnter( event: { readonly code: string; readonly key: string; } ): boolean {
	return !event.code && event.key === "Enter";
}
