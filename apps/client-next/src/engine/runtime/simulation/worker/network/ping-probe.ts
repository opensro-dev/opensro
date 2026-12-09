/*
===========================================================================

ping-probe.ts - the round trip the transport echo measures

Uses the existing transport echo on the gameplay link (server OpPing): no
HTTP estimate and no clock synchronization. One tiny probe per
PING_INTERVAL_MS; a sample expires after PING_STALE_MS and is never carried
across a link generation (reset). The network owner (network.ts) sends
the probe and hands the PONG back.

===========================================================================
*/
const PING_INTERVAL_MS = 5000;
const PING_STALE_MS = 15000;
// The probe's payload: a u32 LE token the PONG must echo.
const PING_TOKEN_BYTES = 4;
// No probe while the link has this much outbound data queued: the echo
// would measure the backlog, not the link.
const PING_BACKLOG_LIMIT = 65536;

/*
================
createPingProbe
================
*/
export function createPingProbe() {
	let token = 0, pending = false, sentAt = -Infinity, receivedAt = -Infinity;
	let measured: number | null = null;
	return {
		/*
		================
		due

		The next probe's payload when one is due now, or null. The probe
		counts as sent from here.
		================
		*/
		due( now: number, buffered: number ): Uint8Array | null {
			if ( now - sentAt < PING_INTERVAL_MS || buffered >= PING_BACKLOG_LIMIT ) return null;
			const payload = new Uint8Array( PING_TOKEN_BYTES );
			new DataView( payload.buffer ).setUint32( 0, ++token, true );
			sentAt = now;
			pending = true;
			return payload;
		},
		/*
		================
		answer

		A PONG: it completes the probe only when it echoes the pending token.
		================
		*/
		answer( payload: Uint8Array ) {
			if ( !pending || payload.length !== PING_TOKEN_BYTES ) return;
			const echoed = new DataView( payload.buffer, payload.byteOffset, PING_TOKEN_BYTES ).getUint32( 0, true );
			if ( echoed !== (token >>> 0) ) return;
			receivedAt = performance.now();
			measured = Math.max( 0, Math.round( receivedAt - sentAt ) );
			pending = false;
		},
		/*
		================
		sample

		The last round trip in ms, while it is fresh.
		================
		*/
		sample( now: number ): number | null {
			return now - receivedAt < PING_STALE_MS ? measured : null;
		},
		reset() {
			pending = false;
			sentAt = receivedAt = -Infinity;
			measured = null;
		}
	};
}
