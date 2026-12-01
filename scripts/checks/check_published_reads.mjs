/*
===========================================================================

check_published_reads.mjs - the published tree is read through its reader

Players get every asset from the packs. The build keeps a loose copy of
each pack member beside them (3.9 GB of the hub's 11 GB, #5005), and it
cannot stop while tests and tools read those loose files by path:
readFileSync( path.join( CLIENT_PUBLIC_ROOT, ... ) ) breaks the moment the
loose copy is gone.

scripts/lib/publishedAsset.mjs is the reader: the loose file while there
is one, else the verified pack member, the same bytes the browser gets.
Code that reads the published tree goes through it, so the loose copy can
be dropped without any reader noticing.

This gate refuses a file outside the writers that names the tree's root
(CLIENT_PUBLIC_ROOT, publicAssetsRoot, clientPublicPath) directly. The files
that did so when the gate arrived are listed in
scripts/checks/published-reads-baseline.txt, which may only shrink: move a
file to the reader, then run --update to drop its line. The writers - the
asset build (scripts/build/), the reader itself and the path owners - are
exempt; the build moves to staged outputs in step 2b of #5005.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../.." );
const BASELINE_PATH = path.join( REPO_ROOT, "scripts", "checks", "published-reads-baseline.txt" );
const BASELINE_HEADER = [
	"# Files that read the published tree by path, not through scripts/lib/publishedAsset.mjs.",
	"# This ledger may only shrink: move a file to the reader, then run",
	"# node scripts/checks/check_published_reads.mjs --update (#5005)."
];
const ROOT_NAMES = /\b(?:CLIENT_PUBLIC_ROOT|publicAssetsRoot|clientPublicPath)\b/;
const SOURCE = /\.(?:mjs|cjs|js|ts)$/;
// The tree's writers and path owners, and this gate.
const WRITERS = [
	/^scripts\/build\//,
	/^scripts\/lib\/(?:generatedRoot|publishedAsset)\.mjs$/,
	/^scripts\/refresh_[\w]+\.mjs$/,
	/^scripts\/checks\/check_(?:served_size|precompressed_freshness|asset_pack_integrity|published_reads|build_footprint|generated_root)\.mjs$/
];

/*
================
namesPublishedRoot

Whether source text names the published tree's root outside comments.
================
*/
export function namesPublishedRoot( text ) {
	return text.split( "\n" ).some( line => !/^\s*(?:\/\/|\/\*|\*)/.test( line ) && ROOT_NAMES.test( line ) );
}

/*
================
isWriter
================
*/
export function isWriter( file ) {
	return WRITERS.some( pattern => pattern.test( file ) );
}

/*
================
directReaders

The tracked files outside the writers that name the root directly.
================
*/
function directReaders() {
	const files = execFileSync( "git", [ "ls-files", "-z", "--", "apps", "scripts", "tools" ], {
		cwd: REPO_ROOT,
		encoding: "utf8"
	} ).split( "\0" ).filter( file => file && SOURCE.test( file ) && !isWriter( file ) );
	return files.filter( file => {
		try {
			return namesPublishedRoot( readFileSync( path.join( REPO_ROOT, file ), "utf8" ) );
		} catch {
			return false;
		}
	} ).sort();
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
function main( argv ) {
	const readers = directReaders();
	const baseline = readBaseline();
	if ( argv.includes( "--update" ) ) {
		const listed = new Set( baseline );
		// --update only drops lines; a new reader is never added here.
		const kept = readers.filter( file => listed.has( file ) || baseline.length === 0 );
		writeFileSync( BASELINE_PATH, [ ...BASELINE_HEADER, ...kept ].join( "\n" ) + "\n" );
		console.log( `published-reads: ledger holds ${kept.length} file(s)` );
		return 0;
	}
	const listed = new Set( baseline );
	const added = readers.filter( file => !listed.has( file ) );
	const present = new Set( readers );
	const stale = baseline.filter( file => !present.has( file ) );
	if ( added.length ) {
		console.error( "published-reads: these read the published tree by path; use scripts/lib/publishedAsset.mjs" );
		console.error( "(readPublishedAssetBytesSync / TextSync / JsonSync, publishedAssetExistsSync," );
		console.error( "listPublishedAssetPathsSync), which keeps working once the loose copy is gone (#5005):" );
		for ( const file of added ) console.error( "  " + file );
	}
	if ( stale.length ) {
		console.error( "published-reads: these ledger lines no longer read by path; run --update to drop them:" );
		for ( const file of stale ) console.error( "  " + file );
	}
	if ( added.length || stale.length ) return 1;
	console.log( `published-reads: ${readers.length} ledger file(s) left to move to the reader; nothing new` );
	return 0;
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) {
	process.exitCode = main( process.argv.slice( 2 ) );
}
