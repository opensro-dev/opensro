/*
===========================================================================

link-watch.ts - the world entry's stall deadline and the transport stall watch

Two clocks that tell a slow link from a dead one, owned here so the world
session (world.ts) only asks them.

The entry deadline is a stall deadline (#1010): progress (a frame, a
reference chunk, inbound bytes) extends it by its window, and only a full
window of silence fails the attempt. Progress slides it only up to a ceiling
its arm fixes (DEADLINE_MAX_WINDOWS windows): a peer that proves the wire
with keepalive pings while building nothing is wedged, not slow, and must
still fail into the timeout path (#1471 review).

The stall watch notices a request that has waited with nothing at all
arriving since it left (#1418): the link stalled, not the request.

===========================================================================
*/
// The admission window: a world entry's stall deadline between progress
// (a transport grant, a bound world's native synchronization).
export const ADMISSION_TIMEOUT_MS = 10000;
// Progress may slide a deadline this many windows past its arm, no further:
// eighteen admission windows is three minutes (nine for references), long
// enough never to cut a healthy slow entry, finite enough that a wedged
// one still times out and retries instead of loading forever.
const DEADLINE_MAX_WINDOWS = 18;
// A request waiting this long with no frame of any kind arriving since it
// left means the link stalled, not the request: the client pings every 5 s
// (network.ts PING_INTERVAL_MS) and a live link answers within the round
// trip. Prod's 125 movement receipt timeouts (#1418) were such stalls,
// found only by the lane's 10 s watchdog.
const TRANSPORT_STALL_MS = 7000;
// The stall must still hold this much later: after a frozen tab the browser
// can deliver the frames that arrived meanwhile only after a step has run.
const TRANSPORT_STALL_CONFIRM_MS = 1000;

/*
================
createEntryDeadline

The admission deadline. A cleared deadline (0) stays cleared until the next
arm: progress never revives it (the presentation barrier owns that wait).
================
*/
export function createEntryDeadline() {
	let deadline = 0, windowMs = 0, ceiling = 0;
	return {
		/*
		================
		arm

		Arm the deadline as a stall window of window ms from now, and fix the
		progress ceiling DEADLINE_MAX_WINDOWS windows past this moment.
		================
		*/
		arm( now: number, window: number ) {
			windowMs = window;
			deadline = now + window;
			ceiling = now + window * DEADLINE_MAX_WINDOWS;
		},
		/*
		================
		progress

		The link is still delivering: push an armed deadline out by its
		window, never past the ceiling its arm fixed. A keepalive-only wire
		therefore still times out once the ceiling passes.
		================
		*/
		progress( now: number ) {
			if ( deadline ) deadline = Math.min( now + windowMs, ceiling );
		},
		clear() {
			deadline = 0;
		},
		expired( now: number ): boolean {
			return deadline !== 0 && now >= deadline;
		}
	};
}

/*
================
createStallWatch

The oldest outstanding request's send time (step clock), the event-clock
moment that request was first seen outstanding, and when the current stall
was first seen. The world keeps no last-inbound time of its own (#1474): a
frame proves the link alive after a request only on the network's clock,
never by the step that happened to sample it, so a frozen tab's backlog is
not dated fresh.
================
*/
export function createStallWatch() {
	let since: number | undefined, baseAt = -Infinity, seenAtMs: number | undefined;
	return {
		/*
		================
		step

		True once a request has waited TRANSPORT_STALL_MS with nothing at all
		arriving since it left (receivedAt, the network's event clock), and
		still so TRANSPORT_STALL_CONFIRM_MS later.
		================
		*/
		step( now: number, outstandingSince: number | undefined, receivedAt: number ): boolean {
			if ( outstandingSince === undefined ) {
				since = undefined;
				seenAtMs = undefined;
				return false;
			}
			// A newly oldest request bases its watch now, on the event clock:
			// frames already delivered (entry's setup frames, a frozen tab's
			// backlog, one landing in the request's own step) left before it
			// did, however late a step notices them (#1460, #1474).
			if ( since !== outstandingSince ) {
				since = outstandingSince;
				baseAt = performance.now();
			}
			// Alive only if a frame arrived after the request left (strictly,
			// on the network's event clock).
			if ( now - outstandingSince < TRANSPORT_STALL_MS || receivedAt > baseAt ) {
				seenAtMs = undefined;
				return false;
			}
			seenAtMs ??= now;
			if ( now - seenAtMs < TRANSPORT_STALL_CONFIRM_MS ) return false;
			seenAtMs = undefined;
			return true;
		}
	};
}
