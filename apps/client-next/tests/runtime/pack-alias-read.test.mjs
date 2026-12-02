/*
===========================================================================

pack-alias-read.test.mjs - an alias in a large pack is read through its member's block

A group stores each content once; another path of the same bytes is an
alias row naming the member (#5038, scripts/build/assetPackAliases.mjs).
The index admits an alias as its member's entry under its own path
(packs/index/index.ts). A small pack is fetched whole, so the alias case
in packs.test.mjs never reaches the block reader; a large pack is read by
block (packs/blocks.ts), and there the block must be found by where the
bytes sit, not by the path.

Keyed by path, every alias in a large pack was refused as "Invalid pack
block range". That is how the monster portrait step failed on a variant
model two monsters share (2026-12-02), and how a player's window would
have failed on any of the 2,545 aliases of that build.

The suites share tests/helpers/packs-fixture.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { disk, fixture, sha } from "../helpers/packs-fixture.mjs";

const { createPacks } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/assets/worker/packs/packs.ts" ) ).href
);

// Past the size a pack is fetched whole at (packs.ts SMALL_PACK_BYTES),
// so its members are read by block.
const LARGE_PACK_BYTES = 16 << 20;
// What a read may return at most: the fixture's members are a few bytes.
const READ_LIMIT = 100;
// The fixture's member a.bin.
const MEMBER_BYTES = [ 1, 2, 3 ];

/*
================
largePackServer

The download a pack reader is given: the manifest, and the pack by range
only.
================
*/
function largePackServer( manifest, pack ) {
	return async ( url, limit, signal, range ) => {
		if ( url.endsWith( "manifest.json" ) ) return new TextEncoder().encode( JSON.stringify( manifest ) );
		assert.ok( range, "a large pack is never fetched whole" );
		return pack.slice( range.start, range.end + 1 );
	};
}

test("an alias in a large pack is read through its member's block", async t => {
	disk( t );
	const f = fixture();
	const padded = new Uint8Array( LARGE_PACK_BYTES );
	padded.set( f.bytes );
	f.pack.bytes = padded.length;
	f.pack.sha256 = sha( padded );
	const manifest = {
		...f.manifest,
		version: 3,
		aliases: [ { path: "/assets/c.bin", of: "/assets/a.bin", group: "test" } ]
	};
	const packs = createPacks( largePackServer( manifest, padded ) );
	const read = name =>
		packs.read( new URL( `http://localhost/assets/${name}` ), READ_LIMIT, new AbortController().signal );
	assert.deepEqual( [ ...await read( "c.bin" ) ], MEMBER_BYTES, "the alias first, before its member was ever read" );
	assert.deepEqual( [ ...await read( "a.bin" ) ], MEMBER_BYTES );
	await packs.flush();
	packs.dispose();
});
