/*
===========================================================================

gameFiles.mjs - a test's game tree: a folder of game files, no archives

A builder that reads the game tree (lib/gameTree.mjs) through
buildGameTree() is driven in a test by laying the fixture's files
under a temp folder as <Archive>/<path>, making the tree over that
folder alone the build's for the run, then putting the previous one
back. Reads are keyed by game entry, so a fixture that relocates its
folder and reinstalls the tree over the new home reuses what the old
home's build recorded.

===========================================================================
*/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createGameTree, useBuildGameTree } from "../../lib/gameTree.mjs";

/*
================
layGameFile

One fixture file under root, named by its game path.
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
gameTreeOver

The tree over a fresh temp folder holding files ({ game path: bytes
or text }), and the folder itself.
================
*/
function gameTreeOver( files ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-outdoor-game-" ) );
	for ( const [gamePath, bytes] of Object.entries( files ) ) {
		layGameFile( root, gamePath, bytes );
	}
	return { root, tree: createGameTree( { archiveRoot: null, overlays: [ root ] } ) };
}

/*
================
installGameTree

Makes the tree over an existing folder (laid with layGameFile, or -
with folderOf, e.g. EXTRACTED_LAYOUT - one that keeps the extracted
tree's <Archive>_extracted folders) the build's game tree until the
returned restore runs: a test that relocates its fixture installs the
tree over the new home itself.
================
*/
export function installGameTree( root, folderOf ) {
	const overlays = folderOf ? [ { root, folderOf } ] : [ root ];
	const tree = createGameTree( { archiveRoot: null, overlays } );
	const previous = useBuildGameTree( tree );
	return () => {
		useBuildGameTree( previous );
		tree.close();
	};
}

/*
================
withGameTree

Runs run( { root } ) with the tree over files as the build's game
tree; restores the previous tree and removes the folder after.
================
*/
export async function withGameTree( files, run ) {
	const { root, tree } = gameTreeOver( files );
	const previous = useBuildGameTree( tree );
	try {
		return await run( { root } );
	} finally {
		useBuildGameTree( previous );
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	}
}

/*
================
useGameTree

withGameTree for a test that lays more files as it goes: the tree
stays the build's until the test ends (t.after). Returns { root },
and layGameFile adds files under it (a file laid after the tree
first indexed its archive is not seen - lay before the first read,
or use a fresh tree).
================
*/
export function useGameTree( t, files = {} ) {
	const { root, tree } = gameTreeOver( files );
	const previous = useBuildGameTree( tree );
	t.after( () => {
		useBuildGameTree( previous );
		tree.close();
		rmSync( root, { recursive: true, force: true } );
	} );
	return { root };
}
