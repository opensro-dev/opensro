/*
===========================================================================

gameTree.test.mjs - a game path reads from the first layer that holds it

Archives written here (pk2Fixture.mjs) stand in for the client's: a
game path reads the archive's bytes in place, an overlay's file stands
in for the archive's, the first overlay wins, lookups fold ASCII case
only, and a listing merges the layers in their stored case.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createGameTree, splitGamePath } from "../../lib/gameTree.mjs";
import { sampleArchive } from "./pk2Fixture.mjs";

/*
================
withTree

A temp game root holding sampleArchive() as Media.pk2 and one folder per
overlay ({ name: { relative path: text } }), and the tree over them.
================
*/
function withTree( overlays, run ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-game-tree-" ) );
	writeFileSync( path.join( root, "Media.pk2" ), sampleArchive() );
	const folders = Object.entries( overlays ).map( ( [name, files] ) => layOverlay( path.join( root, name ), files ) );
	const tree = createGameTree( { archiveRoot: root, overlays: folders } );
	try {
		return run( tree );
	} finally {
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	}
}

/*
================
layOverlay
================
*/
function layOverlay( folder, files ) {
	for ( const [relative, text] of Object.entries( files ) ) {
		const file = path.join( folder, ...relative.split( "/" ) );
		mkdirSync( path.dirname( file ), { recursive: true } );
		writeFileSync( file, text );
	}
	return folder;
}

test("a game path reads the archive's bytes, whatever its ASCII case", () => {
	withTree( {}, tree => {
		assert.equal( tree.read( "media/readme.txt" ).toString(), "hello" );
		assert.equal( tree.read( "MEDIA\\Nested\\DEEP.BIN" ).toString(), "deep bytes" );
		assert.deepEqual( [ ...tree.read( "Media/텍스쳐/검.DDJ" ) ], [ 1, 2, 3 ] );
		assert.equal( tree.exists( "Media/nested/missing.bin" ), false );
	} );
});

test("an overlay's file stands in for the archive's, and the first overlay wins", () => {
	withTree( {
		first: { "Media/Readme.txt": "first" },
		second: { "media/README.TXT": "second", "Media/new.txt": "new" }
	}, tree => {
		assert.equal( tree.read( "Media/Readme.TXT" ).toString(), "first" );
		assert.equal( tree.read( "Media/NEW.txt" ).toString(), "new" );
		assert.equal( tree.digest( "Media/nested/deep.bin" ), tree.digest( "media/NESTED/deep.bin" ) );
	} );
});

test("a listing merges the layers in their stored case, sorted by folded path", () => {
	withTree( { variant: { "Media/nested/Added.bin": "added", "Media/nested/DEEP.bin": "changed" } }, tree => {
		assert.deepEqual( tree.files( "media/nested" ), [ "Media/nested/Added.bin", "Media/nested/DEEP.bin" ] );
		assert.deepEqual( tree.files( "Media" ), [
			"Media/nested/Added.bin",
			"Media/nested/DEEP.bin",
			"Media/Readme.TXT",
			"Media/텍스쳐/검.ddj"
		] );
	} );
});

test("a missing file throws ENOENT naming the game path", () => {
	withTree( {}, tree => {
		assert.throws( () => tree.read( "Media/gone.txt" ), { code: "ENOENT", message: /Media\/gone\.txt/ } );
	} );
});

test("a path outside the resource archives is refused", () => {
	assert.throws( () => splitGamePath( "Music/title.ogg" ), /Not a game path/ );
	assert.throws( () => splitGamePath( "Media" ), /Not a game path/ );
	assert.deepEqual( splitGamePath( "data/", { folder: true } ), { archive: "Data", inner: "" } );
});
