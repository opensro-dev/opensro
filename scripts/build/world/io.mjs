/*
===========================================================================

io.mjs - the world builders' file reads and writes

How a builder opens a file the game data names (resolveOnDiskPath and
its synchronous twin: the disk's spelling of an authored path, walked
from a trusted root), reads that a tracked step must answer for
(notedExists, notedReadFile), and the JSON and public-tree writes.

===========================================================================
*/
import { readFile, readdir, rm } from "node:fs/promises";
import { readdirSync } from "node:fs";
import path from "node:path";
import { noteRead } from "../graph/reads.mjs";
import { foldAssetCase } from "../shared/assetPaths.mjs";
import { GZIP_SUFFIX, publishedGzipJson } from "../shared/compressionUtils.mjs";
import { pathExists } from "../../lib/fsUtils.mjs";
import { writeJsonIfChanged } from "../shared/jsonOut.mjs";
import { claimPublicFile } from "../shared/publicationLedger.mjs";
import { writeIntoPublicTree } from "../shared/publicWrite.mjs";
import { GENERATED_ROOT } from "../../lib/generatedRoot.mjs";
import { EXTRACTED_LAYOUT, GAME_ARCHIVES } from "../../lib/gameTree.mjs";
import { extractedRoot, gameRoot, MUSIC_FOLDER, publicRoot, rebuildRoot } from "./paths.mjs";
import { isGzipPrimaryJson } from "./constants.mjs";
import { publicPathToFile } from "../shared/assetPaths.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";

/**
 * Write minified JSON, skipping the write when the target already holds identical bytes.
 * Minified is the file's final form anyway (optimizePublicJsonAssets rewrites pretty JSON
 * in place), and the unchanged-skip keeps mtimes stable so the minify/sidecar/pack caches
 * hold across rebuilds - re-writing the multi-MB region JSONs every run forced minutes of
 * sidecar recompression for byte-identical content.
 */
export const writeJson = writeJsonIfChanged;

export async function writePublicFile( publicPath, bytes ) {
	const targetPath = path.join( publicRoot, publicPath.replace( /^\/+/, "" ) );
	await publishBytesAtomically( targetPath, bytes, { skipIfUnchanged: false } );
}

export const exists = pathExists;

// ============================================================================

// One directory listing per directory per process, shared as a promise so
// concurrent opens of one tree fill it once.
const directoryIndexes = new Map();

/*
================
directoryIndex

The real entry names of one directory: the names themselves, and each
name under its folded form (foldAssetCase). Null when the directory
cannot be listed at all. A refresh replaces the cached listing: the
build creates directories as it goes, so a listing taken before a
sibling appeared must not answer for it.
================
*/
async function directoryIndex( directory, refresh = false ) {
	const known = refresh ? undefined : directoryIndexes.get( directory );
	if ( known ) return known;
	const index = readdir( directory ).then( listingIndex, () => null );
	directoryIndexes.set( directory, index );
	return index;
}

/*
================
listingIndex

One listing as an index: its names, and every name under its folded form.
A folded form can have several spellings: the extractor writes archive
paths as authored, so one native folder can land as two case-split
siblings on a case-sensitive disk (bagh_field beside Bagh_Field), each
holding part of its files.
================
*/
function listingIndex( listed ) {
	const names = new Set( listed );
	const byFolded = new Map();
	for ( const name of names ) {
		const folded = foldAssetCase( name );
		const spellings = byFolded.get( folded ) ?? [];
		spellings.push( name );
		byFolded.set( folded, spellings );
	}
	return { names, byFolded };
}

/*
================
directoryEntries

One segment's on-disk spellings in a directory index, the exact match
first, then its other folded matches; empty when none matches.
================
*/
function directoryEntries( index, segment ) {
	if ( !index ) {
		return [];
	}
	const folded = index.byFolded.get( foldAssetCase( segment ) ) ?? [];
	return index.names.has( segment ) ? [ segment, ...folded.filter( name => name !== segment ) ] : folded;
}

/*
================
resolveOnDiskPath

The path as the disk spells it. The extracted trees keep the folded
form of the native names, while the game data that names a file keeps
its authored case (`Dungeon\wchina\Dunhwang_Cv.dof` in dungeoninfo.txt,
disk `dungeon/wchina/dunhwang_cv.dof`), so a literal open of a
data-named file only agrees with the disk on a case-insensitive file
system - `assets build full` stopped with ENOENT on Linux (#3962). A
segment that exactly matches a real entry keeps the caller's spelling;
a segment that only differs by ASCII case is replaced with the real
entry (the native client's own pk2 lookup folds the same way); a
segment with no folded match - a genuinely missing file - also keeps
the caller's spelling, so a missing file still fails naming the path
the caller asked for. Build outputs are opened by the exact spelling
they were written with, which resolves to the caller's path unchanged.
================
*/
export async function resolveOnDiskPath( file ) {
	const { directory, segments } = walkStart( file );
	return (await walkSpellings( directory, segments )) ?? file;
}

