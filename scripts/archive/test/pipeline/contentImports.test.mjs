/*
===========================================================================

contentImports.test.mjs - the projection manifest names its content imports

The Go data tests tell a native tree from one with content imports by the
manifest's "imports" (#4992). The list comes from the importers' markers in
extracted/: a native tree lists none, the preparation record is not an
import, and the names are sorted. The one marker rule lives in
scripts/lib/expandedBuild.mjs (#5000), which the client tests read as
CONTENT_IMPORTS; the bundle builder records the same rule's answer.
Synthetic files; no game data is read.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { appliedContentImports } from "../../build/server/buildServerGameDataBundle.mjs";
import { CONTENT_IMPORTS, contentImportsIn } from "../../lib/expandedBuild.mjs";

/*
================
withExtracted

A temporary extracted/ root holding the named files and folders.
================
*/
async function withExtracted( files, folders, check ) {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "content-imports-" ) );
	try {
		for ( const name of files ) {
			fs.writeFileSync( path.join( root, name ), "{}" );
		}
		for ( const name of folders ) {
			fs.mkdirSync( path.join( root, name ) );
		}
		await check( root );
	} finally {
		fs.rmSync( root, { recursive: true, force: true } );
	}
}

test("a native extraction lists no imports", async () => {
	await withExtracted( [ ".opensro-preparation.json" ], [ "Media_extracted" ], async ( root ) => {
		assert.deepEqual( await appliedContentImports( root ), [] );
		assert.deepEqual( contentImportsIn( root ), [] );
	} );
});

test("each import marker names its import, sorted", async () => {
	await withExtracted(
		[ ".opensro-styria.json", ".opensro-battle-arena.json", ".opensro-preparation.json", "notes.json" ],
		[ ".opensro-arabia-originals", "Media_extracted" ],
		async ( root ) => {
			assert.deepEqual( await appliedContentImports( root ), [ "battle-arena", "styria" ] );
			assert.deepEqual( contentImportsIn( root ), [ "battle-arena", "styria" ] );
		}
	);
});

test("the client reader answers for its own tree, and a root not yet built lists none", () => {
	assert.ok( Array.isArray( CONTENT_IMPORTS ) );
	assert.deepEqual( contentImportsIn( path.join( os.tmpdir(), "content-imports-not-built" ) ), [] );
});
