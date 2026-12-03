/*
===========================================================================

stateLayout.mjs - where each entry of a .state folder lives

A tree's .state holds what the tools keep between runs. Left to each tool it
grew to 41 top-level entries in the hub (owner 2026-12-02: "max 5 subfolder
inside"), with caches, records, locks, logs and RE databases side by side and
no way to tell which could go. Now every entry is listed once in
state-layout.json under one of five role folders:

  cache     rebuildable; deleting one costs a slower next run, never a wrong one
  ledgers   records a build or tool reads back to decide what it owns
  locks     the cross-process locks
  logs      run logs, gate failure reports, probe and analysis outputs
  re        revtool databases and the RE Python environment

statePath( stateRoot, name, ...rest ) is the one way to name an entry. An
unlisted name throws with the fix ("add it to state-layout.json"), so a new
tool cannot put a 42nd entry at the top; check:generated-root refuses a path
built by hand. The Python twin is scripts/core/state_layout.py, reading the same
table.

An entry still at its old flat place is used there until it is moved:
branches on the code before the layout keep reading the flat names, so
moving an entry under them would hand them an empty cache, or an empty
revtool database they would then write labels into. The move is one
explicit command run once the layout is on main:

  node scripts/lib/stateLayout.mjs migrate [<tree>...]   (default: the main checkout)

It moves every listed flat entry into its role folder and leaves anything
in use (Windows refuses to rename a folder with an open file) for a rerun.

A variant tree's own records (variant-stamp.json, variant-content.json, the
step journal, the blob store) are not entries here: the release road reads
them at fixed paths through sro_paths.tree_state_root.

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LAYOUT = JSON.parse( fs.readFileSync( new URL( "./state-layout.json", import.meta.url ), "utf8" ) );

export const STATE_ROLES = Object.freeze( Object.keys( LAYOUT.roles ) );
export const STATE_ENTRIES = Object.freeze( { ...LAYOUT.entries } );
export const STATE_FOLDER = ".state";

/*
================
stateRootOf

The .state of one tree (a checkout, the generated tree's parent, a variant).
sro_paths.py tree_state_root is the Python twin.
================
*/
export function stateRootOf( tree ) {
	return path.join( tree, STATE_FOLDER );
}

/*
================
entryPlace

Where an entry lives below its state root: <role>/<name>, or <role> itself
when the entry is the role folder (locks).
================
*/
function entryPlace( name ) {
	const role = STATE_ENTRIES[name];
	if ( !role ) {
		throw Error(
			`.state entry ${JSON.stringify( name )} is not in scripts/lib/state-layout.json: add it there with its ` +
				`role (${STATE_ROLES.join( ", " )}) so it lands in one of the five folders`
		);
	}
	return role === name ? [ role ] : [ role, name ];
}

/*
================
migrateStateRoot

Moves every listed entry still at the top of stateRoot into its role folder.
Best effort: a refused rename is left for the next process. Returns the names
moved.
================
*/
export function migrateStateRoot( stateRoot ) {
	const moved = [];
	let names;
	try {
		names = fs.readdirSync( stateRoot );
	} catch {
		return moved;
	}
	for ( const name of names ) {
		const role = STATE_ENTRIES[name];
		if ( !role || role === name ) continue;
		const target = path.join( stateRoot, role, name );
		if ( fs.existsSync( target ) ) continue;
		try {
			fs.mkdirSync( path.join( stateRoot, role ), { recursive: true } );
			fs.renameSync( path.join( stateRoot, name ), target );
			moved.push( name );
		} catch {
			// In use or raced by another process; the next one retries.
		}
	}
	return moved;
}

/*
================
statePath

The path of entry name (plus any parts below it) in stateRoot: its role
folder, or its old flat place while it is still there unmoved.
================
*/
export function statePath( stateRoot, name, ...rest ) {
	const place = entryPlace( name );
	const placed = path.join( stateRoot, ...place );
	const flat = path.join( stateRoot, name );
	const at = place.length > 1 && !fs.existsSync( placed ) && fs.existsSync( flat ) ? flat : placed;
	return path.join( at, ...rest );
}

/*
================
main

migrate [<tree>...]: move the flat entries of each tree's .state (default
the main checkout, two folders above this file's checkout) into their role
folders and report what moved and what is left at the top.
================
*/
function main( argv ) {
	if ( argv[0] !== "migrate" ) {
		console.error( "usage: node scripts/lib/stateLayout.mjs migrate [<tree>...]" );
		return 2;
	}
	const trees = argv.length > 1 ? argv.slice( 1 ) : [ fileURLToPath( new URL( "../../", import.meta.url ) ) ];
	for ( const tree of trees ) {
		const root = stateRootOf( path.resolve( tree ) );
		const moved = migrateStateRoot( root );
		let left = [];
		try {
			left = fs.readdirSync( root ).filter( name => !STATE_ROLES.includes( name ) );
		} catch {
			// No .state yet.
		}
		console.log( `${root}: moved ${moved.length} (${moved.join( ", " ) || "none"})` );
		if ( left.length ) console.log( `  still at the top: ${left.join( ", " )}` );
	}
	return 0;
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) {
	process.exitCode = main( process.argv.slice( 2 ) );
}