/*
================
walkSpellings

The on-disk path of segments below directory, or null. Each case-split
sibling is tried in turn (directoryEntries), so a file in either half
of a split folder is found.
================
*/
async function walkSpellings( directory, segments ) {
	if ( segments.length === 0 ) {
		return directory;
	}
	// A miss re-lists the directory once before it is believed: the
	// segment may be a directory or file the build just created under
	// a parent an earlier open already listed.
	let spellings = directoryEntries( await directoryIndex( directory ), segments[0] );
	if ( spellings.length === 0 ) {
		spellings = directoryEntries( await directoryIndex( directory, true ), segments[0] );
	}
	for ( const spelling of spellings ) {
		const found = await walkSpellings( path.join( directory, spelling ), segments.slice( 1 ) );
		if ( found ) return found;
	}
	return null;
}

// The roots a resolved path's walk starts from: their spelling is the
// configuration's, never a data table's, so no segment above them needs
// resolving. Walking from the drive root listed D:\, D:\sro-staging and
// the release staging folder for every data file a test opened, and the
// asset tests that record those listings as inputs reran on every build
// (r204n: 9 files, 22 s) because the release writes beside the variant.
//
// The overlay's own folders are such roots too (extracted, its
// <Archive>_extracted folders, gameTree.mjs EXTRACTED_LAYOUT, and the
// music). Starting at the game root listed the game root
// and extracted/ for every data file a lane opened, and the lane memo
// recorded both listings as the lane's inputs. The game root is where
// the outdoor lock database lives: while any lane holds that lock
// SQLite keeps a -journal file beside it, so the listing a lane
// recorded depended on whether another lane held the lock at that
// instant, and the npc lane ran again on a build that had changed
// nothing (2026-12-02, "read list:<game root> changed"). extracted/
// holds the content imports' markers, which come and go with their
// switches (#5087).
const TRUSTED_ROOTS = walkRoots( [
	gameRoot,
	extractedRoot,
	...[ ...GAME_ARCHIVES.map( EXTRACTED_LAYOUT ), MUSIC_FOLDER ].map( folder => path.join( extractedRoot, folder ) ),
	GENERATED_ROOT,
	rebuildRoot
] );

/*
================
walkRoots

Trusted roots as walkStart takes them: absolute, longest first, so the
deepest root holding a file is its base.
================
*/
export function walkRoots( roots ) {
	return roots.map( root => path.resolve( root ) ).sort( ( a, b ) => b.length - a.length );
}

/*
================
walkStart

Where resolving a path starts: the deepest trusted root that holds it
and the segments below that root, or the file system root and every
segment for a path outside them all.
================
*/
export function walkStart( file, roots = TRUSTED_ROOTS ) {
	for ( const root of roots ) {
		const relative = path.relative( root, file );
		if ( relative !== "" && !relative.startsWith( ".." ) && !path.isAbsolute( relative ) ) {
			return { directory: root, segments: relative.split( /[\\/]+/ ).filter( Boolean ) };
		}
	}
	const parsed = path.parse( file );
	return {
		directory: parsed.root,
		segments: file.slice( parsed.root.length ).split( /[\\/]+/ ).filter( Boolean )
	};
}

// One directory listing per directory per process for the synchronous
// resolver, with the same refresh-on-miss rule as the async cache: the
// build creates directories as it goes, so a listing taken before a
// sibling appeared must not answer for it.
const syncDirectoryIndexes = new Map();

/*
================
directoryIndexSync

The synchronous twin of directoryIndex, over an injectable listing so
a test can serve a case-sensitive directory on a platform whose own
file system folds case. The listing is cached per directory; a null
index (the directory cannot be listed) is cached too.
================
*/
function directoryIndexSync( directory, listDirectory, refresh = false ) {
	if ( !refresh && syncDirectoryIndexes.has( directory ) ) {
		return syncDirectoryIndexes.get( directory );
	}
	let index = null;
	try {
		index = listingIndex( listDirectory( directory ) );
	} catch {
		index = null;
	}
	syncDirectoryIndexes.set( directory, index );
	return index;
}

/*
================
resolveOnDiskPathSync

resolveOnDiskPath for the readers that cannot await (the character
and effect readers open synchronously): the same rule - an exact
segment keeps the caller's spelling, a case-only difference takes the
real entry, a genuinely missing segment keeps the caller's spelling so
the failure names the path that was asked for. One rule in two
runtimes, so a build can never disagree with itself about the
spelling of a file (#4468).
================
*/
export function resolveOnDiskPathSync( file, listDirectory = readdirSync, roots = TRUSTED_ROOTS ) {
	const { directory, segments } = walkStart( file, roots );
	return walkSpellingsSync( directory, segments, listDirectory ) ?? file;
}

