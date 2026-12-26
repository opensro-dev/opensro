/*
===========================================================================

modal-input.ts - what a modal box keeps from the windows behind it

A box that covers the game takes the pointer's scrolls and drags, and
whatever is aimed at a control that is not its own. Keys are the box's own
business: each one presses other buttons. A box drawn over another takes its
controls off the screen (or hides them with its own), so a box answers only
while its controls are among the drawn ones.

===========================================================================
*/
import type { UiControl, UiEvent } from "@/engine/contracts/ui";

const BLOCKED = [ "scroll", "drag", "drag-end", "double-activate" ] as const;

/*
================
modalKeeps

True keeps the event from everything behind the box whose controls start
with prefix. An event without a target passes.
================
*/
export function modalKeeps( event: UiEvent, prefix: string ): boolean {
	if ( BLOCKED.some( kind => kind === event.kind ) ) return true;
	return "id" in event && typeof event.id === "string" && !event.id.startsWith( prefix );
}

/*
================
modalDrawn
================
*/
export function modalDrawn( controls: readonly UiControl[], prefix: string ): boolean {
	return controls.some( control => control.id.startsWith( prefix ) );
}
