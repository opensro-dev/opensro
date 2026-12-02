import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { publishedAssets, assetEncoding } from "../../tools/published-assets.mjs";
import { defined } from "../helpers/defined.mjs";
import { readPublishedAssetBytesSync } from "../../../../scripts/lib/publishedAsset.mjs";
test("published middleware leaves production JS and worker chunks to Vite", () => {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "next-ui-route-" ) );
	try {
		fs.mkdirSync( path.join( root, "dist/assets" ), { recursive: true } );
		fs.writeFileSync( path.join( root, "dist/assets/entry-test.js" ), "export {};" );
		let middleware;
		publishedAssets().configurePreviewServer( {
			config: { root, build: { outDir: "dist" } },
			middlewares: {
				use( fn ) {
					middleware = fn;
				}
			}
		} );
		let delegated = 0;
		defined( middleware )( { url: "/assets/entry-test.js" }, {}, () => delegated++ );
		assert.equal( delegated, 1 );
	} finally {
		fs.rmSync( root, { recursive: true, force: true } );
	}
});

test("HTTP asset delivery revalidates, compresses JSON and bounds partial responses", async t => {
	const { createServer } = await import( "node:http" );
	const { request } = await import( "node:http" );
	const { gunzipSync } = await import( "node:zlib" );
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "next-http-cache-" ) );
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
	fs.mkdirSync( path.join( root, "assets" ), { recursive: true } );
	const body = JSON.stringify( { text: "silkroad".repeat( 10000 ) } );
	fs.writeFileSync( path.join( root, "assets/manifest.json" ), body );
	fs.writeFileSync( path.join( root, "assets/pack.bin" ), "0123456789" );
	let middleware;
	publishedAssets( root ).configureServer( {
		config: { root, build: { outDir: "dist" } },
		middlewares: {
			use( fn ) {
				middleware = fn;
			}
		}
	} );
	const server = createServer( ( req, res ) =>
		middleware( req, res, () => {
			res.statusCode = 404;
			res.end();
		} )
	);
	await new Promise( resolve => server.listen( 0, "127.0.0.1", resolve ) );
	t.after( () => new Promise( resolve => server.close( resolve ) ) );
	const get = ( url, headers = {}, method = "GET" ) =>
		new Promise( ( resolve, reject ) => {
			const req = request( {
				hostname: "127.0.0.1",
				port: defined( server.address() ).port,
				path: url,
				headers,
				method
			}, res => {
				const parts = [];
				res.on( "data", p => parts.push( p ) );
				res.on( "end", () =>
					resolve( { status: res.statusCode, headers: res.headers, body: Buffer.concat( parts ) } ) );
			} );
			req.on( "error", reject );
			req.end();
		} );
	// Packs are served as they lie on disk, by Range; a pack copy beside an
	// absent pack is not a representation of it.
	const pack = Buffer.concat( [ Buffer.from( "SROPACK2" ), Buffer.alloc( 10000, 7 ) ] ),
		name = "/assets/game-001-0123456789ab.bin";
	fs.writeFileSync( path.join( root, name.slice( 1 ) ), pack );
	const ranged = await get( name, { range: "bytes=100-199" } );
	assert.equal( ranged.status, 206 );
	assert.deepEqual( ranged.body, pack.subarray( 100, 200 ) );
	assert.equal( ranged.headers["content-range"], "bytes 100-199/" + pack.length );
	const packHead = await get( name, {}, "HEAD" );
	assert.equal( packHead.headers["content-length"], String( pack.length ) );
	fs.writeFileSync( path.join( root, "assets/absent-000000000000.bin.zst" ), pack );
	assert.equal( (await get( "/assets/absent-000000000000.bin" )).status, 404 );
	// The HD set's subtree (#2061) is served by this same path: its index
	// revalidates like the asset manifest and its packs answer ranges.
	fs.mkdirSync( path.join( root, "hd/packs" ), { recursive: true } );
	const hdIndex = JSON.stringify( { format: "sro-asset-pack-index" } );
	fs.writeFileSync( path.join( root, "hd/packs/manifest.json" ), hdIndex );
	fs.writeFileSync( path.join( root, "hd/packs/hd-pack.bin" ), pack );
	const hdFirst = await get( "/hd/packs/manifest.json", { "accept-encoding": "gzip" } );
	assert.equal( hdFirst.status, 200 );
	assert.equal( gunzipSync( hdFirst.body ).toString(), hdIndex );
	const hdRange = await get( "/hd/packs/hd-pack.bin", { range: "bytes=4-7" } );
	assert.equal( hdRange.status, 206 );
	assert.deepEqual( hdRange.body, pack.subarray( 4, 8 ) );
	assert.equal( (await get( "/hd/packs/absent.bin" )).status, 404 );
	assert.equal( (await get( "/private/secret.txt" )).status, 404 );
	const first = await get( "/assets/manifest.json", { "accept-encoding": "gzip" } );
	assert.equal( first.headers["content-encoding"], "gzip" );
	assert.equal( gunzipSync( first.body ).toString(), body );
	assert.ok( first.body.length < body.length / 100 );
	assert.equal( first.headers["cache-control"], "no-cache" );
	const warm = await get( "/assets/manifest.json", { "if-none-match": first.headers.etag } );
	assert.equal( warm.status, 304 );
	assert.equal( warm.body.length, 0 );
	fs.writeFileSync( path.join( root, "assets/manifest.json" ), '{"changed":true}' );
	const changed = await get( "/assets/manifest.json", { "if-none-match": first.headers.etag } );
	assert.equal( changed.status, 200 );
	assert.notEqual( changed.headers.etag, first.headers.etag );
	const range = await get( "/assets/pack.bin", { range: "bytes=2-5" } );
	assert.equal( range.status, 206 );
	assert.equal( range.headers["content-range"], "bytes 2-5/10" );
	assert.equal( range.body.toString(), "2345" );
	assert.equal( (await get( "/assets/pack.bin", { range: "bytes=20-30" } )).status, 416 );
	const head = await get( "/assets/pack.bin", {}, "HEAD" );
	assert.equal( head.body.length, 0 );
	assert.equal( head.headers["content-length"], "10" );
	assert.equal( (await get( "/assets/pack.bin", {}, "POST" )).status, 405 );
	assert.equal(
		(await get( "/assets/manifest.json", { "accept-encoding": "gzip;q=0" } )).headers["content-encoding"],
		undefined
	);
});

