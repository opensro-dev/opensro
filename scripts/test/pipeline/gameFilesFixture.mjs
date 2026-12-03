/*
===========================================================================

gameFilesFixture.mjs - a test's game: a folder of files, no archives

A builder moved onto the game tree (lib/gameTree.mjs) reads game paths
through buildGameTree(). A test lays its fixture files under a temp
folder as <Archive>/<path> and makes the tree over that folder alone the
build's for the run, then puts the previous one back.

===========================================================================
*/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createGameTree, TEXTDATA_FOLDER, useBuildGameTree } from "../../lib/gameTree.mjs";

/*
================
withGameFiles

Runs run( { root, textdata } ) with the build's game tree over a temp
folder holding files ({ game path: bytes or text }). textdata is the
disk folder of TEXTDATA_FOLDER, for a test that lays its tables there
itself before the builder's first read.
================
*/
export async function withGameFiles( files, run ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-game-files-" ) );
	for ( const [gamePath, bytes] of Object.entries( files ) ) {
		layGameFile( root, gamePath, bytes );
	}
	const textdata = path.join( root, ...TEXTDATA_FOLDER.split( "/" ) );
	mkdirSync( textdata, { recursive: true } );
	const tree = createGameTree( { archiveRoot: null, overlays: [ root ] } );
	const previous = useBuildGameTree( tree );
	try {
		return await run( { root, textdata } );
	} finally {
		useBuildGameTree( previous );
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	}
}

/*
================
layGameFile
================
*/
export function layGameFile( root, gamePath, bytes ) {
	const file = path.join( root, ...gamePath.split( "/" ) );
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, bytes );
	return file;
}

/*
================
useGameFiles

withGameFiles for a synchronous test: the tree over files stays the
build's until the test ends (t.after). Returns { root, textdata }.
================
*/
export function useGameFiles( t, files = {} ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-game-files-" ) );
	for ( const [gamePath, bytes] of Object.entries( files ) ) {
		layGameFile( root, gamePath, bytes );
	}
	const textdata = path.join( root, ...TEXTDATA_FOLDER.split( "/" ) );
	mkdirSync( textdata, { recursive: true } );
	const tree = createGameTree( { archiveRoot: null, overlays: [ root ] } );
	const previous = useBuildGameTree( tree );
	t.after( () => {
		useBuildGameTree( previous );
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	} );
	return { root, textdata };
}

/*
================
withGameRoot

Runs run with the build's tree made fresh over root, a folder of game
files laid as <Archive>/<path> that the test changes between runs (the
tree indexes a folder once).
================
*/
export async function withGameRoot( root, run ) {
	const tree = createGameTree( { archiveRoot: null, overlays: [ root ] } );
	const previous = useBuildGameTree( tree );
	try {
		return await run();
	} finally {
		useBuildGameTree( previous );
		tree.close();
	}
}
