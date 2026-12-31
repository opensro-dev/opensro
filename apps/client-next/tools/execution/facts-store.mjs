/*
===========================================================================

facts-store.mjs - the content-addressed store behind the execution caches

Two caches keep their entries here: the per-file facts (facts.mjs
loadFacts) and the execution graph (flow.mjs executionFlow). A key names
a digest (keys/<key>), the digest names the bytes once
(facts/<digest>.json), so an edit that changes no output adds a pointer,
not a copy. Every read touches what it uses; pruneStore evicts by last
use within a byte budget. A cache, never an input: failures only warn.

===========================================================================
*/
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isIdle } from "../../../../scripts/build/shared/cacheRetention.mjs";
import { writeStateFileSync } from "../../../../scripts/build/shared/stateFile.mjs";
// The store's layout: keys/<key> holds the digest of the facts it names,
// facts/<digest>.json holds them once.
const KEYS_FOLDER = "keys";
const FACTS_FOLDER = "facts";
// A facts entry's suffix, and a writer's temporary file's (stateFile.mjs).
const FACTS_SUFFIX = ".json";
export const TEMP_SUFFIX = ".tmp";
// The store's byte budget. One full set of the client's facts is about
// 300 MB (2026-11-26: 920 sources), so this keeps six or seven distinct
// sets; with only the age rule, a week of edits across worktrees reached
// 46,000 entries and 14.8 GB.
export const MAX_STORE_BYTES = 2 * 1024 ** 3;

/*
================
sha256
================
*/
export function sha256( ...parts ) {
	const hash = createHash( "sha256" );
	for ( const part of parts ) {
		hash.update( part );
		hash.update( "\0" );
	}
	return hash.digest( "hex" );
}

/*
================
readStored

The stored entry for a key, or null on a miss or an unreadable entry. A
hit is a use of both the key and its entry: the prune rules evict by last
use, not first write, so what every run reads is the last to go. With a
file, the entry answers only for that file (a facts entry names it); the
execution graph store (flow.mjs) reads without one.
================
*/
/** @param {string} store @param {string} key @param {string} [file] */
export function readStored( store, key, file ) {
	try {
		const pointer = path.join( store, KEYS_FOLDER, key );
		const digest = fs.readFileSync( pointer, "utf8" );
		const entry = path.join( store, FACTS_FOLDER, digest + FACTS_SUFFIX );
		const facts = JSON.parse( fs.readFileSync( entry, "utf8" ) );
		if ( file !== undefined && facts?.file !== file ) return null;
		const now = new Date();
		fs.utimesSync( pointer, now, now );
		fs.utimesSync( entry, now, now );
		return facts;
	} catch {
		return null;
	}
}

/*
================
writeStored

Stores facts by their content and points the key at them. A key is the
file's whole type closure, so an edit anywhere in the closure makes a new
key whose facts are usually the same bytes as before: content addressing
stores those once (2026-12-02: 359 of 1,605 entries, 44 MB, were byte
copies of another). Concurrent checks may store the same entry at once;
stateFile.mjs replaces each file whole.
================
*/
export function writeStored( store, key, facts ) {
	try {
		const text = JSON.stringify( facts );
		const digest = sha256( text );
		const entry = path.join( store, FACTS_FOLDER, digest + FACTS_SUFFIX );
		if ( !fs.existsSync( entry ) ) writeStateFileSync( entry, text );
		writeStateFileSync( path.join( store, KEYS_FOLDER, key ), digest );
	} catch ( error ) {
		console.error( `execution facts: store skipped (${error.message})` );
	}
}

/*
================
listFolder

Every entry of one folder of a store ("" for its root) with its size and
last use. An entry gone between the listing and its stat is left out.
================
*/
function listFolder( store, folder ) {
	const dir = path.join( store, folder );
	if ( !fs.existsSync( dir ) ) return [];
	const entries = fs.readdirSync( dir ).map( name => {
		const file = path.join( dir, name );
		const info = fs.statSync( file, { throwIfNoEntry: false } );
		return info && { name, file, size: info.size, mtimeMs: info.mtimeMs };
	} );
	return entries.filter( Boolean );
}