test("encoding negotiation honors exact tokens, quality, explicit refusal and wildcard", () => {
	for (
		const [header, expected] of [
			[ undefined, "identity" ],
			[ "", "identity" ],
			[ "gzip", "gzip" ],
			[ "GZIP; q=1.000", "gzip" ],
			[ "xgzip", "identity" ],
			[ "gzip;q=0", "identity" ],
			[ "gzip;q=0.000, *;q=1", "identity" ],
			[ "*", "gzip" ],
			[ "gzip;q=0.5, identity;q=0.1", "gzip" ],
			[ "gzip;q=0.1, identity;q=0.5", "identity" ],
			[ "identity;q=0,gzip", "gzip" ],
			[ "*;q=0", null ],
			[ "gzip;q=0,identity;q=0", null ],
			[ "gzip;q=invalid", "identity" ]
		]
	) assert.equal( assetEncoding( header, true ), expected, String( header ) );
	assert.equal( assetEncoding( "gzip", false ), "identity" );
	assert.equal( assetEncoding( "identity;q=0,gzip", false ), null );
});
for ( const hook of [ "configureServer", "configurePreviewServer" ] ) {
	test( hook + " delivers byte-identical compressed GLBs and identity ranges", async t => {
		const { createServer, request } = await import( "node:http" ),
			{ gunzipSync } = await import( "node:zlib" ),
			{ createHash } = await import( "node:crypto" );
		const root = fs.mkdtempSync( path.join( os.tmpdir(), "next-glb-http-" ) );
		t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
		fs.mkdirSync( path.join( root, "assets" ) );
		const original = readPublishedAssetBytesSync( "/assets/char/china/chinaman_monk.glb" ),
			target = path.join( root, "assets/model.glb" );
		fs.writeFileSync( target, original );
		fs.writeFileSync( path.join( root, "assets/image.png" ), Buffer.from( [ 1, 2, 3 ] ) );
		let middleware;
		const server = createServer( ( req, res ) => middleware( req, res, () => res.end() ) );
		publishedAssets( root )[hook]( {
			httpServer: server,
			config: { root, build: { outDir: "dist" } },
			middlewares: {
				use( fn ) {
					middleware = fn;
				}
			}
		} );
		await new Promise( resolve => server.listen( 0, "127.0.0.1", resolve ) );
		t.after( () => new Promise( resolve => server.close( resolve ) ) );
		const get = ( headers = {}, method = "GET", url = "/assets/model.glb" ) =>
			new Promise( ( resolve, reject ) => {
				const req = request( {
					hostname: "127.0.0.1",
					port: defined( server.address() ).port,
					path: url,
					headers,
					method
				}, res => {
					const chunks = [];
					res.on( "data", b => chunks.push( b ) );
					res.on( "end", () =>
						resolve( { status: res.statusCode, headers: res.headers, body: Buffer.concat( chunks ) } ) );
				} );
				req.on( "error", reject );
				req.end();
			} );
		const compressed = await get( { "accept-encoding": "gzip" } );
		assert.equal( compressed.headers["content-encoding"], "gzip" );
		assert.equal( compressed.headers.vary, "Accept-Encoding" );
		assert.ok( compressed.body.length < original.length * .6 );
		assert.deepEqual( gunzipSync( compressed.body ), original );
		assert.equal(
			createHash( "sha256" ).update( gunzipSync( compressed.body ) ).digest( "hex" ),
			createHash( "sha256" ).update( original ).digest( "hex" )
		);
		const identity = await get( { "accept-encoding": "gzip;q=0" } );
		assert.deepEqual( identity.body, original );
		assert.equal( identity.headers["content-encoding"], undefined );
		assert.equal( identity.headers["content-length"], String( original.length ) );
		const head = await get( { "accept-encoding": "gzip" }, "HEAD" );
		assert.equal( head.body.length, 0 );
		assert.equal( head.headers["content-encoding"], "gzip" );
		assert.equal( head.headers["content-length"], undefined );
		assert.equal( head.headers.etag, compressed.headers.etag );
		const range = await get( { "accept-encoding": "gzip", range: "bytes=8-63" } );
		assert.equal( range.status, 206 );
		assert.equal( range.headers["content-encoding"], undefined );
		assert.deepEqual( range.body, original.subarray( 8, 64 ) );
		assert.equal( range.headers["content-range"], "bytes 8-63/" + original.length );
		const warm = await get( { "accept-encoding": "gzip", "if-none-match": compressed.headers.etag } );
		assert.equal( warm.status, 304 );
		assert.equal( warm.body.length, 0 );
		assert.equal( warm.headers.vary, "Accept-Encoding" );
		assert.equal( (await get( { "accept-encoding": "gzip;q=0,identity;q=0" } )).status, 406 );
		assert.equal(
			(await get( { "accept-encoding": "gzip" }, "GET", "/assets/image.png" )).headers["content-encoding"],
			undefined
		);
		const changed = Buffer.from( original );
		changed[changed.length - 1] ^= 1;
		fs.writeFileSync( target, changed );
		const refreshed = await get( { "accept-encoding": "gzip", "if-none-match": compressed.headers.etag } );
		assert.equal( refreshed.status, 200 );
		assert.deepEqual( gunzipSync( refreshed.body ), changed );
		assert.notEqual( refreshed.headers.etag, compressed.headers.etag );
		const parallel = await Promise.all( Array.from( { length: 4 }, () => get( { "accept-encoding": "gzip" } ) ) );
		for ( const r of parallel ) {
			assert.deepEqual( gunzipSync( r.body ), changed );
		}
	} );
}

