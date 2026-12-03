/*
===========================================================================

publicWrite.mjs - every write into the public tree, claimed

client-public/assets is what players download, so every file in it must be
something a current build step produced. These helpers are the one way a
build step puts a file there: each writes (or copies) the file and claims
it for the open publication (publicationLedger.mjs). A step that keeps an
existing output without rewriting it claims that output with
claimPublicFile. A file a manifest names that no step claimed is a
local-only leftover the ledger refuses, because a fresh clone would not
have it.

Atomic replacement lives in atomicPublish.mjs and JSON in jsonOut.mjs; both
claim too.

A target that already holds the exact bytes is not rewritten: an untouched
output keeps its mtime, so the stat fingerprints and sidecar freshness
checks after it stay hits, and a warm build stops rewriting thousands of
identical images and models.

A copy decides "identical" by digest when it can: the copy hash cache
(fileHashCache.mjs, its own file) answers a source's and a target's
sha256 from their size and mtime, so a warm build confirms thousands of
unchanged images by stat instead of reading each twice. A pair the cache
cannot answer is compared byte for byte, and its digests are remembered.

===========================================================================
*/
import { readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { openFileHashCache } from "./fileHashCache.mjs";
import { claimPublicFile } from "./publicationLedger.mjs";
import { publishBytesAtomically, publishLinked, replaceFileSync } from "./atomicPublish.mjs";

// The copy hash cache lives in its own file: other builders open the
// shared default cache, and two instances of one file each save a whole
// snapshot, so the later save would drop the other's entries.
const COPY_HASH_CACHE_PATH = buildStatePath( "public-copy-hash-cache.json" );
let copyHashCache = null;

/*
================
asBuffer
================
*/
function asBuffer( bytes ) {
	return Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength );
}

/*
================
sizeOfSync
================
*/
function sizeOfSync( file ) {
	try {
		return statSync( file ).size;
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return -1;
		throw error;
	}
}

/*
================
statOrNull
================
*/
async function statOrNull( file ) {
	try {
		return await stat( file );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return null;
		throw error;
	}
}

/*
================
processCopyHashCache

The copy hash cache, opened once per process and saved when the event
loop drains. A process that exits before then only loses this run's
entries: the next run compares those pairs by bytes again.
================
*/
function processCopyHashCache() {
	if ( !copyHashCache ) {
		copyHashCache = openFileHashCache( COPY_HASH_CACHE_PATH );
		process.once( "beforeExit", () => copyHashCache.then( cache => cache.save() ) );
	}
	return copyHashCache;
}

/*
================
copyIntoPublicTree

Copies a prepared file (a converted image, a sound, a launcher bitmap) to
its place in the public tree, leaving a target that already holds the
source's bytes alone. options.hashCache replaces the process cache (tests).
================
*/
export async function copyIntoPublicTree( source, target, options = {} ) {
	const sourceStat = await statOrNull( source );
	const targetStat = sourceStat && (await statOrNull( target ));
	if ( targetStat && targetStat.size === sourceStat.size ) {
		const cache = options.hashCache ?? (await processCopyHashCache());
		const sourceDigest = cache.peekFileHash( source, sourceStat );
		const known = sourceDigest !== undefined && sourceDigest === cache.peekFileHash( target, targetStat );
		if ( known ) {
			claimPublicFile( target );
			return;
		}
		const [sourceBytes, targetBytes] = await Promise.all( [ readFile( source ), readFile( target ) ] );
		if ( sourceBytes.equals( targetBytes ) ) {
			cache.noteFileBytes( source, sourceStat, sourceBytes );
			cache.noteFileBytes( target, targetStat, targetBytes );
			claimPublicFile( target, targetBytes );
			return;
		}
	}
	await publishLinked( source, target );
}

/*
================
publishGameFile

Publishes a game file (gamePath as "Media/...") to target: an overlay
file is linked as copyIntoPublicTree links it, an archive entry's bytes
are written once, and a target that already holds them is left alone.
================
*/
export async function publishGameFile( gamePath, target ) {
	const tree = buildGameTree();
	const laid = tree.laidFile( gamePath );
	if ( laid ) {
		await copyIntoPublicTree( laid, target );
		return;
	}
	const bytes = tree.read( gamePath );
	const held = await readFile( target ).catch( () => null );
	if ( held && held.equals( bytes ) ) {
		claimPublicFile( target, held );
		return;
	}
	await publishBytesAtomically( target, bytes );
}

/*
================
writeIntoPublicTree

Writes bytes a build step produced (a model, a VAT payload) to the public tree.
================
*/
export async function writeIntoPublicTree( target, bytes ) {
	await publishBytesAtomically( target, bytes );
}

/*
================
writeIntoPublicTreeSync

The same for the synchronous model compilers.
================
*/
export function writeIntoPublicTreeSync( target, bytes ) {
	const same = sizeOfSync( target ) === bytes.byteLength && readFileSync( target ).equals( asBuffer( bytes ) );
	if ( !same ) replaceFileSync( target, bytes );
	claimPublicFile( target, asBuffer( bytes ) );
}
