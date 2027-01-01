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

In a pile of loot every press of the pickup key names another item, so two
pickups keep PICKUP_GAP_MS apart whatever they name and whatever happens
between them: near the server the picked item is gone before the next press.
A dropped pickup is never answered, and the key stayed stuck on that item
until it was gone.

Attacks, moves and potions count against the same budget, so the pickups take
only what those leave: with fewer than BUDGET_RESERVE requests left, the key
waits. The press after it finds the budget refilled.

===========================================================================
*/

// The shortest time between two sends of the same press.
export const REPEAT_PRESS_MS = 200;

// The shortest time between two pickups: 20 a second at most, under the 25.
const PICKUP_GAP_MS = 50;

// The server's budget for one session (ratelimit.go): requests a second and
// how many may come at once.
const BUDGET_PER_MS = 25 / 1000;
const BUDGET_BURST = 75;
// What the pickups leave for everything else the player does.
const BUDGET_RESERVE = 25;

type PressAction = "attack" | "pickup";

/*
================
createRepeatPress
================
*/
export function createRepeatPress() {
	let last: { action: PressAction; gid: number; atMs: number; } | undefined;
	// Kept through remove and clear: they free a press, not the budget.
	let lastPickupMs = -Infinity;
	let left = BUDGET_BURST, budgetMs: number | undefined, sentBefore = 0;
	return {
		/*
================
budget

Called every step with the frames sent so far: what the server gave back
since the last step, less what was sent in it. The server takes nothing for a
request it drops, so the count never goes below zero. The frames include the
keepalives, about one a second, which the server does not count.
================
		*/
		budget( now: number, sentFrames: number ) {
			const elapsed = Math.max( 0, now - (budgetMs ?? now) );
			const refilled = Math.min( BUDGET_BURST, left + elapsed * BUDGET_PER_MS );
			left = Math.max( 0, refilled - (sentFrames - sentBefore) );
			budgetMs = now;
			sentBefore = sentFrames;
		},
		/*
================
held

Whether this press comes too soon after the last one to be sent.
================
		*/
		held( action: PressAction, gid: number, now: number ): boolean {
			if ( action === "pickup" && (now - lastPickupMs < PICKUP_GAP_MS || left < BUDGET_RESERVE) ) return true;
			return last?.action === action && last.gid === gid && now - last.atMs < REPEAT_PRESS_MS;
		},
		/*
================
sent
================
		*/
		sent( action: PressAction, gid: number, now: number ) {
			last = { action, gid, atMs: now };
			if ( action === "pickup" ) lastPickupMs = now;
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
