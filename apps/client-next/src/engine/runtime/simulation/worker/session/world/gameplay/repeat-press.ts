/*
===========================================================================

repeat-press.ts - one press of the same action at a time

Port-only, not native: the original sends a request for every click. A held
or scripted key repeats one attack or one pickup faster than the server's
per-session budget (25 requests a second), and the requests over it are
dropped, whichever they are: a move or a potion with them. The server is
still working on the first press, so the same press again within
REPEAT_PRESS_MS changes nothing and is not sent. A walk or a skill in
between makes the next press a new one.

===========================================================================
*/

// The shortest time between two sends of the same press.
export const REPEAT_PRESS_MS = 200;

type PressAction = "attack" | "pickup";

/*
================
createRepeatPress
================
*/
export function createRepeatPress() {
	let last: { action: PressAction; gid: number; atMs: number; } | undefined;
	return {
		/*
================
held

Whether this press repeats the last one too soon to be sent.
================
		*/
		held( action: PressAction, gid: number, now: number ): boolean {
			return last?.action === action && last.gid === gid && now - last.atMs < REPEAT_PRESS_MS;
		},
		/*
================
sent
================
		*/
		sent( action: PressAction, gid: number, now: number ) {
			last = { action, gid, atMs: now };
		},
		/*
================
remove
================
		*/
		remove( gid: number ) {
			if ( last?.gid === gid ) last = undefined;
		},
		/*
================
clear
================
		*/
		clear() {
			last = undefined;
		}
	};
}
