/*
===========================================================================

fingerprintSourceRoots.test.mjs - a source root keys on content, a data root on stat

Temp roots stand in for the checkout and the generated tree (no game
data), with a hash cache of the test's own. A source root (the checkout's
files) keeps its hash when only mtimes move, as in a fresh worktree, and
moves on a byte change; a data root still moves on a touch; a root with
parts counts only those entries, so a cache beside them can change freely.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import {
	computeResourceBuildFingerprint,
	folderHashes,
	hashRoots
} from "../../build/shared/resourceBuildFingerprint.mjs";

/*
================
fixture

A temp tree with art/ (two files) and intermediate/ (images/, a manifest
and a cache folder), plus a hash cache file.
================
*/
async function fixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-fingerprint-roots-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const art = path.join( root, "art" ), intermediate = path.join( root, "intermediate" );
	await mkdir( path.join( intermediate, "images" ), { recursive: true } );
	await mkdir( path.join( intermediate, "texture-variants" ), { recursive: true } );
	await mkdir( art, { recursive: true } );
	await writeFile( path.join( art, "a.png" ), "alpha" );
	await writeFile( path.join( art, "b.png" ), "beta" );
	await writeFile( path.join( intermediate, "images", "x.png" ), "x" );
	await writeFile( path.join( intermediate, "image-manifest.csv" ), "x.png\n" );
	await writeFile( path.join( intermediate, "texture-variants", "v.ktx" ), "v1" );
	const hashes = await openFileHashCache( path.join( root, "hash-cache.json" ) );
	const hash = roots => hashRoots( roots, hashes );
	return { art, intermediate, hash };
}

/*
================
touch

Moves a file's mtime without changing its bytes, as a fresh checkout does.
================
*/
async function touch( file, seconds ) {
	const at = new Date( Date.now() + seconds * 1000 );
	await utimes( file, at, at );
}

test("a source root keeps its hash when only mtimes move, and moves on a byte change", async t => {
	const { art, hash } = await fixture( t );
	const roots = [ { label: "survival-art", absolutePath: art, source: true } ];
	const before = await hash( roots );
	await touch( path.join( art, "a.png" ), 120 );
	await touch( path.join( art, "b.png" ), 240 );
	assert.equal( await hash( roots ), before, "a checkout's mtimes are not content" );
	await writeFile( path.join( art, "a.png" ), "alphA" );
	await touch( path.join( art, "a.png" ), 360 );
	assert.notEqual( await hash( roots ), before, "a byte change moves the key" );
});

test("the published identity pin follows bytes across checkouts, even with preserved timestamps", async t => {
	const { art } = await fixture( t );
	const saved = process.env.SRO_PUBLISHED_IDENTITIES;
	t.after( () => {
		if ( saved === undefined ) delete process.env.SRO_PUBLISHED_IDENTITIES;
		else process.env.SRO_PUBLISHED_IDENTITIES = saved;
	} );
	const pin = path.join( art, "pin.json" );
	process.env.SRO_PUBLISHED_IDENTITIES = pin;
	const read = async () => {
		const { roots } = await computeResourceBuildFingerprint( undefined, {
			select: root => root.label === "source:SRO_PUBLISHED_IDENTITIES",
			codeRoots: false
		} );
		assert.equal( roots.length, 1 );
		return roots[0].hash;
	};
	const absent = await read();
	await writeFile( pin, '{"id":1}' );
	const before = await read();
	assert.notEqual( before, absent );
	const checkout = new Date( 1700000000000 );
	await utimes( pin, checkout, checkout );
	assert.equal( await read(), before );
	await writeFile( pin, '{"id":2}' );
	await utimes( pin, checkout, checkout );
	assert.notEqual( await read(), before );
});

test("a data root still moves on a touch", async t => {
	const { art, hash } = await fixture( t );
	const roots = [ { label: "extracted", absolutePath: art } ];
	const before = await hash( roots );
	await touch( path.join( art, "a.png" ), 120 );
	assert.notEqual( await hash( roots ), before );
});

test("a root with parts counts only those entries", async t => {
	const { intermediate, hash } = await fixture( t );
	const roots = [ {
		label: "rebuild-assets",
		absolutePath: intermediate,
		parts: [ "images", "image-manifest.csv", "image-discovery.json" ]
	} ];
	const before = await hash( roots );
	await writeFile( path.join( intermediate, "texture-variants", "v.ktx" ), "v2 refilled" );
	assert.equal( await hash( roots ), before, "a cache beside the parts is not an input" );
	await writeFile( path.join( intermediate, "image-discovery.json" ), "{}" );
	assert.notEqual( await hash( roots ), before, "an absent part appearing moves the key" );
	const withDiscovery = await hash( roots );
	await writeFile( path.join( intermediate, "images", "x.png" ), "x2" );
	await touch( path.join( intermediate, "images", "x.png" ), 120 );
	assert.notEqual( await hash( roots ), withDiscovery, "a converted image moving moves the key" );
});

/*
================
a data root's folder hashes name the folder that moved

#4337: "data extracted changed" hid which of extracted/'s folders a build
rewrote. Each top folder (or file) keys on its own lines.
================
*/
test("a data root's folder hashes name the folder that moved", () => {
	const lines = [
		"extracted/A/x.txt|1|10",
		"extracted/A/y.txt|1|10",
		"extracted/B/z.txt|2|10",
		"extracted/top.json|3|10"
	];
	const before = folderHashes( "extracted", lines );
	assert.deepEqual( Object.keys( before ).sort(), [ "extracted/A", "extracted/B", "extracted/top.json" ] );
	const after = folderHashes(
		"extracted",
		lines.map( line => line === "extracted/B/z.txt|2|10" ? "extracted/B/z.txt|2|11" : line )
	);
	assert.deepEqual( Object.keys( before ).filter( name => before[name] !== after[name] ), [ "extracted/B" ] );
});

test("downstream catalogue edits leave the resource sweep alone but still move a direct input", async t => {
	const { art, hash } = await fixture( t );
	const scripts = [ { label: "build-scripts", absolutePath: art, source: true } ];
	const catalogue = path.join( art, "catalogue" );
	await mkdir( catalogue );
	const encoder = path.join( catalogue, "webp_pool.py" );
	await writeFile( encoder, "v1" );
	const code = [ ...scripts, {
		label: "code:scripts/build/catalogue/webp_pool.py",
		absolutePath: encoder,
		source: true
	} ];
	const before = await hash( scripts );
	const direct = await hash( code );
	await writeFile( encoder, "version two" );
	assert.equal( await hash( scripts ), before );
	assert.notEqual( await hash( code ), direct );
	await writeFile( path.join( art, "catalogueAssets.mjs" ), "sibling" );
	assert.notEqual( await hash( scripts ), before );
});
