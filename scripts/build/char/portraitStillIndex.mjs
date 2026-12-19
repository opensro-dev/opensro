/*
===========================================================================

portraitStillIndex.mjs - which published still a portrait cache key names

A monster portrait is drawn once per description (buildMonsterPortraitAssets.mjs
portraitStillKey), and published
under the SHA-256 of its PNG bytes. Until 2026-12-03 the cache kept the
drawn bytes too, a second copy of every still, keyed by who asked: a
fingerprint move wrote all 4,235 stills again under new names, each
generation stayed 14 days, and a staging held 17,151 PNG files (1.63 GiB)
for 435 distinct pictures, every one of them already in the public tree
(fastdup: 1,667 MiB of extra copies in exactly 435 groups).

The cache now holds only the answer: key -> the published still's public
path. The bytes live once, in the public tree, named by their content.
The index is an append-only log of "key<TAB>still<TAB>usedAt" lines, so a
still drawn by a build that dies later is kept, as the bytes cache kept
it; loading takes the last line of each key, and finishIndex rewrites the
log with one line a key. An entry no build names for the retention period
(cacheRetention.mjs) is dropped; the still it named is the public tree's,
claimed or archived by the publication ledger like any other output.

The cache folder holds this index and its builder's records and nothing
else: keepOnly removes any other entry in it.

===========================================================================
*/
import { appendFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { isIdle } from "../shared/cacheRetention.mjs";
import { writeStateFile } from "../shared/stateFile.mjs";

// The index file in the cache folder, and its line shape.
export const INDEX_NAME = "still-index.tsv";
const FIELD = "\t";
const LINE = "\n";
const FIELDS = 3;

/*
================
parseIndex

key -> { still, usedAt }, the last line of each key winning.
================
*/
function parseIndex( text ) {
	const entries = new Map();
	for ( const fields of text.split( LINE ).map( line => line.split( FIELD ) ) ) {
		if ( fields.length === FIELDS ) entries.set( fields[0], { still: fields[1], usedAt: Number( fields[2] ) } );
	}
	return entries;
}

/*
================
indexLine
================
*/
function indexLine( key, entry ) {
	return [ key, entry.still, Math.round( entry.usedAt ) ].join( FIELD ) + LINE;
}

/*
================
openStillIndex

The index in root, as plain state: { file, entries, now }. now is the
clock its marks and its idle test use (tests).
================
*/
export async function openStillIndex( root, now = Date.now() ) {
	const file = path.join( root, INDEX_NAME );
	const entries = parseIndex( await readFile( file, "utf8" ).catch( () => "" ) );
	await mkdir( root, { recursive: true } );
	return { file, entries, now };
}

/*
================
lookupStill

The public path of the still a key drew, or null; a hit marks the entry
used.
================
*/
export function lookupStill( index, key ) {
	const entry = index.entries.get( key );
	if ( !entry ) return null;
	entry.usedAt = index.now;
	return entry.still;
}

/*
================
noteStill

Records a drawn still at once, as an appended line.
================
*/
export async function noteStill( index, key, still ) {
	const entry = { still, usedAt: index.now };
	index.entries.set( key, entry );
	await appendFile( index.file, indexLine( key, entry ) );
}

/*
================
forgetStill

A failed alias check must force another draw on the next build. Keep
the other keys and all content-addressed PNGs intact.
================
*/
export async function forgetStill( index, key ) {
	index.entries.delete( key );
	await finishIndex( index, index.entries );
}

/*
================
finishIndex

Drops the entries keep does not name that have been idle for the
retention period, and rewrites the log with one line a key. Returns how
many entries stay.
================
*/
export async function finishIndex( index, keep ) {
	const dropped = [ ...index.entries ].filter( ( [key, entry] ) =>
		!keep.has( key ) && isIdle( entry.usedAt, index.now )
	);
	for ( const [key] of dropped ) index.entries.delete( key );
	await writeStateFile(
		index.file,
		[ ...index.entries ].map( ( [key, entry] ) => indexLine( key, entry ) ).join( "" )
	);
	return index.entries.size;
}

/*
================
keepOnly

Removes every entry of root whose name owned does not hold: the folder
is its owner's, and nothing else may pile up in it. Returns the removed
names.
================
*/
export async function keepOnly( root, owned ) {
	const removed = (await readdir( root ).catch( () => [] )).filter( name => !owned.has( name ) );
	for ( const name of removed ) await rm( path.join( root, name ), { recursive: true, force: true } );
	return removed;
}
