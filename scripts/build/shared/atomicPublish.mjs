/*
===========================================================================

atomicPublish.mjs - replace a public file whole, or not at all

A tool's output reaches the public tree through a sibling temp file and a
rename, so a reader never sees half a file. Windows holds a file a reader
has open, so the rename retries - and then the publish FAILS. There is
no in-place fallback: overwriting a live file in place would tear the
immutable-output contract (a reader, a hardlink or a pack could hold
the old inode) and destroy crash safety, so a held target is an error
the caller retries as a whole action, never a partial write. Every
publish claims its target (publicationLedger.mjs).

Because nothing in the public tree is written in place, a published file
may be a hard link to the file that already holds its bytes (a converted
image, a stored bundle, a store object): publishLinked lays it so, and
check:build-writes keeps every writer of the tree on these functions.

===========================================================================
*/
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import path from "node:path";

import { describeHeldFile } from "./pythonRun.mjs";
import { placeObject, sameFile, temporaryBeside } from "./fileLink.mjs";
import { claimPublicFile } from "./publicationLedger.mjs";

// How long a rename waits out a reader-held destination before the
// publish fails (options.renameWaitMs overrides per call).
const DEFAULT_RENAME_WAIT_MS = 1000;
// The pauses between rename retries: the first, doubling up to the last.
const FIRST_RETRY_MS = 20;
const LAST_RETRY_MS = 200;
// The rename errors Windows gives while another process holds the target.
const HELD_TARGET = new Set( [ "EPERM", "EACCES", "EBUSY" ] );

/*
================
publishFileFromTemp

Publish a tool-produced temporary file with stable-mtime handling and the
repository's Windows destination-lock retry/fallback policy.
================
*/
export async function publishFileFromTemp( temporaryPath, targetPath, options = {} ) {
	if ( path.resolve( temporaryPath ) === path.resolve( targetPath ) ) {
		throw new Error( "Temporary and target paths must differ" );
	}
	// options.bytes: the caller already holds them (a linked publish), so
	// the temp file is not read back.
	const bytes = options.bytes ?? await readFile( temporaryPath );
	if ( options.skipIfUnchanged !== false && (await holdsBytes( targetPath, bytes )) ) {
		await rm( temporaryPath, { force: true } );
		claimPublished( targetPath, bytes, options );
		return false;
	}

	// Bounded rename retries, then failure: a held destination is an
	// error the caller retries as a whole action. There is no in-place
	// fallback - overwriting a live file would tear it for every
	// current reader and hardlink, and destroy crash safety.
	const budget = options.renameWaitMs ?? DEFAULT_RENAME_WAIT_MS;
	if ( !Number.isFinite( budget ) || budget < 0 ) {
		throw new Error( "Invalid renameWaitMs" );
	}
	await renameWithin( temporaryPath, targetPath, performance.now() + budget );
	// A ledger error after the rename is not a failed rename: claim once,
	// outside the retry loop.
	claimPublished( targetPath, bytes, options );
	return true;
}

/*
================
publishBytesAtomically

Write bytes to a sibling temp file before publishing them. A target that
already holds the bytes is left alone (no temp file, mtime kept), so its
sidecars and the stat fingerprints stay fresh; skipIfUnchanged: false
forces the write.
================
*/
export async function publishBytesAtomically( targetPath, bytes, options = {} ) {
	if ( options.skipIfUnchanged !== false && (await holdsBytes( targetPath, bytes )) ) {
		claimPublished( targetPath, bytes, options );
		return false;
	}
	await mkdir( path.dirname( targetPath ), { recursive: true } );
	// The temp is unique to this writer and created exclusively: two
	// processes materializing the same target - a CAS restore racing a
	// rebuild - never share or truncate one temp stream. Cross-process
	// exclusion for the whole action lives at the entry points
	// (withOutdoorPublicationLock); this rename lands one whole
	// generation or fails.
	const temporaryPath = options.temporaryPath ??
		`${targetPath}.tmp-${process.pid}-${randomUUID()}`;
	if ( path.resolve( temporaryPath ) === path.resolve( targetPath ) ) {
		throw new Error( "Temporary and target paths must differ" );
	}
	// A failed write leaves our temp behind, and it is removed; a
	// caller-supplied temp is the caller's to clean up.
	const ownTemp = !options.temporaryPath;
	try {
		await writeFile( temporaryPath, bytes, { flag: "wx" } );
		return await publishFileFromTemp( temporaryPath, targetPath, { ...options, skipIfUnchanged: false } );
	} finally {
		if ( ownTemp ) await removeQuietly( temporaryPath );
	}
}

