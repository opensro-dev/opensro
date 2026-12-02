/*
===========================================================================

check_build_footprint.mjs - what the build keeps beside the packs may not grow

Players download the packs and nothing else: 3.82 GB of content stored as
1.98 GB of gzip members (check_served_size.mjs holds that number). The build
side had no such gate, so it grew to about 11 GB of loose copies, raw JSON
twins and encoder caches beside the 2 GB it ships (#5005). The release
profile that used to drop the loose duplicates was retired with its zstd
copies in e4c11c187 (#408), and nothing noticed the second job was gone.

Two numbers, each held by scripts/checks/build-footprint-ledger.json:

  keptPerServed   the bytes the generated tree and its build state hold
                  besides the served packs, per served pack byte. A ratio,
                  so new game content (which grows both sides) passes and
                  a new copy or cache does not.
  duplicateBytes  the extra copies among byte-identical files of the
                  generated tree that are not hard links of one file.

Both may only fall. `--update` lowers the ledger after a change that made the
build smaller; it refuses to raise it. A rise is a hand edit of the ledger
with its reason, which a reviewer sees.

A file is counted once however many hard links name it, so a loose tree of
links into a content store costs nothing, as it should.

===========================================================================
*/
import { createHash } from "node:crypto";
import { lstat, open, opendir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { servedSize } from "../build/shared/servedSize.mjs";
import { BUILD_STATE_ROOT, clientPublicPath, GENERATED_ROOT } from "../lib/generatedRoot.mjs";

const LEDGER_PATH = fileURLToPath( new URL( "./build-footprint-ledger.json", import.meta.url ) );
const LEDGER_FORMAT = "sro-build-footprint";
// Room for the measurement's own noise (a log line, a stamp) before a rise counts.
const TOLERANCE = 1.02;
// Smaller duplicates are stamps and empty fixtures; they do not move the total.
const DUPLICATE_MIN_BYTES = 64 * 1024;
const SAMPLE_BYTES = 64 * 1024;
const REPORT_DEPTH = 3;
const REPORT_ROWS = 12;
const MB = 1024 * 1024;

/*
================
walkFiles

Every regular file under root, each inode once: { path, size, key }.
================
*/
export async function walkFiles( root, seen = new Set() ) {
	const files = [];
	const pending = [ root ];
	while ( pending.length ) {
		const folder = pending.pop();
		let handle;
		try {
			handle = await opendir( folder );
		} catch ( error ) {
			if ( error.code === "ENOENT" ) continue;
			throw error;
		}
		for await ( const entry of handle ) {
			const full = path.join( folder, entry.name );
			if ( entry.isDirectory() ) pending.push( full );
			else if ( entry.isFile() ) {
				const stats = await lstat( full, { bigint: true } );
				const key = `${stats.dev}:${stats.ino}`;
				if ( stats.nlink > 1n ) {
					if ( seen.has( key ) ) continue;
					seen.add( key );
				}
				files.push( { path: full, size: Number( stats.size ), key } );
			}
		}
	}
	return files;
}

/*
================
digest

sha256 of a file, or of its head and tail when sample is set.
================
*/
async function digest( file, sample ) {
	const hash = createHash( "sha256" );
	if ( !sample || file.size <= 2 * SAMPLE_BYTES ) {
		hash.update( await readFile( file.path ) );
		return hash.digest( "hex" );
	}
	const handle = await open( file.path, "r" );
	try {
		const buffer = Buffer.alloc( SAMPLE_BYTES );
		await handle.read( buffer, 0, SAMPLE_BYTES, 0 );
		hash.update( buffer );
		await handle.read( buffer, 0, SAMPLE_BYTES, file.size - SAMPLE_BYTES );
		hash.update( buffer );
	} finally {
		await handle.close();
	}
	return hash.digest( "hex" );
}

/*
================
groupBy
================
*/
async function groupBy( files, keyOf ) {
	const groups = new Map();
	for ( const file of files ) {
		const key = await keyOf( file );
		if ( !groups.has( key ) ) groups.set( key, [] );
		groups.get( key ).push( file );
	}
	return [ ...groups.values() ].filter( group => group.length > 1 );
}

/*
================
findDuplicates

Groups of byte-identical files (distinct inodes): same size, then same head
and tail, then same full sha256.
================
*/
export async function findDuplicates( files, minBytes = DUPLICATE_MIN_BYTES ) {
	const bySize = await groupBy( files.filter( file => file.size >= minBytes ), file => file.size );
	const groups = [];
	for ( const sized of bySize ) {
		for ( const sampled of await groupBy( sized, file => digest( file, true ) ) ) {
			groups.push( ...await groupBy( sampled, file => digest( file, false ) ) );
		}
	}
	return groups;
}

/*
================
folderOf

The folder a report names for a file: its first depth parts below root.
================
*/
function folderOf( root, file, depth = REPORT_DEPTH ) {
	const parts = path.relative( root, file.path ).split( path.sep );
	return path.join( path.basename( root ), ...parts.slice( 0, Math.min( depth, parts.length - 1 ) ) );
}

/*
================
measureFootprint

The two ledger numbers and what a report needs to name their owners.
================
*/
export async function measureFootprint( { generatedRoot, stateRoot, manifest } ) {
	const served = servedSize( manifest ).total;
	const seen = new Set();
	const generated = await walkFiles( generatedRoot, seen );
	const state = await walkFiles( stateRoot, seen );
	const packsRoot = path.join( generatedRoot, "client-public", "assets", "packs" ) + path.sep;
	const servedPaths = new Set();
	for ( const group of manifest.groups ) {
		for ( const pack of group.packs ?? [] ) {
			servedPaths.add( path.join( generatedRoot, "client-public", ...pack.path.split( "/" ).filter( Boolean ) ) );
		}
	}
	const folders = new Map();
	let kept = 0;
	for ( const [root, files] of [ [ generatedRoot, generated ], [ stateRoot, state ] ] ) {
		for ( const file of files ) {
			if ( servedPaths.has( file.path ) ) continue;
			kept += file.size;
			const folder = file.path.startsWith( packsRoot ) ? folderOf( root, file, 4 ) : folderOf( root, file );
			folders.set( folder, (folders.get( folder ) ?? 0) + file.size );
		}
	}
	const groups = await findDuplicates( generated );
	const pairs = new Map();
	let duplicateBytes = 0;
	for ( const group of groups ) {
		const extra = group[0].size * (group.length - 1);
		duplicateBytes += extra;
		const owners = [ ...new Set( group.map( file => folderOf( generatedRoot, file ) ) ) ].sort().join( "  <->  " );
		pairs.set( owners, (pairs.get( owners ) ?? 0) + extra );
	}
	return { served, kept, keptPerServed: served > 0 ? kept / served : 0, duplicateBytes, folders, pairs };
}

/*
================
readLedger
================
*/
async function readLedger() {
	try {
		const ledger = JSON.parse( await readFile( LEDGER_PATH, "utf8" ) );
		return ledger.format === LEDGER_FORMAT ? ledger : null;
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return null;
		throw error;
	}
}

/*
================
verdict

The lines that fail measured against ledger (empty when it holds).
================
*/
export function verdict( measured, ledger ) {
	const failures = [];
	if ( measured.keptPerServed > ledger.keptPerServed * TOLERANCE ) {
		failures.push(
			`kept beside the packs: ${measured.keptPerServed.toFixed( 3 )} bytes per served byte, ledger ${
				ledger.keptPerServed.toFixed( 3 )
			}`
		);
	}
	if ( measured.duplicateBytes > ledger.duplicateBytes * TOLERANCE ) {
		failures.push(
			`duplicate copies: ${(measured.duplicateBytes / MB).toFixed( 0 )} MB, ledger ${
				(ledger.duplicateBytes / MB).toFixed( 0 )
			} MB`
		);
	}
	return failures;
}

/*
================
printReport
================
*/
function printReport( measured ) {
	console.log(
		`footprint: served ${(measured.served / MB).toFixed( 0 )} MB; kept beside it ${
			(measured.kept / MB).toFixed( 0 )
		} MB (${measured.keptPerServed.toFixed( 3 )} per served byte); duplicate copies ${
			(measured.duplicateBytes / MB).toFixed( 0 )
		} MB`
	);
	console.log( "  largest folders kept:" );
	for ( const [folder, bytes] of [ ...measured.folders ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, REPORT_ROWS ) ) {
		console.log( `    ${(bytes / MB).toFixed( 0 ).padStart( 7 )} MB  ${folder}` );
	}
	if ( measured.pairs.size ) console.log( "  duplicate copies by owner:" );
	for ( const [owners, bytes] of [ ...measured.pairs ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, REPORT_ROWS ) ) {
		console.log( `    ${(bytes / MB).toFixed( 0 ).padStart( 7 )} MB  ${owners}` );
	}
}

/*
================
main
================
*/
async function main( argv ) {
	const update = argv.includes( "--update" );
	const manifest = JSON.parse( await readFile( clientPublicPath( "assets", "packs", "manifest.json" ), "utf8" ) );
	const measured = await measureFootprint( { generatedRoot: GENERATED_ROOT, stateRoot: BUILD_STATE_ROOT, manifest } );
	printReport( measured );
	const ledger = await readLedger();
	const numbers = {
		keptPerServed: Number( measured.keptPerServed.toFixed( 4 ) ),
		duplicateBytes: measured.duplicateBytes
	};
	if ( update ) {
		// Each number keeps the lower of the two: --update never raises the ledger.
		const next = {
			format: LEDGER_FORMAT,
			keptPerServed: Math.min( numbers.keptPerServed, ledger?.keptPerServed ?? Infinity ),
			duplicateBytes: Math.min( numbers.duplicateBytes, ledger?.duplicateBytes ?? Infinity ),
			measured: new Date().toISOString().slice( 0, 10 ),
			note: ledger?.note ?? "May only fall. Raise it by hand, with the reason, in the PR that needs it."
		};
		await writeFile( LEDGER_PATH, JSON.stringify( next, null, "\t" ) + "\n" );
		console.log(
			`footprint: ledger now ${next.keptPerServed} per served byte, ${next.duplicateBytes} duplicate bytes`
		);
		if ( ledger && verdict( measured, ledger ).length ) {
			console.error(
				"footprint: the build grew; --update keeps the lower ledger. A rise is a hand edit with its reason."
			);
			return 1;
		}
		return 0;
	}
	if ( !ledger ) {
		console.error( `footprint: no ledger at ${LEDGER_PATH}; record one with --update` );
		return 1;
	}
	const failures = verdict( measured, ledger );
	if ( failures.length ) {
		console.error( "footprint: the build keeps more than the ledger allows (#5005):" );
		for ( const failure of failures ) console.error( "  " + failure );
		console.error(
			"Store a new output once (a hard link, not a copy); give a new cache a cap. The folders above name the owner."
		);
		return 1;
	}
	console.log( "footprint: within the ledger" );
	return 0;
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) {
	process.exitCode = await main( process.argv.slice( 2 ) );
}
