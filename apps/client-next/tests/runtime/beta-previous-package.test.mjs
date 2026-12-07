/*
===========================================================================

beta-previous-package.test.mjs - a payload the previous package holds is linked, not written

Successive generations of a release share most payloads: content-named,
the same path in the previous package names the same bytes. Given
--previous, buildBeta links those payloads from the previous package
instead of writing them again (#4337; until now only a payload equal
to its own pack linked, so a decoded member or a moved projection was
written out in full every generation). A payload that is new, changed,
or no payload at all is written as before, and a previous package that
is not there yet links nothing.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/*
================
sha256

The digest a release manifest records for a file's bytes.
================
*/
const sha256 = bytes => createHash( "sha256" ).update( bytes ).digest( "hex" );

/*
================
scratch
================
*/
async function scratch( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "beta-previous-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

/*
================
previousPackage

A previous package on disk: the payload files it holds and the release
manifest naming them, as its own build left them (buildBeta writes
both, and verifies the files against the manifest before finishing).
================
*/
async function previousPackage( root, entries ) {
	const files = [];
	for ( const [file, bytes] of entries ) {
		const target = path.join( root, file );
		await mkdir( path.dirname( target ), { recursive: true } );
		await writeFile( target, bytes );
		files.push( { path: file, length: bytes.length, sha256: sha256( bytes ), kind: "data" } );
	}
	await writeFile(
		path.join( root, "release.json" ),
		JSON.stringify( { format: "sro-beta-release-v1", files } )
	);
	return root;
}

test("the inventory holds the previous package's payloads, and only payloads", async ( t ) => {
	const { previousPayloadInventory } = await import( "../../tools/beta/build.mjs" );
	const root = await scratch( t );
	const bytes = Buffer.from( "payload bytes" );
	const previous = await previousPackage( path.join( root, "previous" ), [
		[ "payload/abc.bin", bytes ],
		[ "payload/nested/deep.bin", bytes ],
		[ "application/index.html", Buffer.from( "<html>" ) ]
	] );
	const inventory = await previousPayloadInventory( previous );
	assert.deepEqual( [ ...inventory.keys() ], [ "payload/abc.bin" ], "flat payloads only" );
	assert.deepEqual( inventory.get( "payload/abc.bin" ), { length: bytes.length, sha256: sha256( bytes ) } );
	assert.equal( (await previousPayloadInventory( undefined )).size, 0, "no previous package" );
	assert.equal(
		(await previousPayloadInventory( path.join( root, "missing" ) )).size,
		0,
		"a previous package that is not there yet"
	);
});

test("a byte-identical payload links from the previous package; anything else names nothing", async ( t ) => {
	const { linkOrWrite, previousPayloadInventory, previousPayloadSource } = await import(
		"../../tools/beta/build.mjs"
	);
	const root = await scratch( t );
	const bytes = Buffer.from( "shared payload" );
	const previous = await previousPackage( path.join( root, "previous" ), [ [ "payload/abc.bin", bytes ] ] );
	const inventory = await previousPayloadInventory( previous );
	const source = previousPayloadSource( previous, inventory, "payload/abc.bin", bytes.length, sha256( bytes ) );
	assert.equal( source, path.join( previous, "payload/abc.bin" ) );
	const target = path.join( root, "package", "payload", "abc.bin" );
	await linkOrWrite( target, bytes, source );
	assert.equal( (await stat( target )).ino, (await stat( source )).ino, "one file, not a copy" );
	assert.deepEqual( await readFile( target ), bytes );
	const changed = Buffer.from( "changed payload" );
	assert.equal(
		previousPayloadSource( previous, inventory, "payload/abc.bin", changed.length, sha256( changed ) ),
		null,
		"changed bytes under the same name"
	);
	assert.equal(
		previousPayloadSource( previous, inventory, "payload/abc.bin", bytes.length + 1, sha256( bytes ) ),
		null,
		"the same name at another length"
	);
	assert.equal(
		previousPayloadSource( previous, inventory, "payload/nope.bin", bytes.length, sha256( bytes ) ),
		null,
		"a payload the previous package never held"
	);
	assert.equal(
		previousPayloadSource( previous, inventory, "application/index.html", bytes.length, sha256( bytes ) ),
		null,
		"not a payload"
	);
	assert.equal(
		previousPayloadSource( undefined, new Map(), "payload/abc.bin", bytes.length, sha256( bytes ) ),
		null,
		"no previous package"
	);
});

test("a previous manifest that is not a beta release is refused", async ( t ) => {
	const { previousPayloadInventory } = await import( "../../tools/beta/build.mjs" );
	const root = await scratch( t );
	const previous = path.join( root, "previous" );
	await mkdir( previous, { recursive: true } );
	await writeFile(
		path.join( previous, "release.json" ),
		JSON.stringify( { format: "something-else", files: [] } )
	);
	await assert.rejects( previousPayloadInventory( previous ), /not a beta release/ );
});