/*
================
storedEntries

The key pointers and the facts files of a store, with their sizes, last
use and (for a pointer) the digest it names; its dead entries: anything
else at the root (the flat <key>.json entries of a store before version
4, which no reader reads) and non-facts junk under facts/; and its
temporary files, at the root or under keys/ or facts/. Unreadable
entries are left out: a later prune or write settles them.
================
*/
function storedEntries( store ) {
	const pointers = listFolder( store, KEYS_FOLDER ), entries = listFolder( store, FACTS_FOLDER );
	const keys = pointers.filter( entry => !entry.name.endsWith( TEMP_SUFFIX ) );
	for ( const key of keys ) key.digest = fs.readFileSync( key.file, "utf8" );
	const facts = entries.filter( entry => entry.name.endsWith( FACTS_SUFFIX ) );
	const root = listFolder( store, "" ).filter( entry => entry.name !== KEYS_FOLDER && entry.name !== FACTS_FOLDER );
	const dead = [
		...root.filter( entry => !entry.name.endsWith( TEMP_SUFFIX ) ),
		...entries.filter( entry => !entry.name.endsWith( FACTS_SUFFIX ) && !entry.name.endsWith( TEMP_SUFFIX ) )
	];
	const temps = [
		...root.filter( entry => entry.name.endsWith( TEMP_SUFFIX ) ),
		...pointers.filter( entry => entry.name.endsWith( TEMP_SUFFIX ) ),
		...entries.filter( entry => entry.name.endsWith( TEMP_SUFFIX ) )
	];
	return { keys, facts, dead, temps };
}

/*
================
dropStrays

Removes the store's dead entries and its idle temporary files; returns
the bytes of the temporary files that stay. A dead entry goes at once:
no reader reads the root, so an older checkout sharing the store sees a
cache miss, never wrong facts. A temporary file goes only once idle
past the shared retention: a fresh one may be a write in flight, or a
running extraction's request or reply (facts.mjs extractInChild). One that stays
still occupies the store, so its bytes count against the budget (#5067).
================
*/
function dropStrays( { dead, temps }, now ) {
	for ( const entry of dead ) fs.rmSync( entry.file, { recursive: true, force: true } );
	let bytes = 0;
	for ( const entry of temps ) {
		if ( isIdle( entry.mtimeMs, now ) ) fs.rmSync( entry.file, { recursive: true, force: true } );
		else bytes += entry.size;
	}
	return bytes;
}

/*
================
removeIdle

Removes the unused keys idle past the shared retention; returns the
keys that stay.
================
*/
function removeIdle( { keys }, used, now ) {
	const idle = key => !used.has( key.name ) && isIdle( key.mtimeMs, now );
	for ( const key of keys.filter( idle ) ) fs.rmSync( key.file, { force: true } );
	return keys.filter( key => !idle( key ) );
}

/*
================
sizeFacts

Removes the facts no live key names; returns the rest by digest and
their total bytes.
================
*/
function sizeFacts( facts, references ) {
	const sizes = new Map();
	let bytes = 0;
	for ( const entry of facts ) {
		const digest = entry.name.slice( 0, -FACTS_SUFFIX.length );
		if ( !references.has( digest ) ) {
			fs.rmSync( entry.file, { force: true } );
			continue;
		}
		sizes.set( digest, entry );
		bytes += entry.size;
	}
	return { sizes, bytes };
}

/*
================
evictKey

Removes one key, and its facts when no other key names them; returns the
bytes freed.
================
*/
function evictKey( key, references, sizes ) {
	fs.rmSync( key.file, { force: true } );
	const left = references.get( key.digest ) - 1;
	references.set( key.digest, left );
	const entry = sizes.get( key.digest );
	if ( left !== 0 || !entry ) return 0;
	fs.rmSync( entry.file, { force: true } );
	return entry.size;
}

/*
================
pruneEntries
================
*/
function pruneEntries( stored, used, maxBytes, now ) {
	const strayBytes = dropStrays( stored, now );
	const live = removeIdle( stored, used, now );
	const references = new Map();
	for ( const key of live ) references.set( key.digest, (references.get( key.digest ) ?? 0) + 1 );
	let { sizes, bytes } = sizeFacts( stored.facts, references );
	bytes += strayBytes;
	const evictable = live.filter( key => !used.has( key.name ) ).sort( ( a, b ) => a.mtimeMs - b.mtimeMs );
	for ( const key of evictable ) {
		if ( bytes <= maxBytes ) break;
		bytes -= evictKey( key, references, sizes );
	}
}

/*
================
pruneStore

Keeps this run's keys and their facts. The store's dead entries go at
once; other keys and its temporary files go once idle past the shared
cache retention (cacheRetention.mjs isIdle), then, while the facts and
the temporary files that stay still exceed maxBytes, the least recently
used keys. Facts no remaining key names go with them. A cache, never an
input: failures only warn.
================
*/
export function pruneStore( store, used, maxBytes = MAX_STORE_BYTES, now = Date.now() ) {
	try {
		pruneEntries( storedEntries( store ), used, maxBytes, now );
	} catch ( error ) {
		console.error( `execution facts: prune skipped (${error.message})` );
	}
}