/*
================
walkSpellingsSync

walkSpellings for resolveOnDiskPathSync.
================
*/
function walkSpellingsSync( directory, segments, listDirectory ) {
	if ( segments.length === 0 ) {
		return directory;
	}
	let spellings = directoryEntries( directoryIndexSync( directory, listDirectory ), segments[0] );
	if ( spellings.length === 0 ) {
		spellings = directoryEntries( directoryIndexSync( directory, listDirectory, true ), segments[0] );
	}
	for ( const spelling of spellings ) {
		const found = walkSpellingsSync( path.join( directory, spelling ), segments.slice( 1 ), listDirectory );
		if ( found ) return found;
	}
	return null;
}

/*
================
notedExists

pathExists that tells a tracked step (graph/reads.mjs) it probed the
file: a step that chose a source because another was missing depends on
that absence. Outside a tracked step it is pathExists. The probe runs
against the on-disk spelling (resolveOnDiskPath), so a data-named
source is found on a case-sensitive file system too; the read is
recorded under the path that was actually probed.
================
*/
export async function notedExists( file ) {
	const resolved = await resolveOnDiskPath( file );
	noteRead( resolved );
	return pathExists( resolved );
}

/*
================
notedReadFile

readFile that tells a tracked step it read the file, against the
on-disk spelling (resolveOnDiskPath); the read is recorded under the
path that was actually read.
================
*/
export async function notedReadFile( file, ...rest ) {
	const resolved = await resolveOnDiskPath( file );
	noteRead( resolved );
	return readFile( resolved, ...rest );
}

const NEWLINE_BYTE = 0x0a;

/*
================
publishedJson

The bytes the JSON pass leaves on disk for one of the world builder's records
(jsonAssetCompression.mjs minifyJsonBytes): JSON.stringify output loses only
its trailing newline. Writing that form directly stops every rebuild from
rewriting 16k files the pass then rewrites and regzips again.

The names and descriptors still hash the newline form, as they always have
(a mesh file's sha256 is not its name's); renaming every mesh would be a
data release of its own.
================
*/
export function publishedJson( bytes ) {
	return bytes.at( -1 ) === NEWLINE_BYTE ? bytes.subarray( 0, -1 ) : bytes;
}

/*
================
publishedFile

The file a public path is published as. JSON under a gzip-primary root
(constants.mjs) exists only as its .json.gz; everything else is the file
the path names. Every builder-side reader of a published world file goes
through this, so none has to know which folders dropped the raw form.
================
*/
export function publishedFile( publicPath, root = publicRoot ) {
	const file = publicPathToFile( publicPath, root );
	return isGzipPrimaryJson( publicPath ) ? file + GZIP_SUFFIX : file;
}

/*
================
writeGzipPrimaryJson

Publishes one gzip-only JSON document (isGzipPrimaryJson) at its .json.gz,
from the raw .json path a writer would have used. The bytes are the ones
the sidecar pass made from the raw file (publishedGzipJson of the compact
JSON), so no pack member changes.
================
*/
export async function writeGzipPrimaryJson( rawPath, value ) {
	return writeGzipPrimaryBytes( rawPath, publishedGzipJson( Buffer.from( JSON.stringify( value ), "utf8" ) ) );
}

/*
================
writeGzipPrimaryBytes

Publishes already-compressed .json.gz bytes for a raw .json path. A raw
copy left by an earlier build is removed; unchanged bytes are left alone
so their mtime and pack hash stay. The write goes through the public tree
writer (temp file and rename). Returns the .gz path.
================
*/
export async function writeGzipPrimaryBytes( rawPath, published ) {
	const gzipPath = rawPath + GZIP_SUFFIX;
	await retireRawJson( gzipPath );
	let current = null;
	try {
		current = await readFile( gzipPath );
	} catch {
		// No earlier copy: write it.
	}
	if ( current && current.equals( published ) ) claimPublicFile( gzipPath, published );
	else await writeIntoPublicTree( gzipPath, published );
	return gzipPath;
}

/*
================
retireRawJson

Remove the raw .json beside a .json.gz its builder now publishes alone.
The ledger counts a base as claimed when its .gz is, so no sweep would
ever retire the raw copy; the builder that owns the path does.
================
*/
export async function retireRawJson( gzipPath ) {
	await rm( gzipPath.slice( 0, -GZIP_SUFFIX.length ), { force: true } );
}

/*
================
writeCompactJson
================
*/
export async function writeCompactJson( outputPath, value ) {
	const text = `${JSON.stringify( value )}\n`;
	// An unchanged bundle keeps its mtime: a rebuild of all 2123 regions
	// otherwise sent every one back through the JSON gzip pass.
	await writeIntoPublicTree( outputPath, publishedJson( Buffer.from( text, "utf8" ) ) );
	return text;
}