/*
================
removeQuietly

Removes a temp file this module made; a removal that fails leaves a
stray .tmp for the disk pass, never a failed publish.
================
*/
async function removeQuietly( file ) {
	await rm( file, { force: true } ).catch( ignoreError );
}

/*
================
ignoreError
================
*/
function ignoreError() {}

/*
================
renameWithin

Renames temporaryPath over targetPath, retrying while Windows holds the
target (EPERM, EACCES, EBUSY) until deadline, with a doubling pause.
Any other error, or the deadline, removes the temp and throws.
================
*/
async function renameWithin( temporaryPath, targetPath, deadline ) {
	let delay = FIRST_RETRY_MS;
	for ( ;; ) {
		const failure = await rename( temporaryPath, targetPath ).then( () => null, error => error );
		if ( !failure ) return;
		const remaining = deadline - performance.now();
		if ( !HELD_TARGET.has( failure.code ) || remaining <= 0 ) {
			await removeQuietly( temporaryPath );
			throw decorateHeldFileError( failure, targetPath );
		}
		await new Promise( resolveDelay => setTimeout( resolveDelay, Math.min( delay, remaining ) ) );
		delay = Math.min( LAST_RETRY_MS, delay * 2 );
	}
}

/*
================
replaceFileSync

publishBytesAtomically for a synchronous writer: bytes to a temp name
beside target, renamed over it, so a file another name links to is never
written through. Writes even when target holds the bytes; claims nothing
(the caller's ledger does).
================
*/
export function replaceFileSync( targetPath, bytes ) {
	mkdirSync( path.dirname( targetPath ), { recursive: true } );
	const temporaryPath = temporaryBeside( targetPath );
	try {
		writeFileSync( temporaryPath, bytes, { flag: "wx" } );
		renameSync( temporaryPath, targetPath );
	} finally {
		rmSync( temporaryPath, { force: true } );
	}
}

/*
================
publishLinked

Publishes at target the bytes source already holds, as a hard link to
source (a copy where the volume refuses one), laid under a temp name and
renamed over target. A target that already is source is only claimed.
source must be a file nothing writes in place: a store blob, a converted
image, another published file. options are publishFileFromTemp's;
options.bytes, when the caller holds them, saves reading them back for
the claim. Returns whether target changed.
================
*/
export async function publishLinked( sourcePath, targetPath, options = {} ) {
	if ( await sameFile( sourcePath, targetPath ) ) {
		claimPublished( targetPath, options.bytes, options );
		return false;
	}
	await mkdir( path.dirname( targetPath ), { recursive: true } );
	const temporaryPath = temporaryBeside( targetPath );
	try {
		await placeObject( sourcePath, temporaryPath, true );
		return await publishFileFromTemp( temporaryPath, targetPath, { ...options, skipIfUnchanged: false } );
	} finally {
		await rm( temporaryPath, { force: true } ).catch( () => {} );
	}
}

/*
================
claimPublished

Claim a published file unless the caller publishes outside the public
tree (claim: false - the private CAS blob store claims nothing).
================
*/
function claimPublished( targetPath, bytes, options ) {
	if ( options.claim !== false ) {
		claimPublicFile( targetPath, bytes );
	}
}

/*
================
holdsBytes

Whether targetPath holds exactly bytes; a missing target does not.
================
*/
async function holdsBytes( targetPath, bytes ) {
	try {
		if ( (await stat( targetPath )).size !== Buffer.byteLength( bytes ) ) return false;
		return (await readFile( targetPath )).equals( Buffer.isBuffer( bytes ) ? bytes : Buffer.from( bytes ) );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return false;
		throw error;
	}
}

/*
================
decorateHeldFileError
================
*/
/**
 * @param {NodeJS.ErrnoException} error
 * @param {string} targetPath
 * @returns {Error}
 */
function decorateHeldFileError( error, targetPath ) {
	if ( error.code !== "EPERM" && error.code !== "EACCES" && error.code !== "EBUSY" ) {
		return error;
	}
	return new Error(
		`${error.code} publishing '${targetPath}': ${describeHeldFile( targetPath )}. Original: ${error.message}`,
		{ cause: error }
	);
}