test("models are gzipped at request time, ranges stay raw and edits are never served stale", async t => {
	const { createServer, request } = await import( "node:http" ),
		{ gunzipSync } = await import( "node:zlib" );
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "next-precompressed-" ) );
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
	fs.mkdirSync( path.join( root, "assets" ), { recursive: true } );
	const original = Buffer.alloc( 256 << 10, 13 ), filename = path.join( root, "assets/model.glb" );
	fs.writeFileSync( filename, original );
	let middleware;
	const server = createServer( ( req, res ) => middleware( req, res, () => res.end() ) );
	publishedAssets( root ).configureServer( {
		httpServer: server,
		config: { root, build: { outDir: "dist" } },
		middlewares: {
			use( fn ) {
				middleware = fn;
			}
		}
	} );
	await new Promise( resolve => server.listen( 0, "127.0.0.1", resolve ) );
	t.after( () => new Promise( resolve => server.close( resolve ) ) );
	const get = ( headers = {}, method = "GET", url = "/assets/model.glb" ) =>
		new Promise( ( resolve, reject ) => {
			const req = request( {
				hostname: "127.0.0.1",
				port: defined( server.address() ).port,
				path: url,
				headers,
				method
			}, res => {
				const chunks = [];
				res.on( "data", b => chunks.push( b ) );
				res.on( "end", () =>
					resolve( { status: res.statusCode, headers: res.headers, body: Buffer.concat( chunks ) } ) );
			} );
			req.on( "error", reject );
			req.end();
		} );
	const first = await get( { "accept-encoding": "gzip" } );
	assert.equal( first.headers["content-encoding"], "gzip" );
	assert.deepEqual( gunzipSync( first.body ), original );
	assert.ok( first.body.length < original.length / 10, "the model travelled compressed" );
	const head = await get( { "accept-encoding": "gzip" }, "HEAD" );
	assert.equal( head.headers["content-encoding"], "gzip" );
	assert.equal( head.body.length, 0 );
	// A range is identity bytes: an encoded range would break the pack reader.
	const range = await get( { range: "bytes=4-10", "accept-encoding": "gzip" } );
	assert.equal( range.status, 206 );
	assert.equal( range.headers["content-encoding"], undefined );
	assert.deepEqual( range.body, original.subarray( 4, 11 ) );
	fs.writeFileSync( filename, Buffer.alloc( original.length, 14 ) );
	const changed = await get( { "accept-encoding": "gzip" } );
	assert.deepEqual(
		gunzipSync( changed.body ),
		Buffer.alloc( original.length, 14 ),
		"an edit is never served stale"
	);
});

