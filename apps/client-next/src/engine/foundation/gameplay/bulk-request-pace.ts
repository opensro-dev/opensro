/*
===========================================================================

bulk-request-pace.ts - how fast a bulk action may send its requests

Port-only. A sort, a pet bag transfer or sale and a warehouse Withdraw All
send one request after another by themselves, each as soon as the last was
answered. On a fast connection that passes the server's budget of 25
requests a second (ratelimit.go): the server drops the request without an
answer, the inventory waits for one, and after ten seconds it is locked
until a reconnect. This pace stays under the budget and leaves the rest to
the player, who still moves and fights.

===========================================================================
*/

// 1000 / 60 is about 17 requests a second of the server's 25.
export const BULK_REQUEST_GAP_MS = 60;

/*
================
createBulkRequestPace
================
*/
export function createBulkRequestPace() {
	let sentAt: number | null = null;
	return {
		// A clock that went back (a new world session) waits for nothing.
		due: ( now: number ) => sentAt === null || now < sentAt || now - sentAt >= BULK_REQUEST_GAP_MS,
		sent( now: number ) {
			sentAt = now;
		}
	};
}
