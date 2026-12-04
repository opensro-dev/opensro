/*
===========================================================================

textDataIo.mjs - the native textdata framing, read from disk or the game

The server tables under the client's textdata folder are UTF-16LE with a
BOM, one row a line, tab-separated, // comments. The game-path readers
read them through the build's game tree (lib/gameTree.mjs), so a step is
keyed by the entries it read; the path readers remain for the lanes not
yet moved (#5204 lanes C-G) and go with the last of them.

===========================================================================
*/
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	utimesSync,
	writeFileSync
} from "node:fs";
import path from "node:path";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { removeIdleEntries } from "./cacheRetention.mjs";
import { placeObjectSync } from "./fileLink.mjs";
import { readdir, rm, stat } from "node:fs/promises";

import { buildGameTree, canonicalGamePath, TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";

const BYTE_ORDER_MARK = /^\ufeff/;
// A localized record ends at CR (797240 framing; readLocalizedTextDataRowsSync).
const LOCALIZED_RECORD_END = /\r\n?/;
const GAME_SEPARATOR = "/";
// The client's retail textdata folder, and its laid copy for the Go tools
// (state-layout.json retail-textdata; clientdata.go textdataCacheEntry).
const TEXTDATA_CACHE_ENTRY = "retail-textdata";
const TEXTDATA_KEY_CHARS = 16;
const STAGING_SUFFIX = ".laying-";
// A laid textdata is about 97 MB and a new one is laid each time the
// textdata changes (four in two days of releases, 2026-12-04), so it keeps
// a day, not the shared caches' two weeks: a build marks the one it uses,
// and one no build used for a day is gone by the next build's cache prune.
export const TEXTDATA_MAX_IDLE_MS = 24 * 60 * 60 * 1000;
// A laid folder, or a laying a killed build left: <key>[.laying-<pid>].
// The Go test helper's own layings (clientdata.go: <size>-<mtime>) are not.
const TEXTDATA_ENTRY_NAME = new RegExp( `^[0-9a-f]{${TEXTDATA_KEY_CHARS}}(\\${STAGING_SUFFIX}\\d+)?$` );
// Every laid file's bytes, once, by sha256 (layTextdata): a laid folder
// holds hard links into it, so a new laying writes only the files that
// changed. Sharded by the first TEXTDATA_SHARD_CHARS of the digest.
const TEXTDATA_OBJECTS = "objects";
const TEXTDATA_SHARD_CHARS = 2;
// An object no laid folder links any more has this one link left (its own).
const LINKS_OF_AN_UNUSED_OBJECT = 1;
let laidTextdataDir = null;

/**
 * Iterate decoded textdata framing without imposing a cell policy. Whole-line
 * comments and blank rows are optional; callers choose whether yielded rows
 * retain authored whitespace for position-sensitive tab formats.
 */
export function* iterateTextDataLines(
	rawText,
	{ trim = false, skipBlank = true, skipComments = true } = {}
) {
	for ( const rawLine of String( rawText ).split( /\r?\n/ ) ) {
		const framed = rawLine.trim();
		if ( skipBlank && !framed ) continue;
		if ( skipComments && framed.startsWith( "//" ) ) continue;
		yield trim ? framed : rawLine;
	}
}

export function stripFullLineComment( rawLine ) {
	return rawLine.trim().startsWith( "//" ) ? "" : rawLine;
}

/**
 * Read the native UTF-16LE textdata framing used by the synchronous data
 * builders. Content columns remain byte-for-byte equivalent after decoding:
 * only the BOM, blank rows, and whole-line comments are removed.
 */
export function readTextDataLinesSync( sourcePath ) {
	const text = readFileSync( sourcePath, "utf16le" ).replace( /^\ufeff/, "" );
	return [ ...iterateTextDataLines( text ) ];
}

/** Split a column-indexed textdata row without trimming or collapsing empty cells. */
export function splitTextDataRow( line ) {
	return line.split( "\t" );
}

/** Read framed textdata lines and split each into position-stable raw cells. */
export function readTextDataRowsSync( sourcePath ) {
	return readTextDataLinesSync( sourcePath ).map( splitTextDataRow );
}

/** 797240 localized-text framing: CR ends records; bare LF belongs to a
 * language cell. Splitting on every LF truncates multiline quest articles. */
export function readLocalizedTextDataRowsSync( sourcePath ) {
	const text = readFileSync( sourcePath, "utf16le" ).replace( /^\ufeff/, "" );
	return text.split( /\r\n?/ ).filter( line => line.trim() && !line.trimStart().startsWith( "//" ) ).map(
		splitTextDataRow
	);
}

/** Preserve the directory's native order; several table folds are last-row-wins. */
export function listTextDataShardNamesSync( textDataDirectory, fileNamePattern ) {
	return readdirSync( textDataDirectory ).filter( ( fileName ) => matches( fileNamePattern, fileName ) );
}

/** Async sibling for resource builders that use the BOM/codepage-aware readText helper. */
export async function listTextDataShardNames( textDataDirectory, fileNamePattern ) {
	return (await readdir( textDataDirectory )).filter( ( fileName ) => matches( fileNamePattern, fileName ) );
}

function matches( pattern, value ) {
	pattern.lastIndex = 0;
	return pattern.test( value );
}

// ============================================================================
// Game-path readers
// ============================================================================

/*
================
decodeTextData
================
*/
function decodeTextData( bytes ) {
	return bytes.toString( "utf16le" ).replace( BYTE_ORDER_MARK, "" );
}

/*
================
readGameTextDataLines

readTextDataLinesSync for a game path ("Media/server_dep/.../x.txt").
================
*/
export function readGameTextDataLines( gamePath ) {
	return [ ...iterateTextDataLines( decodeTextData( buildGameTree().read( gamePath ) ) ) ];
}

/*
================
readGameTextDataRows
================
*/
export function readGameTextDataRows( gamePath ) {
	return readGameTextDataLines( gamePath ).map( splitTextDataRow );
}

/*
================
readGameLocalizedTextDataRows

readLocalizedTextDataRowsSync for a game path: CR ends a record, a bare
LF belongs to a language cell.
================
*/
export function readGameLocalizedTextDataRows( gamePath ) {
	const text = decodeTextData( buildGameTree().read( gamePath ) );
	return text.split( LOCALIZED_RECORD_END ).filter( line => line.trim() && !line.trimStart().startsWith( "//" ) ).map(
		splitTextDataRow
	);
}

/*
================
gameTextDataExists
================
*/
export function gameTextDataExists( gamePath ) {
	return buildGameTree().exists( gamePath );
}

/*
================
listGameTextDataShards

The names of folder's own files (a game folder, not its subfolders) that
match pattern, in folded-name order: the order the client's textdata
folders list in today (98 native, 179 variant files, 12-03), which the
last-row-wins table folds keep.
================
*/
export function listGameTextDataShards( folder, pattern ) {
	const depth = canonicalGamePath( folder, { folder: true } ).split( GAME_SEPARATOR ).length + 1;
	return buildGameTree().files( folder ).map( gamePath => gamePath.split( GAME_SEPARATOR ) ).filter( parts =>
		parts.length === depth
	).map( parts => parts[parts.length - 1] ).filter( name => matches( pattern, name ) );
}

/*
================
retailTextdataDir

The build tree's retail textdata as a folder on disk, for the Go tools
that take -textdata-dir (clientdata.RetailTextdataDir is the test twin).
It is laid once per content (the sha256 over every file's name and
bytes, overlay included) in the build state's retail-textdata cache:
a staging folder renamed into place, so a reader never sees half of
one. A concurrent laying that loses the rename leaves the same bytes.
================
*/
export function retailTextdataDir() {
	if ( laidTextdataDir ) return laidTextdataDir;
	const tree = buildGameTree();
	const files = tree.files( TEXTDATA_FOLDER ).filter( gamePath =>
		!gamePath.slice( TEXTDATA_FOLDER.length + 1 ).includes( GAME_SEPARATOR )
	);
	const hash = createHash( "sha256" );
	for ( const gamePath of files ) hash.update( gamePath ).update( tree.read( gamePath ) );
	const dir = buildStatePath( TEXTDATA_CACHE_ENTRY, hash.digest( "hex" ).slice( 0, TEXTDATA_KEY_CHARS ) );
	if ( existsSync( dir ) ) markUsed( dir );
	else layTextdata( tree, files, dir, buildStatePath( TEXTDATA_CACHE_ENTRY, TEXTDATA_OBJECTS ) );
	laidTextdataDir = dir;
	return dir;
}

/*
================
markUsed

Sets a reused laid folder's mtime to now, so the prune (which goes by
mtime, pruneRetailTextdata) sees it in use. A refused touch only costs a
relay after a day.
================
*/
function markUsed( dir ) {
	const now = new Date();
	try {
		utimesSync( dir, now, now );
	} catch {}
}

/*
================
pruneRetailTextdata

Removes the laid textdata folders (and abandoned layings) no build used
for TEXTDATA_MAX_IDLE_MS, then the stored objects none of the remaining
folders links. Called by the build's cache prune step (resourceBuild.mjs).
Returns the removed folder names.
================
*/
export async function pruneRetailTextdata( { root = buildStatePath( TEXTDATA_CACHE_ENTRY ), now = Date.now() } = {} ) {
	const removed = await removeIdleEntries( root, {
		accept: name => TEXTDATA_ENTRY_NAME.test( name ),
		idleMs: TEXTDATA_MAX_IDLE_MS,
		now
	} );
	await pruneUnlinkedObjects( path.join( root, TEXTDATA_OBJECTS ), now );
	return removed;
}

/*
================
pruneUnlinkedObjects

Removes the stored objects no laid folder links (one link left, the
store's own) that are older than TEXTDATA_MAX_IDLE_MS: a laying in
flight has written an object it has not linked yet, and the age keeps
the prune off it.
================
*/
async function pruneUnlinkedObjects( objects, now ) {
	for ( const shard of await readdir( objects ).catch( () => [] ) ) {
		const shardDir = path.join( objects, shard );
		for ( const name of await readdir( shardDir ).catch( () => [] ) ) {
			const object = path.join( shardDir, name );
			const objectStat = await stat( object ).catch( () => null );
			if ( !objectStat || objectStat.nlink > LINKS_OF_AN_UNUSED_OBJECT ) continue;
			if ( now - objectStat.mtimeMs < TEXTDATA_MAX_IDLE_MS ) continue;
			await rm( object, { force: true } );
		}
	}
}

/*
================
layTextdata

Lays files (game paths under TEXTDATA_FOLDER, read through tree) as dir:
each file's bytes are stored once under objects by their sha256 and
the laid folder holds a hard link to them (a copy where the volume
refuses links). Seven layings of the same 97 MB textdata held 509 MB of
second copies in one staging (#5204, 2026-12-05); now a laying writes
only the files no earlier laying stored. A laid folder is never written
in place, so its links are safe.
================
*/
export function layTextdata( tree, files, dir, objects ) {
	const staging = `${dir}${STAGING_SUFFIX}${process.pid}`;
	mkdirSync( staging, { recursive: true } );
	for ( const gamePath of files ) {
		const target = path.join( staging, gamePath.slice( TEXTDATA_FOLDER.length + 1 ) );
		layStoredFile( objects, tree.read( gamePath ), target );
	}
	try {
		renameSync( staging, dir );
	} catch ( error ) {
		rmSync( staging, { recursive: true, force: true } );
		if ( !existsSync( dir ) ) throw error;
	}
}

/*
================
layStoredFile

target becomes a link to bytes' stored object, the object written first
when the store lacks it. A prune that removed the object between the
check and the link (it was unlinked and old) is answered by storing it
again.
================
*/
function layStoredFile( objects, bytes, target ) {
	const digest = createHash( "sha256" ).update( bytes ).digest( "hex" );
	const object = path.join( objects, digest.slice( 0, TEXTDATA_SHARD_CHARS ), digest );
	storeObject( object, bytes );
	try {
		placeObjectSync( object, target );
	} catch ( error ) {
		if ( error?.code !== "ENOENT" ) throw error;
		storeObject( object, bytes );
		placeObjectSync( object, target );
	}
}

/*
================
storeObject

Writes bytes as object unless it exists, under a temp name renamed into
place, so a reader never links half an object. A concurrent writer that
wins the rename stored the same bytes.
================
*/
function storeObject( object, bytes ) {
	if ( existsSync( object ) ) return;
	mkdirSync( path.dirname( object ), { recursive: true } );
	const temporary = `${object}${STAGING_SUFFIX}${process.pid}`;
	writeFileSync( temporary, bytes );
	try {
		renameSync( temporary, object );
	} catch ( error ) {
		rmSync( temporary, { force: true } );
		if ( !existsSync( object ) ) throw error;
	}
}
