/*
===========================================================================

fileLink.test.mjs - a linked file is shared, and no writer writes through it

A published file may be a hard link to the file that already holds its
bytes (fileLink.mjs, atomicPublish.publishLinked). That is safe only
while every writer of the tree replaces a file by rename: a write in
place would change the bytes under every other name. These tests lay a
link and then write through each writer, and require the other name to
keep its bytes.

===========================================================================
*/
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { publishLinked, replaceFileSync } from "../../build/shared/atomicPublish.mjs";
import { layLinkSync, linkRefused, sameFile } from "../../build/shared/fileLink.mjs";
import { writeJsonIfChanged, writeJsonIfChangedSync } from "../../build/shared/jsonOut.mjs";
import { writeIntoPublicTree, writeIntoPublicTreeSync } from "../../build/shared/publicWrite.mjs";

const SOURCE_BYTES = "source bytes";
const NEW_BYTES = "new bytes";
// NTFS gives one file at most this many names.
const NTFS_NAMES = 1024;

/*
================
withLinkedPair

A temp directory with source.bin and target.bin, target laid by
publishLinked so both names share one file.
================
*/
async function withLinkedPair( run ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-file-link-" ) );
	const source = path.join( root, "source.bin" );
	const target = path.join( root, "nested", "target.bin" );
	await writeFile( source, SOURCE_BYTES );
	try {
		await publishLinked( source, target, { claim: false } );
		await run( source, target );
	} finally {
		await rm( root, { recursive: true, force: true } );
	}
}

test("publishLinked lays the target as the source's own file", async () => {
	await withLinkedPair( async ( source, target ) => {
		assert.ok( await sameFile( source, target ) );
		assert.equal( await readFile( target, "utf8" ), SOURCE_BYTES );
	} );
});

test("publishLinked on a target that already is the source changes nothing", async () => {
	await withLinkedPair( async ( source, target ) => {
		assert.equal( await publishLinked( source, target, { claim: false } ), false );
		assert.ok( await sameFile( source, target ) );
	} );
});

const WRITERS = {
	writeIntoPublicTree: ( target, bytes ) => writeIntoPublicTree( target, Buffer.from( bytes ) ),
	writeIntoPublicTreeSync: async ( target, bytes ) => writeIntoPublicTreeSync( target, Buffer.from( bytes ) ),
	replaceFileSync: async ( target, bytes ) => replaceFileSync( target, bytes ),
	writeJsonIfChanged: ( target, bytes ) => writeJsonIfChanged( target, { bytes } ),
	writeJsonIfChangedSync: async ( target, bytes ) => writeJsonIfChangedSync( target, { bytes } )
};

for ( const [name, write] of Object.entries( WRITERS ) ) {
	test(`${name} replaces a linked target and leaves the other name whole`, async () => {
		await withLinkedPair( async ( source, target ) => {
			await write( target, NEW_BYTES );
			assert.equal( await readFile( source, "utf8" ), SOURCE_BYTES );
			assert.equal( await sameFile( source, target ), false );
		} );
	});
}

test("layLinkSync replaces an existing target with the source's file", async () => {
	await withLinkedPair( async ( source, target ) => {
		const other = path.join( path.dirname( source ), "other.bin" );
		writeFileSync( other, NEW_BYTES );
		layLinkSync( other, target );
		assert.ok( await sameFile( other, target ) );
		assert.equal( readFileSync( source, "utf8" ), SOURCE_BYTES );
	} );
});

test("linkRefused names the volume's refusals and nothing else", () => {
	for ( const code of [ "EXDEV", "EPERM", "ENOTSUP", "EMLINK" ] ) assert.ok( linkRefused( { code } ) );
	for ( const code of [ "ENOENT", "EEXIST", "EACCES" ] ) assert.equal( linkRefused( { code } ), false );
	assert.equal( linkRefused( undefined ), false );
	assert.ok( linkRefused( { code: "UNKNOWN", syscall: "link" } ) );
	assert.equal( linkRefused( { code: "UNKNOWN", syscall: "rename" } ), false );
});

// A release build's cache held one lightmap under every name NTFS allows
// (31 December 2026): the build stopped at the next region that has it.
test( "a file with every name NTFS allows is copied", { skip: process.platform !== "win32" }, async () => {
	await withLinkedPair( async ( source, target ) => {
		const root = path.dirname( source );
		for ( let name = 0; name < NTFS_NAMES; name++ ) layLinkSync( source, path.join( root, `${name}.bin` ) );
		await publishLinked( source, target, { claim: false } );
		const last = path.join( root, `${NTFS_NAMES - 1}.bin` );
		assert.equal( await sameFile( source, last ), false );
		assert.equal( readFileSync( last, "utf8" ), SOURCE_BYTES );
	} );
} );
