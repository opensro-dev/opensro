/*
===========================================================================

modal-input.ts - what a modal box keeps from the windows behind it

A box that covers the game takes the pointer's scrolls and drags, and
whatever is aimed at a control that is not its own. Keys are the box's own
business: each one presses other buttons. Which box is in front is the
window order's (runtime/ui/frame/game-windows.ts).

===========================================================================
*/
import type { UiEvent } from "@/engine/contracts/ui";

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
