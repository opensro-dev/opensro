/*
===========================================================================

stream-position.ts - how far the ordered stream has been applied (#1466)

The stream position counts the frames above the session-internal range the
consumer has applied, at drain - never at receipt, so a frame lost with a
dying link's inbox is re-sent on resume. It survives a resume and restarts
on a fresh WELCOME. The server keeps every unacknowledged ordered frame for
a resume, so the position is acknowledged about once a second, and at once
after a large frame.

===========================================================================
*/
// The stream position is acknowledged at most this often (#1466).
const STREAM_ACK_INTERVAL_MS = 1000;
// A counted frame at least this large is acknowledged at once, without
// the interval above (port-only transport choice, not native
// behaviour): a quarter of the server's 4 MiB unacknowledged window
// (streamRingMaxBytes in the server's stream ring). A frame that big -
// the EnterWorld result is the one that matters - leaves so little of
// the window that the burst queued behind it parks the server's writer
// until the frame is acked, so its ack must not wait out the rest of
// the interval plus a round trip (#2338). Frames this large do not
// occur in normal play, so the one-second cadence there is unchanged.
const STREAM_ACK_LARGE_FRAME_BYTES = 1 << 20;

/*
================
createStreamPosition
================
*/
export function createStreamPosition() {
	let position = 0, ackedPosition = 0, ackSentAt = -Infinity;
	// A large counted frame was applied since the last ack: the next ack
	// skips the interval.
	let largeFrameUnacked = false;
	return {
		position: () => position,
		/*
		================
		count

		One applied frame above the session-internal range, of payloadBytes.
		================
		*/
		count( payloadBytes: number ) {
			position = (position + 1) >>> 0;
			if ( payloadBytes >= STREAM_ACK_LARGE_FRAME_BYTES ) largeFrameUnacked = true;
		},
		// A fresh stream (no resume token, or a WELCOME that did not resume).
		restart() {
			position = 0;
			largeFrameUnacked = false;
		},
		/*
		================
		ackDue

		The position to acknowledge now, or null: only when it moved, and no
		sooner than STREAM_ACK_INTERVAL_MS after the last ack unless a large
		frame is waiting on it (the server's writer is parked behind it).
		================
		*/
		ackDue( now: number ): number | null {
			if ( position === ackedPosition ) return null;
			if ( !largeFrameUnacked && now - ackSentAt < STREAM_ACK_INTERVAL_MS ) return null;
			ackedPosition = position;
			ackSentAt = now;
			largeFrameUnacked = false;
			return position;
		},
		// A new link acknowledges from nothing.
		resetAcks() {
			ackedPosition = 0;
			ackSentAt = -Infinity;
			largeFrameUnacked = false;
		}
	};
}
