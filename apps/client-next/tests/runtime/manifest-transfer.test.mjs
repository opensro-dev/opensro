/*
===========================================================================
manifest-transfer.test.mjs - viewer reuse, raw gzip resume and publication races
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
const { createDownloads } = await import( "../../src/engine/runtime/assets/worker/download.ts" );
const { createPackMirror } = await import( "../../src/engine/foundation/assets/pack-mirror.ts" );

const URL_INDEX = "https://example.test/assets/packs/manifest.json";
const TAG = '"release-1"', TEXT = '{"assets":[]}', BYTES = new Uint8Array( gzipSync( TEXT ) );
const HEADERS = { etag: TAG, "content-length": String( BYTES.length ), "accept-ranges": "bytes" };
const probe = ( tag = TAG ) => new Response( null, { headers: { ...HEADERS, etag: tag, "content-encoding": "gzip" } } );
const meter = { started() {}, ended() {}, timing() {}, transferred() {}, read() {} };

/** @param {typeof fetch} serve */
async function read( serve, controller = new AbortController() ) {
	const previous = globalThis.fetch;
	globalThis.fetch = serve;
	try {
		const { download } = createDownloads( meter, createPackMirror() );
		let tag = /** @type {string|null} */ (null);
		const bytes = await download( URL_INDEX, 1024, controller.signal, undefined, v => {
			tag = v;
		} );
		return { tag, text: new TextDecoder().decode( bytes ) };
	} finally {
		globalThis.fetch = previous;
	}
}

test("a broken gzip download resumes at the compressed offset under a checked generation", async () => {
	let requests = 0;
	const result = await read( async ( url, options ) => {
		if ( options?.method === "HEAD" ) {
			assert.equal( url, URL_INDEX );
			assert.equal( options.cache, "no-store" );
			return probe();
		}
		assert.equal( url, URL_INDEX + ".gz?generation=" + encodeURIComponent( TAG ) );
		if ( ++requests === 1 ) {
			assert.equal( options?.cache, "force-cache" );
			let first = true;
			return new Response(
				new ReadableStream( {
					pull( c ) {
						if ( !first ) return c.error( new TypeError( "disconnected" ) );
						first = false;
						c.enqueue( BYTES.slice( 0, 7 ) );
					}
				} ),
				{ headers: HEADERS }
			);
		}
		assert.equal( options?.cache, "no-store" );
		assert.equal( new Headers( options?.headers ).get( "Range" ), "bytes=7-" );
		return new Response( BYTES.slice( 7 ), {
			status: 206,
			headers: { etag: TAG, "content-range": "bytes 7-" + (BYTES.length - 1) + "/" + BYTES.length }
		} );
	} );
	assert.equal( requests, 2 );
	assert.deepEqual( result, { tag: TAG, text: TEXT } );
});

for ( const mode of [ "weak", "different", "missing", "corrupt", "oversize", "encoded", "probe refused" ] ) {
	test( "canonical index remains authoritative when the sidecar is " + mode, async () => {
		let sidecars = 0;
		const result = await read( async ( url, options ) => {
			if ( options?.method === "HEAD" ) {
				if ( mode === "probe refused" ) throw new TypeError( "offline" );
				return probe( mode === "weak" ? "W/" + TAG : TAG );
			}
			if ( url === URL_INDEX ) return new Response( "canonical", { headers: { etag: '"new"' } } );
			sidecars++;
			if ( mode === "missing" ) return new Response( null, { status: 404 } );
			const bytes = BYTES.slice();
			if ( mode === "corrupt" ) bytes[0] = 0;
			if ( mode === "oversize" ) bytes.fill( 255, bytes.length - 4 );
			const headers = new Headers( HEADERS );
			if ( mode === "different" ) headers.set( "etag", '"old"' );
			if ( mode === "encoded" ) headers.set( "content-encoding", "gzip" );
			return new Response( bytes, { headers } );
		} );
		assert.equal( sidecars, mode === "weak" || mode === "probe refused" ? 0 : 1 );
		assert.deepEqual( result, { tag: '"new"', text: "canonical" } );
	} );
}
test("cancelling the probe starts no fallback", async () => {
	const controller = new AbortController();
	let calls = 0;
	await assert.rejects(
		read( async () => {
			calls++;
			controller.abort( new Error( "cancelled" ) );
			throw new TypeError( "cancelled" );
		}, controller ),
		/cancelled/
	);
	assert.equal( calls, 1 );
});
