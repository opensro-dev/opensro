/*
===========================================================================

perf-crowd-login.test.mjs - each crowd login dials from its own address

The Agent paces password logins per client address (burst 10, one every
6 s); a 32-peer crowd from one address waited 132 s for its logins. Each
login now dials from its own 127.2/16 loopback source (crowd.mjs
peerSourceAddress, probeSession.mjs postJsonFrom), as each player arrives
from its own address in production.

===========================================================================
*/
import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { peerSourceAddress } from "../../tools/perf/core/crowd.mjs";
import { postJsonFrom, ProbeSessionHttpError } from "../../../../scripts/lib/probeSession.mjs";

// More logins than one /24 holds, so the next block is reached.
const LOGINS = 600;
const SOURCE = /^127\.2\.(\d+)\.(\d+)$/;
const FIRST_HOST = 1, LAST_HOST = 254;
const RETRY_AFTER_S = 6;

/*
================
listen

A loopback server answering every request with answer( request, body ).
================
*/
async function listen( answer ) {
	const server = createServer( ( request, response ) => {
		let body = "";
		request.on( "data", chunk => body += chunk );
		request.on( "end", () => answer( request, body, response ) );
	} );
	await new Promise( resolve => server.listen( 0, "127.0.0.1", () => resolve( undefined ) ) );
	const address = /** @type {import("node:net").AddressInfo} */ (server.address());
	return { server, url: `http://127.0.0.1:${address.port}/title/login` };
}

test("every login has its own loopback source, never a network or broadcast address", () => {
	const addresses = Array.from( { length: LOGINS }, ( _, n ) => peerSourceAddress( n ) );
	assert.equal( new Set( addresses ).size, LOGINS );
	for ( const address of addresses ) {
		const [, , host] = address.match( SOURCE ) ?? [];
		assert.ok( Number( host ) >= FIRST_HOST && Number( host ) <= LAST_HOST, address );
	}
});

test("a login is sent from its source address and answers its JSON body", async () => {
	const { server, url } = await listen( ( request, body, response ) => {
		response.setHeader( "content-type", "application/json" );
		response.end( JSON.stringify( { from: request.socket.remoteAddress, body: JSON.parse( body ) } ) );
	} );
	try {
		const answer = await postJsonFrom( url, { id: "perf1" }, peerSourceAddress( 6 ) );
		assert.deepEqual( answer, { from: "127.2.0.7", body: { id: "perf1" } } );
	} finally {
		server.close();
	}
});

test("a refused login throws the status and Retry-After fetch's path reports", async () => {
	const { server, url } = await listen( ( request, body, response ) => {
		response.statusCode = 429;
		response.setHeader( "retry-after", String( RETRY_AFTER_S ) );
		response.end( JSON.stringify( { ok: false, code: "RATE_LIMITED" } ) );
	} );
	try {
		await assert.rejects(
			postJsonFrom( url, { id: "perf1" }, peerSourceAddress( 0 ) ),
			error =>
				error instanceof ProbeSessionHttpError && error.status === 429 && error.retryAfter === RETRY_AFTER_S &&
				error.body?.code === "RATE_LIMITED"
		);
	} finally {
		server.close();
	}
});
