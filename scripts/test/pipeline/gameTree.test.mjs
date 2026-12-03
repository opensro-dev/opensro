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
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { extractedRoot, gameArchiveRoot } from "../../build/world/paths.mjs";
import { createGameTree, EXTRACTED_LAYOUT, GAME_ARCHIVES, splitGamePath } from "../../lib/gameTree.mjs";
import { closeArchive, foldAscii, openArchive } from "../../lib/pk2.mjs";
import { sampleArchive } from "./pk2Fixture.mjs";

// The archive whose presence says the game root holds a client.
const archiveProbe = path.join( gameArchiveRoot, "Media.pk2" );
// Missing entries named in a failure.
const MISSING_SHOWN = 5;

/*
================
withTree

A temp game root holding sampleArchive() as Media.pk2 and one folder per
overlay ({ name: { relative path: text } }), and the tree over them.
================
*/
async function withTree( overlays, run ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-game-tree-" ) );
	writeFileSync( path.join( root, "Media.pk2" ), sampleArchive() );
	const folders = Object.entries( overlays ).map( ( [name, files] ) => layOverlay( path.join( root, name ), files ) );
	const tree = createGameTree( { archiveRoot: root, overlays: folders } );
	try {
		return await run( tree );
	} finally {
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	}
}

/*
================
sha256
================
*/
function sha256( text ) {
	return createHash( "sha256" ).update( text ).digest( "hex" );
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

test("a game path reads the archive's bytes, whatever its ASCII case", async () => {
	await withTree( {}, tree => {
		assert.equal( tree.read( "media/readme.txt" ).toString(), "hello" );
		assert.equal( tree.read( "MEDIA\\Nested\\DEEP.BIN" ).toString(), "deep bytes" );
		assert.deepEqual( [ ...tree.read( "Media/텍스쳐/검.DDJ" ) ], [ 1, 2, 3 ] );
		assert.equal( tree.exists( "Media/nested/missing.bin" ), false );
	} );
});

test("an overlay's file stands in for the archive's, and the first overlay wins", async () => {
	await withTree( {
		first: { "Media/Readme.txt": "first" },
		second: { "media/README.TXT": "second", "Media/new.txt": "new" }
	}, async tree => {
		assert.equal( tree.read( "Media/Readme.TXT" ).toString(), "first" );
		assert.equal( tree.read( "Media/NEW.txt" ).toString(), "new" );
		assert.equal( await tree.digest( "Media/nested/deep.bin" ), await tree.digest( "media/NESTED/deep.bin" ) );
		assert.equal( await tree.digest( "Media/Readme.txt" ), sha256( "first" ) );
	} );
});

test("an overlay file's digest comes through the caller's hash", async () => {
	await withTree( { laid: { "Media/Readme.txt": "laid" } }, async tree => {
		const hashed = [];
		const digest = await tree.digest( "Media/README.txt", async file => {
			hashed.push( path.basename( file ) );
			return "cached";
		} );
		assert.equal( digest, "cached" );
		assert.deepEqual( hashed, [ "Readme.txt" ] );
	} );
});

test("an extracted tree overlays its archives as <Archive>_extracted", async () => {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-game-tree-" ) );
	writeFileSync( path.join( root, "Media.pk2" ), sampleArchive() );
	layOverlay( path.join( root, "extracted" ), {
		"Media_extracted/Readme.TXT": "extracted",
		"Media_extracted/only.txt": "x"
	} );
	const tree = createGameTree( {
		archiveRoot: root,
		overlays: [ { root: path.join( root, "extracted" ), folderOf: EXTRACTED_LAYOUT } ]
	} );
	try {
		assert.equal( tree.read( "media/readme.txt" ).toString(), "extracted" );
		assert.equal( tree.read( "Media/nested/deep.bin" ).toString(), "deep bytes" );
		assert.deepEqual( tree.files( "Media" ), [
			"Media/nested/deep.bin",
			"Media/only.txt",
			"Media/Readme.TXT",
			"Media/텍스쳐/검.ddj"
		] );
	} finally {
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	}
});

test("a listing merges the layers in their stored case, sorted by folded path", async () => {
	await withTree( { variant: { "Media/nested/Added.bin": "added", "Media/nested/DEEP.bin": "changed" } }, tree => {
		assert.deepEqual( tree.files( "media/nested" ), [ "Media/nested/Added.bin", "Media/nested/DEEP.bin" ] );
		assert.deepEqual( tree.files( "Media" ), [
			"Media/nested/Added.bin",
			"Media/nested/DEEP.bin",
			"Media/Readme.TXT",
			"Media/텍스쳐/검.ddj"
		] );
	} );
});

test("a missing file throws ENOENT naming the game path", async () => {
	await withTree( {}, tree => {
		assert.throws( () => tree.read( "Media/gone.txt" ), { code: "ENOENT", message: /Media\/gone\.txt/ } );
	} );
});

test("a path outside the resource archives is refused", async () => {
	assert.throws( () => splitGamePath( "Music/title.ogg" ), /Not a game path/ );
	assert.throws( () => splitGamePath( "Media" ), /Not a game path/ );
	assert.deepEqual( splitGamePath( "data/", { folder: true } ), { archive: "Data", inner: "" } );
});

/*
================
every archive entry lies in the extracted tree

Until the extracted tree retires (#5204 lane H) the build's game tree
lays it over the archives, so a reader moved onto the tree reads today's
bytes only while the archives add no file the extracted tree lacks. Run
against the game root in use; skipped where it holds no client.
================
*/
test( "every archive entry lies in the game root's extracted tree", { skip: !existsSync( archiveProbe ) }, () => {
	for ( const name of GAME_ARCHIVES ) {
		const archive = openArchive( path.join( gameArchiveRoot, `${name}.pk2` ) );
		try {
			const laid = new Set( listedFolder( path.join( extractedRoot, EXTRACTED_LAYOUT( name ) ) ) );
			const missing = [ ...archive.files.keys() ].filter( key => !laid.has( key ) );
			assert.deepEqual(
				missing.slice( 0, MISSING_SHOWN ),
				[],
				`${name}.pk2: ${missing.length} entries not extracted`
			);
		} finally {
			closeArchive( archive );
		}
	}
} );

/*
================
listedFolder

Every file under folder, as folded paths relative to it.
================
*/
function listedFolder( folder ) {
	const entries = readdirSync( folder, { recursive: true, withFileTypes: true } ).filter( entry => entry.isFile() );
	return entries.map( entry =>
		foldAscii( path.relative( folder, path.join( entry.parentPath, entry.name ) ).split( path.sep ).join( "/" ) )
	);
}