test("a gzip-only world bundle is served from its .json.gz, stored bytes or decoded", async t => {
	const { createServer, request } = await import( "node:http" ),
		{ gzipSync, gunzipSync } = await import( "node:zlib" );
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "next-gzip-only-" ) );
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
	const body = JSON.stringify( { region: "694e", rows: "silkroad".repeat( 1000 ) } );
	const packed = gzipSync( body );
	fs.mkdirSync( path.join( root, "assets/world/constantinople" ), { recursive: true } );
	fs.writeFileSync( path.join( root, "assets/world/constantinople/region-694e.json.gz" ), packed );
	// A .gz beside no raw file outside the gzip-only rule is not served for it.
	fs.writeFileSync( path.join( root, "assets/world/constantinople/world-regions-694e.json.gz" ), packed );
	let middleware;
	publishedAssets( root ).configureServer( {
		config: { root, build: { outDir: "dist" } },
		middlewares: {
			use( fn ) {
				middleware = fn;
			}
		}
	} );
	const server = createServer( ( req, res ) =>
		middleware( req, res, () => {
			res.statusCode = 404;
			res.end();
		} )
	);
	await new Promise( resolve => server.listen( 0, "127.0.0.1", resolve ) );
	t.after( () => new Promise( resolve => server.close( resolve ) ) );
	const get = ( url, headers = {} ) =>
		new Promise( ( resolve, reject ) => {
			const req = request( {
				hostname: "127.0.0.1",
				port: defined( server.address() ).port,
				path: url,
				headers
			}, res => {
				const parts = [];
				res.on( "data", p => parts.push( p ) );
				res.on( "end", () =>
					resolve( { status: res.statusCode, headers: res.headers, body: Buffer.concat( parts ) } ) );
			} );
			req.on( "error", reject );
			req.end();
		} );
	const bundle = "/assets/world/constantinople/region-694e.json";
	const gzip = await get( bundle, { "accept-encoding": "gzip" } );
	assert.equal( gzip.status, 200 );
	assert.equal( gzip.headers["content-encoding"], "gzip" );
	assert.equal( gzip.headers["content-type"], "application/json" );
	assert.deepEqual( gzip.body, packed );
	assert.equal( gunzipSync( gzip.body ).toString(), body );
	const identity = await get( bundle, { "accept-encoding": "identity" } );
	assert.equal( identity.status, 200 );
	assert.equal( identity.headers["content-encoding"], undefined );
	assert.equal( identity.body.toString(), body );
	assert.equal( (await get( "/assets/world/constantinople/world-regions-694e.json" )).status, 404 );
	assert.equal( (await get( "/assets/world/constantinople/region-0000.json" )).status, 404 );
});
