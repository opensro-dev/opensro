/*
===========================================================================

check_game_reads.mjs - game files are read through the game tree

Game files reach the build through the game tree (scripts/lib/
gameTree.mjs, scripts/core/game_tree.py): each overlay folder in order,
then the pk2 archive itself, read in place. A read through the tree is
recorded under the entry's canonical name (scripts/build/graph/
reads.mjs, GAME_READ), so a step is reused while every entry it read
holds and reruns when an overlay changes one (#5292, pinned by
scripts/test/pipeline/gameReads.test.mjs).

A path join on a game root (gameRoot, vsroRoot, nativeRoot or
extractedRoot, and the Python game_root / vsro_root / native_root /
extracted_root) reads game files by path instead. Nothing records that
read under its entry name, so the step's key can miss a change - the
silent staleness the #5204 lanes removed one reader at a time (#5299).
This gate refuses a new join in JS or Python.

The roots' owners are exempt: scripts/build/world/paths.mjs defines
the roots, the two game trees read through them, and this gate names
them. The files that joined when the gate arrived are listed in
scripts/checks/game-reads-baseline.txt, which may only shrink: move a
file to the tree, then run --update to drop its line.

Known limits, stated plainly: a join through an alias (const root =
gameRoot, then path.join( root, ... )) is not seen here; the runtime
read recorders are the net for those. archiveRoot is not scanned: in
this tree it names the generated-artifact archive and test scratch,
not a game root.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shrinkLedger } from "./ledgerRatchet.mjs";
import { sourceOrGone } from "./trackedSource.mjs";

const REPO_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../.." );
const BASELINE_PATH = path.join( REPO_ROOT, "scripts", "checks", "game-reads-baseline.txt" );
const BASELINE_HEADER = [
	"# Files that join a game root by path, not through the game tree",
	"# (scripts/lib/gameTree.mjs, scripts/core/game_tree.py).",
	"# This ledger may only shrink: move a file to the tree, then run",
	"# pnpm task check:game-reads -- --update (#5299)."
];
// A join whose first path segment hangs off a game root, JS spelling.
const JS_JOIN = /\b(?:path\.)?(?:join|resolve)\(\s*(?:gameRoot|vsroRoot|nativeRoot|extractedRoot)\b/;
// The same join, Python spellings: Path(root) / ..., root / ...,
// os.path.join(root, ...) and root.joinpath(...).
const PY_JOIN =
	/Path\(\s*(?:game_root|vsro_root|native_root|extracted_root)\s*\)\s*\/|\b(?:game_root|vsro_root|native_root|extracted_root)(?:\s*\/|\.joinpath\()|os\.path\.join\(\s*(?:game_root|vsro_root|native_root|extracted_root)\b/;
const SOURCE = /\.(?:mjs|cjs|js|ts|tsx|py)$/;
// The roots' owners, and this gate: they define the roots or read
// through them, so naming a join there is the mechanism, not a bypass.
const OWNERS = [
	/^scripts\/build\/world\/paths\.mjs$/,
	/^scripts\/lib\/gameTree\.mjs$/,
	/^scripts\/core\/game_tree\.py$/,
	/^scripts\/checks\/check_game_reads\.mjs$/
];

/*
================
isOwner

Whether a file owns a game root or the game tree, so its own joins are
the mechanism the rest of the tree reads through.
================
*/
export function isOwner( file ) {
	return OWNERS.some( pattern => pattern.test( file ) );
}

/*
================
jsCodeLines

The lines of one JS or TS file that are code: full-line comments are
prose.
================
*/
function jsCodeLines( text ) {
	return text.split( "\n" ).filter( line => !/^\s*(?:\/\/|\/\*|\*)/.test( line ) );
}

/*
================
pyCodeLines

The lines of one Python file that are code: comment lines and the body
of every triple-quoted string (the file banner, function docstrings)
are prose. The same extractor check_variant_writes.mjs keeps.
================
*/
function pyCodeLines( text ) {
	const lines = [];
	let quote = null;
	text.split( "\n" ).forEach( line => {
		const trimmed = line.trim();
		if ( quote ) {
			if ( trimmed.includes( quote ) ) quote = null;
			return;
		}
		if ( trimmed.startsWith( "#" ) ) return;
		const opening = trimmed.match( /^(?:[rbuf]{0,2})("""|''')/i );
		if ( opening ) {
			const rest = trimmed.slice( opening[0].length );
			if ( !rest.includes( opening[1] ) ) quote = opening[1];
			return;
		}
		lines.push( line.replace( /\s+#.*$/, "" ) );
	} );
	return lines;
}

/*
================
joinsGameRoot

Whether source text joins a path on a game root. The file's extension
picks the spelling: Python files are read as Python, the rest as JS.
Mentions of a root (handing it to the game tree, comparing against it)
are not joins and pass.
================
*/
export function joinsGameRoot( text, file = "" ) {
	if ( file.endsWith( ".py" ) ) return pyCodeLines( text ).some( line => PY_JOIN.test( line ) );
	return jsCodeLines( text ).some( line => JS_JOIN.test( line ) );
}

/*
================
joiningFiles

The files among `files` whose text joins a game root. A file gone from the
working tree (ENOENT) is skipped: it cannot hide a join. Any other read
fault is an error, never a clean pass.
================
*/
export function joiningFiles( files, read = file => readFileSync( path.join( REPO_ROOT, file ), "utf8" ) ) {
	const found = [];
	for ( const file of files ) {
		const text = sourceOrGone( read, file );
		if ( text !== undefined && joinsGameRoot( text, file ) ) found.push( file );
	}
	return found.sort();
}

/*
================
directJoiners

The tracked files outside the owners that join a game root.
================
*/
function directJoiners() {
	const files = execFileSync( "git", [ "ls-files", "-z", "--", "apps", "scripts", "tools" ], {
		cwd: REPO_ROOT,
		encoding: "utf8"
	} ).split( "\0" ).filter( file => file && SOURCE.test( file ) && !isOwner( file ) );
	return joiningFiles( files );
}

/*
================
readBaseline
================
*/
function readBaseline() {
	try {
		return readFileSync( BASELINE_PATH, "utf8" ).split( "\n" ).map( line => line.trim() ).filter( line =>
			line && !line.startsWith( "#" )
		);
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return [];
		throw error;
	}
}

/*
================
main
================
*/
export function main( argv ) {
	const joiners = directJoiners();
	const baseline = readBaseline();
	if ( argv.includes( "--update" ) ) {
		const kept = shrinkLedger( baseline, joiners );
		writeFileSync( BASELINE_PATH, [ ...BASELINE_HEADER, ...kept ].join( "\n" ) + "\n" );
		console.log( `game-reads: ledger holds ${kept.length} file(s)` );
		return 0;
	}
	const listed = new Set( baseline );
	const added = joiners.filter( file => !listed.has( file ) );
	const present = new Set( joiners );
	const stale = baseline.filter( file => !present.has( file ) );
	if ( added.length ) {
		console.error( "game-reads: these join a game root by path; read through the game tree" );
		console.error( "(scripts/lib/gameTree.mjs buildGameTree().read, scripts/core/game_tree.py)," );
		console.error( "which records the read under its entry name so the step's key holds (#5299):" );
		for ( const file of added ) console.error( "  " + file );
	}
	if ( stale.length ) {
		console.error( "game-reads: these ledger lines no longer join a game root; run --update to drop them:" );
		for ( const file of stale ) console.error( "  " + file );
	}
	if ( added.length || stale.length ) return 1;
	console.log( `game-reads: ${joiners.length} ledger file(s) left to move to the tree; nothing new` );
	return 0;
}
